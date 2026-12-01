import { expect, it, vi } from 'vitest';
import { startPostgres } from '../helpers/postgres.js';
import { createOwnerDataSource } from '../../apps/api/dist/owner/infrastructure/database.js';
import {
  TelegramReporting,
  TelegramReportBlocked,
} from '../../apps/api/dist/owner/infrastructure/telegram-reporting.js';
import type { TelegramBotClient } from '../../apps/api/dist/owner/infrastructure/telegram-client.js';
import type { TelegramAdminSource } from '../../apps/api/dist/owner/infrastructure/telegram-admin-sync.js';

it('allows a single deliberate delivery while automation is OFF, without resurrecting old AUTO work', async () => {
  const postgres = await startPostgres();
  const db = createOwnerDataSource(postgres.getConnectionUri());
  try {
    await db.initialize();
    await db.runMigrations({ transaction: 'all' });
    const [day] = await db.query<{ id: string }[]>(
      `INSERT INTO fair_shadow_days
        (source_instance_id,billing_admin_id,local_day,time_zone,window_start,window_end,
         source_watermark,status,total_toman,create_count,ambiguity_count)
       VALUES('primary',17,'1405-09-01','Asia/Tehran','2026-11-21T20:30:00Z',
         '2026-11-22T20:30:00Z','2026-11-22T20:30:00Z','SHADOW_READY',0,0,0)
       RETURNING id::text`,
    );
    expect(day?.id).toBeTruthy();
    await db.query(
      `INSERT INTO fair_shadow_days
        (source_instance_id,billing_admin_id,local_day,time_zone,window_start,window_end,
         source_watermark,status,total_toman,create_count,ambiguity_count)
       VALUES('primary',18,'1405-09-01','Asia/Tehran','2026-11-21T20:30:00Z',
         '2026-11-22T20:30:00Z','2026-11-22T20:30:00Z','PENDING_REVIEW',NULL,0,1)`,
    );
    await db.query(
      `INSERT INTO fair_telegram_recipients
       (source_instance_id,billing_admin_id,username,synced_chat_id,disabled)
       VALUES('primary',17,'synthetic-admin',170001,false)`,
    );

    const send = vi.fn(() => Promise.resolve('9001'));
    const bot = { configured: true, send } as unknown as TelegramBotClient;
    const service = new TelegramReporting(
      db,
      bot,
      null,
      '-100123450001',
      'Asia/Tehran',
      'SATURDAY',
      '00:20',
      '23:50',
    );

    expect((await service.status()).enabled).toBe(false);
    const before = await service.bulkPreview('day', '1405-09-01');
    expect(before).toMatchObject({ recipients: 2, ready: 1, held: 1 });
    await expect(
      service.queueOne('18', 'day', '1405-09-01', 'admin'),
    ).rejects.toMatchObject({ code: 'PERIOD_PENDING_REVIEW' });
    const manual = await service.queueOne('17', 'day', '1405-09-01', 'admin');
    expect(manual.deliveries).toEqual([
      { role: 'ADMIN', chatId: '170001', status: 'PENDING' },
    ]);
    expect(await service.dispatchOne()).toBe(true);
    expect(send).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledWith(
      '170001',
      expect.stringContaining('تومان'),
    );
    const sent = await db.query<
      { requested_by: string; status: string; message_id: string }[]
    >(
      `SELECT requested_by,status,message_id::text
       FROM fair_telegram_deliveries WHERE report_id=$1::bigint`,
      [manual.reportId],
    );
    expect(sent).toEqual([
      { requested_by: 'MANUAL', status: 'SENT', message_id: '9001' },
    ]);

    // An AUTO delivery left from an older app version cannot silently escape.
    await db.query(
      `INSERT INTO fair_telegram_deliveries
       (report_id,kind,target_role,chat_id,body,requested_by)
       VALUES($1::bigint,'REPORT','ADMIN',170001,'legacy auto','AUTO')`,
      [manual.reportId],
    );
    await expect(service.setSettings(true, false)).rejects.toMatchObject({
      code: 'ADMIN_SOURCE_NOT_CONFIGURED',
    });
    await db.query(
      `UPDATE fair_telegram_sync_state SET last_success_at=now(),last_error=NULL
       WHERE id=1`,
    );
    const source = {
      list: () =>
        Promise.resolve([
          {
            id: '17',
            username: 'synthetic-admin',
            chatId: '170001',
            disabled: false,
          },
        ]),
    } as unknown as TelegramAdminSource;
    const noAuto = new TelegramReporting(
      db,
      bot,
      source,
      '-100123450001',
      'Asia/Tehran',
      'SATURDAY',
      '00:20',
      '23:50',
    );
    expect(await noAuto.dispatchOne()).toBe(false);
    expect(send).toHaveBeenCalledOnce();
    await noAuto.setSettings(true, false);
    expect(
      await db.query(
        `SELECT status,last_error FROM fair_telegram_deliveries
         WHERE requested_by='AUTO'`,
      ),
    ).toEqual([{ status: 'FAILED', last_error: 'AUTO_DISABLED' }]);
    await noAuto.setSettings(false, false);
    expect((await noAuto.status()).enabled).toBe(false);

    // The disabled scheduler never starts a fresh AUTO campaign.
    await noAuto.schedulerTick();
    expect(
      await db.query(
        `SELECT count(*)::int AS n FROM fair_telegram_deliveries
         WHERE requested_by='AUTO'`,
      ),
    ).toEqual([{ n: 1 }]);
    await expect(
      noAuto.queueOne('17', 'day', '1405-09-01', 'admin', false, 'AUTO'),
    ).rejects.toMatchObject({ code: 'TELEGRAM_AUTOMATION_DISABLED' });

    await expect(
      noAuto.queueAll('day', '1405-09-01', 'f'.repeat(64)),
    ).rejects.toMatchObject({ code: 'RECIPIENT_PREVIEW_CHANGED' });
    await db.query(
      `UPDATE fair_telegram_recipients SET synced_chat_id=170002
       WHERE source_instance_id='primary' AND billing_admin_id=17`,
    );
    await expect(
      noAuto.queueAll('day', '1405-09-01', before.confirmationToken),
    ).rejects.toMatchObject({ code: 'RECIPIENT_PREVIEW_CHANGED' });

    await expect(noAuto.testOne('17')).resolves.toEqual({ queued: 1 });
    await expect(noAuto.testOne('17')).rejects.toBeInstanceOf(
      TelegramReportBlocked,
    );
    const [test] = await db.query<{ body: string; chat_id: string }[]>(
      `SELECT body,chat_id::text FROM fair_telegram_deliveries
       WHERE kind='TEST'`,
    );
    expect(test).toEqual({ body: 'تست', chat_id: '170002' });
    await db.query(
      `UPDATE fair_telegram_recipients SET manual_chat_id=-100123450001
       WHERE source_instance_id='primary' AND billing_admin_id=17`,
    );
    await expect(noAuto.testOne('17')).rejects.toMatchObject({
      code: 'NO_PRIVATE_DESTINATION',
    });
  } finally {
    if (db.isInitialized) await db.destroy();
    await postgres.stop();
  }
}, 120000);
