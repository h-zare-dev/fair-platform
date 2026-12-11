import { expect, it, vi } from 'vitest';
import { startPostgres } from '../helpers/postgres.js';
import { createOwnerDataSource } from '../../apps/api/dist/owner/infrastructure/database.js';
import { TelegramReporting } from '../../apps/api/dist/owner/infrastructure/telegram-reporting.js';
import type { TelegramBotClient } from '../../apps/api/dist/owner/infrastructure/telegram-client.js';
import type { TelegramAdminSource } from '../../apps/api/dist/owner/infrastructure/telegram-admin-sync.js';

it('queues sparse weeks once, preserving historical holds and refusing incomplete source coverage', async () => {
  const pg = await startPostgres();
  const db = createOwnerDataSource(pg.getConnectionUri());
  const bot = { configured: true, send: vi.fn() };
  const create = () =>
    new TelegramReporting(
      db,
      bot as unknown as TelegramBotClient,
      {} as TelegramAdminSource,
      null,
      'Asia/Tehran',
      'SATURDAY',
      '00:20',
      '23:50',
    );
  const week = '1405-09-14';
  const due = new Date('2026-12-11T21:00:00Z');
  try {
    await db.initialize();
    await db.runMigrations({ transaction: 'all' });
    vi.setSystemTime(due);
    await db.query(`INSERT INTO fair_telegram_recipients(source_instance_id,billing_admin_id,username,synced_chat_id)
 SELECT 'primary',n,'test-'||n,n FROM generate_series(1,112) n`);
    await db.query(`INSERT INTO fair_shadow_days(source_instance_id,billing_admin_id,local_day,time_zone,window_start,window_end,source_watermark,status,total_toman,create_count,ambiguity_count)
 SELECT 'primary',n,'1405-09-'||(14+i),'Asia/Tehran',t,t+interval '1 day',t+interval '2 days','SHADOW_READY',0,0,0
 FROM generate_series(1,112)n CROSS JOIN LATERAL generate_series(0,CASE WHEN n<=27 THEN 6 WHEN n<=45 THEN 5 WHEN n<=57 THEN 4 WHEN n<=79 THEN 3 WHEN n<=90 THEN 2 WHEN n<=100 THEN 1 ELSE 0 END)i
 CROSS JOIN LATERAL (SELECT timestamptz '2026-12-04 20:30Z'+i*interval '1 day' t) x`);
    await db.query(`INSERT INTO fair_telegram_held_days(source_instance_id,billing_admin_id,local_day)
 SELECT 'primary',1+i%3,'1405-09-'||(14+i) FROM generate_series(0,6)i`);
    await db.query(`UPDATE fair_telegram_settings SET enabled=true,enabled_since_day='1405-09-15',schedule='{"periods":{"day":false,"week":true,"month":false}}';
 UPDATE fair_telegram_sync_state SET last_success_at='2026-12-11 20:20Z'`);
    await db.query(`INSERT INTO fair_shadow_reviews(id,day_id,package_id,package_name,amount_toman,package_bytes)
      SELECT gen_random_uuid(),id,1,'example',100000,53687091200 FROM fair_shadow_days WHERE billing_admin_id=57`);
    const service = create();
    const [batch] = await db.query<{ id: string }[]>(
      `INSERT INTO pasarguard_webhook_batches
       (source_instance_id,received_at,payload_hash,event_count,processing_status)
       VALUES('primary',now(),repeat('c',64),1,'NORMALIZED') RETURNING id::text`,
    );
    const [event] = await db.query<{ id: string }[]>(
      `INSERT INTO pasarguard_events
       (batch_id,batch_index,source_instance_id,semantic_fingerprint,action,external_user_id,
        username,user_status,data_limit_bytes,used_traffic_bytes,lifetime_used_bytes,billing_admin_id,
        billing_admin_username,source_enqueued_at,event_status,first_seen_at,last_seen_at,on_hold_expire_duration_seconds)
       VALUES($1,0,'primary',repeat('b',64),'user_created',900,'synthetic-account','on_hold',
        53687091200,0,0,17,'synthetic-admin','2026-12-05T12:00:00Z','READY_FOR_ACCOUNTING',
        '2026-12-05T12:00:00Z','2026-12-05T12:00:00Z',2592000) RETURNING id::text`,
      [batch!.id],
    );

    expect(await service.bulkPreview('week', week)).toMatchObject({
      ready: 111,
      held: 1,
    });
    await db.query(
      "INSERT INTO fair_shadow_late_events(event_id,day_id,source_instance_id,billing_admin_id,local_day) SELECT $1,id,'primary',17,local_day FROM fair_shadow_days WHERE billing_admin_id=17 AND local_day='1405-09-14'",
      [event!.id],
    );
    const preview = await service.bulkPreview('week', week);
    expect(preview.details.find((r) => r.admin === '17')?.state).toBe('REVIEW');
    await db.query(
      'WITH rev AS (INSERT INTO fair_shadow_reviews(id,day_id,amount_toman,package_bytes) SELECT gen_random_uuid(),day_id,0,0 FROM fair_shadow_late_events WHERE event_id=$1 RETURNING id) INSERT INTO fair_shadow_review_events SELECT $1,id FROM rev',
      [event!.id],
    );

    expect(await service.bulkPreview('week', week)).toMatchObject({
      ready: 112,
      held: 0,
    });
    await expect(
      service.queueOne('1', 'month', '1405-08-01'),
    ).rejects.toMatchObject({ code: 'PERIOD_MISSING_DAILY_CLOSURES' });
    await service.schedulerTick(due);
    expect(await db.query('SELECT id FROM fair_telegram_reports')).toHaveLength(
      0,
    );
    // Simulate an installation already running before this week's send window.
    await db.query(
      `UPDATE fair_telegram_owner_actions SET detail='{"firstEnd":"1405-09-15"}' WHERE action='PERIOD_CUTOVER'`,
    );
    await service.schedulerTick(due);
    await create().schedulerTick(due);
    expect(
      await db.query('SELECT id FROM fair_telegram_deliveries'),
    ).toHaveLength(112);
    expect(
      await db.query('SELECT * FROM fair_telegram_held_days'),
    ).toHaveLength(7);
    expect(await service.bulkPreview('week', week)).toMatchObject({
      ready: 0,
      held: 0,
    });
    expect(
      await db.query(
        "SELECT amount_toman::text AS amount FROM fair_telegram_reports WHERE billing_admin_id=57 AND period='week'",
      ),
    ).toEqual([{ amount: '500000' }]);
    await db.query(`INSERT INTO fair_shadow_days(source_instance_id,billing_admin_id,local_day,time_zone,window_start,window_end,source_watermark,status,total_toman,create_count,ambiguity_count)
      SELECT 'primary',1,'1405-09-'||lpad(i::text,2,'0'),'Asia/Tehran',t,t+interval '1 day',t+interval '2 days','SHADOW_READY',0,0,0
      FROM generate_series(1,30)i CROSS JOIN LATERAL (SELECT timestamptz '2026-11-20 20:30Z'+i*interval '1 day' t) x WHERE i NOT BETWEEN 14 AND 20`);
    vi.setSystemTime(new Date('2026-12-23T12:00Z'));
    const month = await service.bulkPreview('month', week);
    expect(month.ready).toBe(112);
    await db.query(
      'UPDATE fair_telegram_recipients SET disabled=true WHERE billing_admin_id=2',
    );
    await expect(
      service.queueAll('month', week, month.confirmationToken),
    ).rejects.toMatchObject({ code: 'RECIPIENT_PREVIEW_CHANGED' });
    const fresh = await service.bulkPreview('month', week);
    expect(
      await service.queueAll('month', week, fresh.confirmationToken),
    ).toEqual({ queued: 111, held: 1 });
    await db.query(
      "UPDATE fair_telegram_deliveries SET status='SENT' WHERE requested_by='MANUAL'",
    );
    expect(
      (await service.bulkPreview('month', week)).details.filter(
        (d) => d.state === 'SENT',
      ),
    ).toHaveLength(111);
    await expect(
      service.queueAll(
        'month',
        week,
        (await service.bulkPreview('month', week)).confirmationToken,
      ),
    ).rejects.toMatchObject({ code: 'NO_ELIGIBLE_REPORTS' });
    await db.query(`INSERT INTO pasarguard_webhook_batches(source_instance_id,received_at,payload_hash,event_count,processing_status)
      VALUES('primary','2026-12-10 15:00Z',repeat('a',64),1,'RECEIVED')`);
    expect(await service.bulkPreview('week', week)).toMatchObject({
      ready: 0,
      held: 112,
    });
    await expect(service.queueOne('1', 'week', week)).rejects.toMatchObject({
      code: 'PERIOD_MISSING_DAILY_CLOSURES',
    });
    expect(bot.send).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
    if (db.isInitialized) await db.destroy();
    await pg.stop();
  }
}, 120000);
