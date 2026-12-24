import { expect, it, vi } from 'vitest';
import { startPostgres } from '../helpers/postgres.js';
import { createOwnerDataSource } from '../../apps/api/dist/owner/infrastructure/database.js';
import { TelegramReporting } from '../../apps/api/dist/owner/infrastructure/telegram-reporting.js';
import type { TelegramBotClient } from '../../apps/api/dist/owner/infrastructure/telegram-client.js';
import type { TelegramAdminSource } from '../../apps/api/dist/owner/infrastructure/telegram-admin-sync.js';

it('copies only new automatic deliveries and retires legacy backfill without dropping sole destinations', async () => {
  const pg = await startPostgres();
  const db = createOwnerDataSource(pg.getConnectionUri());
  const send = vi.fn().mockResolvedValue('9001');
  const create = () =>
    new TelegramReporting(
      db,
      { configured: true, send } as unknown as TelegramBotClient,
      {} as TelegramAdminSource,
      '-100111222333',
      'Asia/Tehran',
      'SATURDAY',
      '00:20',
      '23:50',
    );
  const auto = (admin: string, day: string) =>
    service.queueOne(admin, 'day', day, 'both', false, 'AUTO');
  const service = create();
  try {
    await db.initialize();
    await db.runMigrations({ transaction: 'all' });
    vi.setSystemTime(new Date('2026-12-24T09:00:00Z'));
    await db.query(`UPDATE fair_telegram_settings SET enabled=true,enabled_since_day='1405-09-09',copy_to_management=false;
    UPDATE fair_telegram_sync_state SET last_success_at='2026-12-24T09:00Z',last_error=NULL;
    INSERT INTO fair_telegram_recipients(source_instance_id,billing_admin_id,username,synced_chat_id)
    SELECT 'primary',n,'test-'||n,CASE WHEN n<>4 THEN 170000+n END FROM generate_series(1,5)n;
    INSERT INTO fair_shadow_days(source_instance_id,billing_admin_id,local_day,time_zone,window_start,window_end,source_watermark,status,total_toman,create_count,ambiguity_count)
    SELECT 'primary',n,'1405-10-0'||i,'Asia/Tehran',t,t+interval '1 day',t+interval '2 days','SHADOW_READY',0,0,0
    FROM generate_series(1,5)n CROSS JOIN generate_series(1,3)i
    CROSS JOIN LATERAL (SELECT timestamptz '2026-12-20 20:30Z'+i*interval '1 day' t) x`);
    const old = await auto('1', '1405-10-01');
    await db.query(
      "UPDATE fair_telegram_deliveries SET status='SENT',created_at=now()-interval '1 day'",
    );
    await service.setSettings(true, true, { closeTime: '00:15' });
    expect(
      (await auto('1', '1405-10-01')).deliveries.map((d) => d.role),
    ).toEqual(['ADMIN']);
    expect(
      (await auto('2', '1405-10-02')).deliveries.map((d) => d.role),
    ).toEqual(['ADMIN']);
    // Simulate the former scheduler inserting a separate LOG job much later.
    await db.query(
      `INSERT INTO fair_telegram_deliveries(report_id,kind,target_role,chat_id,body,requested_by)
     VALUES($1,'REPORT','LOG',-100111222333,'old copy','AUTO')`,
      [old.reportId],
    );
    vi.setSystemTime(new Date('2026-12-25T09:00:00Z'));
    await service.setSettings(true, true, { sendTime: '00:25' });
    const fresh = await auto('3', '1405-10-03');
    expect(fresh.deliveries.map((d) => d.role)).toEqual(['ADMIN', 'LOG']);
    const sole = await auto('4', '1405-10-03');
    expect(sole.deliveries.map((d) => d.role)).toEqual(['LOG']);
    await service.queueOne('5', 'day', '1405-10-01', 'log', true, 'MANUAL');
    const status = async (id: string) =>
      db.query<{ status: string }[]>(
        "SELECT status FROM fair_telegram_deliveries WHERE report_id=$1 AND target_role='LOG'",
        [id],
      );
    await create().dispatchOne();
    expect(await status(old.reportId)).toEqual([{ status: 'FAILED' }]);
    expect(await status(fresh.reportId)).toEqual([{ status: 'PENDING' }]);
    expect(send).not.toHaveBeenCalledWith('-100111222333', 'old copy');
    await service.setSettings(true, false);
    expect(await status(fresh.reportId)).toEqual([{ status: 'FAILED' }]);
    expect(await status(sole.reportId)).toEqual([{ status: 'PENDING' }]);
    expect(
      await db.query(
        "SELECT status FROM fair_telegram_deliveries WHERE requested_by='MANUAL'",
      ),
    ).toEqual([{ status: 'PENDING' }]);
    await service.setSettings(true, true);
    await auto('3', '1405-10-03');
    expect(await status(fresh.reportId)).toEqual([{ status: 'FAILED' }]);
    expect(
      await db.query('SELECT enabled_since_day FROM fair_telegram_settings'),
    ).toEqual([{ enabled_since_day: '1405-09-09' }]);
  } finally {
    vi.useRealTimers();
    if (db.isInitialized) await db.destroy();
    await pg.stop();
  }
}, 120000);
