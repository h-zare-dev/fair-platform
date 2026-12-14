import {
  PanelSettings,
  importPanelSettings,
} from '../../apps/api/dist/owner/infrastructure/panel-settings.js';
import { expect, it, vi } from 'vitest';
import { startPostgres } from '../helpers/postgres.js';
import { createOwnerDataSource } from '../../apps/api/dist/owner/infrastructure/database.js';
import { TelegramReporting } from '../../apps/api/dist/owner/infrastructure/telegram-reporting.js';
import type { TelegramBotClient } from '../../apps/api/dist/owner/infrastructure/telegram-client.js';

it('upgrades the outbox and broadcasts exact text under production-like runtime grants', async () => {
  const postgres = await startPostgres();
  const db = createOwnerDataSource(postgres.getConnectionUri());
  const runtimeUrl = new URL(postgres.getConnectionUri());
  runtimeUrl.username = 'fair_owner_runtime';
  runtimeUrl.password = 'synthetic-runtime-password';
  const runtime = createOwnerDataSource(runtimeUrl.toString());
  try {
    await db.initialize();
    await db.query(
      "CREATE ROLE fair_owner_runtime LOGIN PASSWORD 'synthetic-runtime-password'",
    );
    await db.query('GRANT USAGE ON SCHEMA public TO fair_owner_runtime');
    await db.runMigrations({ transaction: 'all' });
    await db.undoLastMigration({ transaction: 'all' });
    await db.undoLastMigration({ transaction: 'all' });

    await db.undoLastMigration({ transaction: 'all' });
    await db.undoLastMigration({ transaction: 'all' });
    // Existing report and fixed test rows must survive an in-place migration.
    await db.query(
      `INSERT INTO fair_telegram_reports
       (source_instance_id,billing_admin_id,period,start_day,end_day,
        amount_toman,sold_bytes,package_breakdown,body,content_hash)
       VALUES('primary',17,'day','1405-09-01','1405-09-01',
         12345,67890,'[]','original report',repeat('a',64))`,
    );
    await db.query(
      `INSERT INTO fair_telegram_deliveries
       (kind,target_role,chat_id,body,requested_by,status)
       VALUES('TEST','ADMIN',170001,'تست','TEST','SENT')`,
    );
    await db.query(
      `INSERT INTO fair_telegram_recipients
       (source_instance_id,billing_admin_id,username,synced_chat_id,manual_chat_id,disabled)
       VALUES('primary',17,'group',-100123450001,NULL,false),
             ('primary',18,'duplicate',-100123450001,NULL,false),
             ('primary',19,'override',170002,170003,false),
             ('primary',20,'missing',NULL,NULL,false),
             ('primary',21,'disabled',170004,NULL,true)`,
    );
    const pending = await db.runMigrations({ transaction: 'all' });
    const migrationNames = pending.map((m) => m.name);
    expect(migrationNames).toEqual([
      'TelegramMessages1792900000000',
      'TelegramSchedule1793000000000',
      'IssueResolution1793100000000',
      'PanelSettings1793200000000',
    ]);
    expect(await db.query('SELECT body FROM fair_telegram_reports')).toEqual([
      { body: 'original report' },
    ]);
    const oldDeliveries = await db.query<{ body: string }[]>(
      'SELECT body FROM fair_telegram_deliveries',
    );
    expect(oldDeliveries).toEqual([{ body: 'تست' }]);
    await runtime.initialize();

    const send = vi.fn(() => Promise.resolve('9001'));
    const bot = { configured: true, send } as unknown as TelegramBotClient;
    const service = new TelegramReporting(
      runtime,
      bot,
      null,
      '-100999990001',
      'Asia/Tehran',
      'SATURDAY',
      '00:50',
      '23:50',
    );

    await expect(
      service.setSettings(false, false, {
        periods: { day: true, week: true, month: false },
        closeTime: '00:10',
        sendTime: '00:20',
      }),
    ).resolves.toMatchObject({ sendTime: '00:20' });

    const delivery = {
      managementChatId: '-100999990001',
      intervalMs: 1500,
      groupIntervalMs: 4000,
    };
    const legacy = {
      systemName: 'Fair',
      filterCalendar: 'jalali',
      closeTime: '00:20',
      syncTime: '23:50',
      sendTime: '00:50',
      delivery,
    };
    await importPanelSettings(db, legacy);
    expect(await service.status()).toMatchObject({
      enabled: false,
      copyToManagement: false,
      closeTime: '00:10',
      sendTime: '00:20',
      syncTime: '23:50',
      periods: { day: true, week: true, month: false },
      delivery,
    });
    const panel = new PanelSettings(runtime, '', 'jalali', {
      zone: 'Asia/Tehran',
      weekStart: 'SATURDAY',
      reportCalendar: 'jalali',
      shadow: true,
      replayCredit: false,
      replayWindow: 600,
      nightlyWindow: 300,
      graceMinutes: 10,
    });
    const edit = {
      systemName: 'Updated',
      filterCalendar: 'gregorian' as const,
      revision: '0',
    };
    expect(await panel.save(edit)).toBe(true);
    expect(await panel.save(edit)).toBe(false);
    const changed = {
      ...delivery,
      intervalMs: 1600,
      managementChatId: '-100999990002',
    };
    await service.setDelivery(changed, delivery.managementChatId);
    await expect(
      service.setDelivery(delivery, delivery.managementChatId),
    ).rejects.toThrow();
    await importPanelSettings(db, legacy);
    expect(await panel.read()).toMatchObject({
      ...edit,
      revision: '1',
      accounting: { reportCalendar: 'jalali' },
    });
    expect(await service.status()).toMatchObject({ delivery: changed });
    await service.setDelivery(delivery, changed.managementChatId);
    expect(await db.query('SELECT body FROM fair_telegram_reports')).toEqual([
      { body: 'original report' },
    ]);

    // This used to fail because FOR UPDATE required privileges on the audit table.
    await expect(service.testAll()).resolves.toEqual({ queued: 2, missing: 1 });
    await db.query(
      "UPDATE fair_telegram_owner_actions SET created_at=now()-interval '16 minutes' WHERE action='TEST_ALL'",
    );
    await db.query(
      "UPDATE fair_telegram_deliveries SET status='SENT' WHERE kind='TEST'",
    );

    const message = 'سلام مدیران 🌷\n<متن> & بدون قالب‌بندی';
    const preview = await service.broadcastPreview(message);
    expect(preview).toMatchObject({ recipients: 2, missing: 1 });
    expect(send).not.toHaveBeenCalled();
    await expect(
      service.broadcast('متن دیگر', preview.confirmationToken),
    ).rejects.toMatchObject({ code: 'RECIPIENT_PREVIEW_CHANGED' });
    await expect(service.broadcastPreview('  ')).rejects.toMatchObject({
      code: 'INVALID_MESSAGE',
    });
    await db.query(
      `UPDATE fair_telegram_recipients SET manual_chat_id=170005
       WHERE billing_admin_id=19`,
    );
    await expect(
      service.broadcast(message, preview.confirmationToken),
    ).rejects.toMatchObject({ code: 'RECIPIENT_PREVIEW_CHANGED' });
    const updated = await service.broadcastPreview(message);
    expect((await service.status()).enabled).toBe(false);
    await expect(
      service.broadcast(message, updated.confirmationToken),
    ).resolves.toEqual({ queued: 2, missing: 1 });
    await expect(
      service.broadcast(message, updated.confirmationToken),
    ).rejects.toMatchObject({ code: 'TEST_RATE_LIMITED' });
    expect((await service.status()).lastBroadcastDelivery).toEqual({
      PENDING: 2,
    });
    expect(
      await db.query(
        `SELECT chat_id::text,body,requested_by FROM fair_telegram_deliveries
         WHERE kind='MESSAGE' ORDER BY chat_id`,
      ),
    ).toEqual([
      { chat_id: '-100123450001', body: message, requested_by: 'MANUAL' },
      { chat_id: '170005', body: message, requested_by: 'MANUAL' },
    ]);
    expect(await service.dispatchOne()).toBe(true);
    expect(send).toHaveBeenCalledWith('-100123450001', message, 'plain');
    expect(await service.dispatchOne(new Date(Date.now() + 5000))).toBe(true);
    expect(send).toHaveBeenCalledWith('170005', message, 'plain');
    const direct = 'پیام اختصاصی <متن>';
    await expect(
      service.messageOne('17', '170002', direct),
    ).rejects.toMatchObject({
      code: 'RECIPIENT_PREVIEW_CHANGED',
    });
    await expect(
      service.messageOne('20', '-100999990001', direct),
    ).rejects.toMatchObject({
      code: 'NO_DELIVERY_DESTINATION',
    });
    await expect(
      service.messageOne('21', '170004', direct),
    ).rejects.toMatchObject({
      code: 'ADMIN_NOT_AVAILABLE',
    });
    await service.override('17', '-100123450017');
    send.mockClear();
    await expect(
      service.messageOne('17', '-100123450017', direct),
    ).resolves.toEqual({ queued: 1 });
    expect(
      (await service.recipients()).find(
        (recipient) => recipient.adminId === '17',
      )?.messageStatus,
    ).toBe('PENDING');
    expect(await service.dispatchOne(new Date(Date.now() + 10000))).toBe(true);
    expect(send.mock.calls).toEqual([['-100123450017', direct, 'plain']]);
    expect(
      (await service.recipients()).find(
        (recipient) => recipient.adminId === '17',
      )?.messageStatus,
    ).toBe('SENT');

    const finalStatus = await service.status();
    expect(finalStatus.lastBroadcastDelivery).toEqual({ SENT: 2 });
    expect((await service.status()).enabled).toBe(false);
    expect(await db.query('SELECT body FROM fair_telegram_reports')).toEqual([
      { body: 'original report' },
    ]);
  } finally {
    if (runtime.isInitialized) await runtime.destroy();
    if (db.isInitialized) await db.destroy();
    await postgres.stop();
  }
}, 120000);
