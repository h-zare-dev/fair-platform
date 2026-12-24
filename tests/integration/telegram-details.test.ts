import { expect, it, vi } from 'vitest';
import { startPostgres } from '../helpers/postgres.js';
import { createOwnerDataSource } from '../../apps/api/dist/owner/infrastructure/database.js';
import { TelegramReporting } from '../../apps/api/dist/owner/infrastructure/telegram-reporting.js';
import {
  TelegramTransportError,
  type TelegramBotClient,
} from '../../apps/api/dist/owner/infrastructure/telegram-client.js';
import * as details from '../../apps/api/dist/owner/infrastructure/telegram-details.js';

it('retries the combined post without a separate message and counts one paid review once for two linked events', async () => {
  const pg = await startPostgres();
  const db = createOwnerDataSource(pg.getConnectionUri());
  const render = vi
    .spyOn(details, 'renderDetails')
    .mockResolvedValue([new Blob(['synthetic'])]);
  try {
    await db.initialize();
    await db.runMigrations({ transaction: 'all' });
    await db.query(`INSERT INTO fair_telegram_recipients(source_instance_id,billing_admin_id,username,synced_chat_id)
    VALUES('primary',17,'test-admin',170001);
    INSERT INTO fair_shadow_days(source_instance_id,billing_admin_id,local_day,time_zone,window_start,window_end,source_watermark,status,total_toman,create_count,ambiguity_count)
    VALUES('primary',17,'1405-09-01','Asia/Tehran','2026-11-21T20:30Z','2026-11-22T20:30Z','2026-11-22T20:30Z','SHADOW_READY',0,0,0);
    INSERT INTO fair_shadow_reviews(id,day_id,package_id,package_name,amount_toman,package_bytes)
      SELECT gen_random_uuid(),id,1,'example',100000,53687091200 FROM fair_shadow_days;
    WITH batch AS (INSERT INTO pasarguard_webhook_batches(source_instance_id,received_at,payload_hash,event_count,processing_status)
      VALUES('primary',now(),repeat('c',64),2,'NORMALIZED') RETURNING id),
    events AS (INSERT INTO pasarguard_events
       (batch_id,batch_index,source_instance_id,semantic_fingerprint,action,external_user_id,
        username,user_status,data_limit_bytes,used_traffic_bytes,lifetime_used_bytes,billing_admin_id,
        billing_admin_username,source_enqueued_at,event_status,first_seen_at,last_seen_at,on_hold_expire_duration_seconds)
       SELECT batch.id,n,'primary',repeat(n::text,64),CASE n WHEN 0 THEN 'user_updated' ELSE 'data_usage_reset' END,900,
       'synthetic-account','on_hold',107374182400,0,0,17,'test-admin','2026-11-22T12:00Z','READY_FOR_ACCOUNTING',
       '2026-11-22T12:00Z','2026-11-22T12:00Z',2592000 FROM batch CROSS JOIN generate_series(0,1)n RETURNING id)
    INSERT INTO fair_shadow_review_events(event_id,review_id) SELECT events.id,r.id FROM events CROSS JOIN fair_shadow_reviews r`);
    const send = vi.fn().mockResolvedValue('9001');
    const sendDetails = vi
      .fn()
      .mockRejectedValueOnce(
        new TelegramTransportError('TELEGRAM_HTTP_429', true, 1),
      )
      .mockResolvedValue('9001');
    const service = new TelegramReporting(
      db,
      { configured: true, send, sendDetails } as unknown as TelegramBotClient,
      null,
      null,
      'Asia/Tehran',
      'SATURDAY',
      '00:20',
      '23:50',
    );
    await service.queueOne('17', 'day', '1405-09-01', 'admin');
    const now = Date.now();
    expect(await service.dispatchOne(new Date(now))).toBe(true);
    expect(send).not.toHaveBeenCalled();
    expect(
      await db.query('SELECT status FROM fair_telegram_deliveries'),
    ).toEqual([{ status: 'RETRY' }]);
    expect(
      render.mock.calls[0]?.[0].pages[0]?.match(
        /۵۰\tتمدید\tsynthetic-account/g,
      ),
    ).toHaveLength(1);
    await db.query(
      "UPDATE fair_telegram_deliveries SET next_attempt_at=now() WHERE status='RETRY'",
    );
    expect(await service.dispatchOne(new Date(now + 20000))).toBe(true);
    expect(await service.dispatchOne(new Date(now + 30000))).toBe(false);
    expect(send).not.toHaveBeenCalled();
    const [report] = await db.query<{ body: string }[]>(
      'SELECT body FROM fair_telegram_reports',
    );
    expect(sendDetails).toHaveBeenCalledTimes(2);
    expect(sendDetails).toHaveBeenCalledWith(
      '170001',
      { caption: report!.body },
      expect.any(Array),
    );
    expect(
      await db.query(
        'SELECT status,last_error,message_id::text FROM fair_telegram_deliveries',
      ),
    ).toEqual([{ status: 'SENT', last_error: null, message_id: '9001' }]);
    // A long stored statement keeps its complete HTML and uses the legacy reply path.
    const longBody = '<b>' + 'گ'.repeat(1025) + '</b>';
    await db.query(
      `WITH statement AS (
         INSERT INTO fair_telegram_reports
           (source_instance_id,billing_admin_id,period,start_day,end_day,
            amount_toman,sold_bytes,package_breakdown,body,content_hash)
         SELECT source_instance_id,billing_admin_id,'week',start_day,end_day,
                amount_toman,sold_bytes,package_breakdown,$1,repeat('b',64)
         FROM fair_telegram_reports WHERE period='day' RETURNING id,body
       ) INSERT INTO fair_telegram_deliveries(report_id,kind,target_role,chat_id,body,requested_by)
         SELECT id,'REPORT','ADMIN',170001,body,'MANUAL' FROM statement`,
      [longBody],
    );
    expect(await service.dispatchOne(new Date(now + 40000))).toBe(true);
    expect(send).toHaveBeenCalledWith('170001', longBody);
    expect(sendDetails).toHaveBeenCalledTimes(2);
    expect(await service.dispatchOne(new Date(now + 50000))).toBe(true);
    expect(sendDetails).toHaveBeenLastCalledWith(
      '170001',
      { replyTo: '9001' },
      expect.any(Array),
    );
    expect(send).toHaveBeenCalledOnce();
  } finally {
    render.mockRestore();
    if (db.isInitialized) await db.destroy();
    await pg.stop();
  }
}, 120000);
