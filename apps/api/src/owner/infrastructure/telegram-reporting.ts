import { readDetails, renderDetails } from './telegram-details.js';
import { createHash } from 'node:crypto';
import type { DataSource } from 'typeorm';
import { jalaliValidityWindow, localJalaliDate } from '@fair-platform/calendar';
import { type ReportWeekStart } from '../application/shadow-report-periods.js';
import {
  completePeriodBounds,
  jalaliSpanDays,
  localMinute,
  parseTelegramClock,
  previousJalaliDay,
  renderTelegramReport,
  reportHash,
  telegramTargets,
  type Breakdown,
  type TelegramPeriod,
} from '../application/telegram-report.js';
import {
  fitsStatementCaption,
  TelegramBotClient,
  TelegramTransportError,
} from './telegram-client.js';
import {
  TelegramAdminSource,
  TelegramAdminSyncError,
} from './telegram-admin-sync.js';

const MAX_CAMPAIGN_ADMINS = 500;
// A closed SHADOW day is immutable. A review resolves its original ambiguity
// items by evidence, not by rewriting its original PENDING_REVIEW status.
const closedDayEvidence = `(d.status='SHADOW_READY' OR (
  d.status='PENDING_REVIEW' AND d.ambiguity_count=(
    SELECT count(*) FROM fair_shadow_items i
    JOIN fair_shadow_review_events v USING(event_id)
    WHERE i.day_id=d.id AND i.reason_code IS NOT NULL
      AND i.reason_code NOT IN ('RENEWAL_EVIDENCE','UNCHANGED_OR_DECREASED')
  )))`;
type TargetScope = 'admin' | 'log' | 'both';
type Recipient = {
  billing_admin_id: string;
  username: string;
  synced_chat_id: string | null;
  manual_chat_id: string | null;
  disabled: boolean;
};
// ADMIN is inserted before its optional LOG copy. PostgreSQL now() is
// transaction-stable, so a later transaction indicates a legacy backfill.
// No preceding ADMIN means a sole destination or an aggregate, never a copy.
const cancelAutomaticCopies = `UPDATE fair_telegram_deliveries d
  SET status='FAILED',last_error=$1,claimed_until=NULL,updated_at=now()
  WHERE d.kind='REPORT' AND d.target_role='LOG' AND d.requested_by='AUTO'
    AND d.status IN ('PENDING','RETRY','SENDING')
    AND EXISTS (SELECT 1 FROM fair_telegram_deliveries a
      WHERE a.report_id=d.report_id AND a.target_role='ADMIN' AND a.id<d.id
        AND ($2::boolean OR a.created_at<>d.created_at))`;

const reportPeriods = ['day', 'week', 'month'] as const;
type ScheduleUpdate = {
  periods?: Record<TelegramPeriod, boolean> | undefined;
  closeTime?: string | undefined;
  syncTime?: string | undefined;
  sendTime?: string | undefined;
};
type DeliverySettings = {
  managementChatId: string;
  intervalMs: number;
  groupIntervalMs: number;
};
type SettingsRow = {
  system_name?: string | null;
  schedule: ScheduleUpdate & {
    delivery?: DeliverySettings;
    copySinceDay?: string;
    starts?: Partial<Record<TelegramPeriod, string>>;
  };
  enabled: boolean;
  enabled_since_day: string | null;
  copy_to_management: boolean;
  changed_at: Date;
};
type StatementRow = { id: string; body: string; content_hash: string };

export class TelegramReportBlocked extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

export class TelegramReporting {
  private syncing = false;
  private scheduling = false;
  private sending = false;
  private checkedLegacyCopies = false;
  private lastSendAt = 0;
  private lastGroupAt = 0;
  private readonly chatLastSent = new Map<string, number>();
  private lastConnection: {
    state: 'UNTESTED' | 'CONNECTED' | 'FAILED';
    testedAt: string | null;
    username: string | null;
  } = { state: 'UNTESTED', testedAt: null, username: null };
  private readonly sendMinute: number;
  private readonly syncMinute: number;
  constructor(
    private readonly db: DataSource,
    private readonly bot: TelegramBotClient,
    private readonly source: TelegramAdminSource | null,
    private readonly logChatId: string | null,
    private readonly zone: string,
    private readonly weekStart: ReportWeekStart,
    sendTime: string,
    syncTime: string,
    private readonly intervalMs: number = 1500,
    private readonly groupIntervalMs: number = 4000,
    private readonly systemName: string = '',
    private readonly defaultCloseTime: string = '02:10',
  ) {
    const send = parseTelegramClock(sendTime);
    const sync = parseTelegramClock(syncTime);
    this.sendMinute = send.hour * 60 + send.minute;
    this.syncMinute = sync.hour * 60 + sync.minute;
    if (intervalMs < 1200 || groupIntervalMs < 3200)
      throw new RangeError('INVALID_TELEGRAM_RATE_LIMIT');
  }

  private day(now: Date = new Date()): string {
    return localJalaliDate(now, this.zone);
  }

  private clocks(settings: SettingsRow) {
    const clock = (minutes: number) =>
      `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
    return {
      closeTime: settings.schedule?.closeTime ?? this.defaultCloseTime,
      sendTime: settings.schedule?.sendTime ?? clock(this.sendMinute),
      syncTime: settings.schedule?.syncTime ?? clock(this.syncMinute),
    };
  }

  private periodEnabled(settings: SettingsRow, period: TelegramPeriod) {
    return settings.schedule?.periods?.[period] ?? true;
  }

  async accountingCloseTime() {
    return this.clocks(await this.getSettings()).closeTime;
  }

  private delivery(settings: SettingsRow) {
    return (
      settings.schedule?.delivery ?? {
        managementChatId: this.logChatId,
        intervalMs: this.intervalMs,
        groupIntervalMs: this.groupIntervalMs,
      }
    );
  }

  async setDelivery(delivery: DeliverySettings, previousGroup: string | null) {
    await this.db.transaction(async (tx) => {
      const [row] = await tx.query<SettingsRow[]>(
        'SELECT schedule FROM fair_telegram_settings WHERE id=1 FOR UPDATE',
      );
      if (!row) throw new Error('TELEGRAM_SETTINGS_MISSING');
      const old = this.delivery(row);
      if (old.managementChatId !== previousGroup)
        throw new TelegramReportBlocked('STALE_DESTINATION');
      await tx.query(
        `UPDATE fair_telegram_settings SET schedule=jsonb_set(schedule,'{delivery}',$1::jsonb),changed_at=now() WHERE id=1`,
        [JSON.stringify(delivery)],
      );
      await tx.query(
        `INSERT INTO fair_telegram_owner_actions(action,detail) VALUES('SETTINGS',$1::jsonb)`,
        [
          JSON.stringify({
            destinationChanged:
              old.managementChatId !== delivery.managementChatId,
            intervalMs: delivery.intervalMs,
            groupIntervalMs: delivery.groupIntervalMs,
          }),
        ],
      );
    });
    return { saved: true };
  }

  private async getSettings(): Promise<SettingsRow> {
    const rows = await this.db.query<SettingsRow[]>(
      'SELECT enabled,enabled_since_day,copy_to_management,changed_at,schedule,(SELECT system_name FROM fair_panel_settings WHERE id=1) AS system_name FROM fair_telegram_settings WHERE id=1',
    );
    if (!rows[0]) throw new Error('TELEGRAM_SETTINGS_MISSING');
    return rows[0];
  }

  async status() {
    const [settings, sync, count, test, broadcast] = await Promise.all([
      this.getSettings(),
      this.db.query<
        {
          last_attempt_day: string | null;
          last_success_at: Date | null;
          last_error: string | null;
        }[]
      >(
        'SELECT last_attempt_day,last_success_at,last_error FROM fair_telegram_sync_state WHERE id=1',
      ),
      this.db.query<{ count: string }[]>(
        'SELECT count(*)::text AS count FROM fair_telegram_recipients WHERE disabled=false',
      ),
      this.db.query<{ status: string; count: string }[]>(
        `SELECT status,count(*)::text AS count FROM fair_telegram_deliveries
         WHERE kind='TEST' AND created_at>=coalesce((
           SELECT max(created_at) FROM fair_telegram_owner_actions WHERE action='TEST_ALL'
         ),'infinity'::timestamptz) GROUP BY status`,
      ),
      this.db.query<{ status: string; count: string }[]>(
        `SELECT d.status,count(*)::text AS count
         FROM fair_telegram_deliveries d
         WHERE d.kind='MESSAGE' AND d.id IN (
           SELECT value::bigint FROM jsonb_array_elements_text(coalesce((
             SELECT detail->'deliveryIds' FROM fair_telegram_owner_actions
             WHERE action='BROADCAST' ORDER BY id DESC LIMIT 1
           ),'[]'::jsonb))
         ) GROUP BY d.status`,
      ),
    ]);
    return {
      enabled: settings.enabled,
      copyToManagement: settings.copy_to_management,
      botConfigured: this.bot.configured,
      connection: this.lastConnection,
      sourceConfigured: this.source !== null,
      managementConfigured: this.delivery(settings).managementChatId !== null,
      delivery: this.delivery(settings),
      recipients: Number(count[0]?.count ?? '0'),
      lastSync: sync[0]?.last_success_at ?? null,
      lastSyncError: sync[0]?.last_error ?? null,
      lastTestDelivery: Object.fromEntries(
        test.map((r) => [r.status, Number(r.count)]),
      ),
      lastBroadcastDelivery: Object.fromEntries(
        broadcast.map((r) => [r.status, Number(r.count)]),
      ),
      ...this.clocks(settings),
      periods: {
        day: this.periodEnabled(settings, 'day'),
        week: this.periodEnabled(settings, 'week'),
        month: this.periodEnabled(settings, 'month'),
      },
    };
  }

  async setSettings(
    enabled: boolean,
    copyToManagement: boolean,
    update: ScheduleUpdate = {},
  ) {
    if (enabled && !this.bot.configured)
      throw new TelegramReportBlocked('BOT_NOT_CONFIGURED');
    if (enabled && !this.source)
      throw new TelegramReportBlocked('ADMIN_SOURCE_NOT_CONFIGURED');
    if (enabled) {
      const [sync] = await this.db.query<
        { last_success_at: Date | null; last_error: string | null }[]
      >(
        'SELECT last_success_at,last_error FROM fair_telegram_sync_state WHERE id=1',
      );
      const syncedDay = sync?.last_success_at
        ? this.day(new Date(sync.last_success_at))
        : null;
      const today = this.day();
      if (
        sync?.last_error ||
        (syncedDay !== today && syncedDay !== previousJalaliDay(today))
      )
        throw new TelegramReportBlocked('ADMIN_SYNC_REQUIRED');
    }
    const day = this.day();
    await this.db.transaction(async (tx) => {
      const [previous] = await tx.query<SettingsRow[]>(
        'SELECT enabled,schedule,copy_to_management FROM fair_telegram_settings WHERE id=1 FOR UPDATE',
      );
      if (!previous) throw new Error('TELEGRAM_SETTINGS_MISSING');
      const schedule = { ...previous.schedule, ...update };
      const clocks = this.clocks({ ...previous, schedule });
      if (
        (update.closeTime || update.sendTime) &&
        clocks.sendTime < clocks.closeTime
      )
        throw new TelegramReportBlocked('SEND_BEFORE_CLOSE');
      if (update.periods) {
        const starts = { ...schedule.starts };
        for (const period of reportPeriods) {
          if (update.periods[period] && !this.periodEnabled(previous, period))
            starts[period] = day;
        }
        schedule.starts = starts;
      }
      if (previous.copy_to_management !== copyToManagement) {
        if (copyToManagement) schedule.copySinceDay = day;
        // Never revive unsent copies belonging to a previous activation.
        await tx.query(cancelAutomaticCopies, ['AUTO_COPY_DISABLED', true]);
      }
      if (previous.enabled !== enabled) {
        // Never revive an AUTO obligation from before this activation window.
        // Keep the historical delivery row for the Owner to inspect/resend.
        await tx.query(
          `UPDATE fair_telegram_deliveries SET status='FAILED',
            last_error='AUTO_DISABLED',claimed_until=NULL,updated_at=now()
           WHERE kind='REPORT' AND requested_by='AUTO'
             AND status IN ('PENDING','RETRY','SENDING')`,
        );
      }
      const disabled = reportPeriods.filter(
        (period) => schedule.periods?.[period] === false,
      );
      if (disabled.length) {
        await tx.query(
          `UPDATE fair_telegram_deliveries d SET status='FAILED',
            last_error='AUTO_DISABLED',claimed_until=NULL,updated_at=now()
           FROM fair_telegram_reports r WHERE r.id=d.report_id AND r.period=ANY($1::text[])
             AND d.requested_by='AUTO' AND d.status IN ('PENDING','RETRY','SENDING')`,
          [disabled],
        );
      }
      await tx.query(
        `UPDATE fair_telegram_settings SET enabled=$1,copy_to_management=$2,
         enabled_since_day=CASE WHEN $1::boolean AND NOT enabled THEN $3 ELSE enabled_since_day END,
         changed_at=now(),schedule=$4::jsonb WHERE id=1`,
        [enabled, copyToManagement, day, JSON.stringify(schedule)],
      );
    });
    await this.audit('SETTINGS', { enabled, copyToManagement, ...update });
    return this.status();
  }

  async connectionTest() {
    try {
      const bot = await this.bot.testConnection();
      this.lastConnection = {
        state: 'CONNECTED',
        testedAt: new Date().toISOString(),
        username: bot.username,
      };
      return bot;
    } catch (error) {
      this.lastConnection = {
        state: 'FAILED',
        testedAt: new Date().toISOString(),
        username: null,
      };
      throw error;
    }
  }

  async recipients() {
    const { managementChatId } = this.delivery(await this.getSettings());
    const list = await this.db.query<
      (Recipient & {
        synced_at: Date | null;
        message_status: string | null;
        message_error: string | null;
      })[]
    >(
      `WITH latest AS (
         SELECT DISTINCT ON (detail->>'adminId')
           detail->>'adminId' AS admin_id, (detail->>'deliveryId')::bigint AS delivery_id
         FROM fair_telegram_owner_actions WHERE action='ADMIN_MESSAGE'
         ORDER BY detail->>'adminId',id DESC
       )
       SELECT r.billing_admin_id::text,r.username,r.synced_chat_id::text,r.manual_chat_id::text,
         r.disabled,r.synced_at,d.status AS message_status,d.last_error AS message_error
       FROM fair_telegram_recipients r
       LEFT JOIN latest ON latest.admin_id=r.billing_admin_id::text
       LEFT JOIN fair_telegram_deliveries d ON d.id=latest.delivery_id
       WHERE r.source_instance_id='primary' ORDER BY r.username,r.billing_admin_id LIMIT 501`,
    );
    return list.map((row) => ({
      adminId: row.billing_admin_id,
      username: row.username,
      syncedChatId: row.synced_chat_id,
      manualChatId: row.manual_chat_id,
      effectiveChatId:
        row.manual_chat_id || row.synced_chat_id || managementChatId,
      disabled: row.disabled,
      syncedAt: row.synced_at,
      messageStatus: row.message_status,
      messageError: row.message_error,
    }));
  }

  async override(adminId: string, chatId: string | null) {
    const result = await this.db.query<{ billing_admin_id: string }[]>(
      `UPDATE fair_telegram_recipients SET manual_chat_id=$2::bigint,updated_at=now()
       WHERE source_instance_id='primary' AND billing_admin_id=$1::bigint
       RETURNING billing_admin_id::text`,
      [adminId, chatId],
    );
    if (!result.length) throw new TelegramReportBlocked('ADMIN_NOT_FOUND');
    await this.audit('OVERRIDE', { adminId, overridden: chatId !== null });
    return { saved: true };
  }

  async syncAdmins(manual = false) {
    if (!this.source)
      throw new TelegramReportBlocked('ADMIN_SOURCE_NOT_CONFIGURED');
    if (this.syncing) throw new TelegramReportBlocked('ADMIN_SYNC_IN_PROGRESS');
    this.syncing = true;
    try {
      const localDay = this.day();
      if (!manual) {
        const state = await this.db.query<
          { last_scheduled_day: string | null }[]
        >('SELECT last_scheduled_day FROM fair_telegram_sync_state WHERE id=1');
        if (state[0]?.last_scheduled_day === localDay)
          return { skipped: true, count: 0 };
      }
      await this.db.query(
        `UPDATE fair_telegram_sync_state SET last_attempt_day=$1,
          last_scheduled_day=CASE WHEN $2::boolean THEN last_scheduled_day ELSE $1 END WHERE id=1`,
        [localDay, manual],
      );
      let admins;
      try {
        admins = await this.source.list();
      } catch (error) {
        const code =
          error instanceof TelegramAdminSyncError
            ? error.code
            : 'SYNC_UNAVAILABLE';
        await this.db.query(
          'UPDATE fair_telegram_sync_state SET last_error=$1 WHERE id=1',
          [code],
        );
        throw new TelegramReportBlocked(code);
      }
      await this.db.transaction(async (tx) => {
        for (const admin of admins)
          await tx.query(
            `INSERT INTO fair_telegram_recipients
            (source_instance_id,billing_admin_id,username,synced_chat_id,disabled,synced_at)
           VALUES('primary',$1::bigint,$2,$3::bigint,$4,now())
           ON CONFLICT(source_instance_id,billing_admin_id) DO UPDATE SET
             username=excluded.username,synced_chat_id=excluded.synced_chat_id,
             disabled=excluded.disabled,synced_at=now(),updated_at=now()`,
            [admin.id, admin.username, admin.chatId, admin.disabled],
          );
        // A deleted upstream admin must never keep receiving broadcasts through
        // a stale cached chat ID. Manual overrides remain auditable but inactive.
        await tx.query(
          `UPDATE fair_telegram_recipients SET disabled=true,synced_chat_id=NULL,updated_at=now()
           WHERE source_instance_id='primary' AND
             NOT (billing_admin_id=ANY($1::bigint[]))`,
          [admins.map((admin) => admin.id)],
        );
        await tx.query(
          'UPDATE fair_telegram_sync_state SET last_success_at=now(),last_error=NULL WHERE id=1',
        );
      });
      if (manual) await this.audit('SYNC', { count: admins.length });
      return { skipped: false, count: admins.length };
    } finally {
      this.syncing = false;
    }
  }

  private async audit(action: string, detail: object) {
    await this.db.query(
      'INSERT INTO fair_telegram_owner_actions(action,detail) VALUES($1,$2::jsonb)',
      [action, JSON.stringify(detail)],
    );
  }

  /** Queue exactly `تست` to each reachable enabled admin, never fall back to the management group. */
  async testAll() {
    if (!this.bot.configured)
      throw new TelegramReportBlocked('BOT_NOT_CONFIGURED');
    const list = await this.recipients();
    const targets = [
      ...new Set(
        list
          .filter((a) => !a.disabled && (a.manualChatId || a.syncedChatId))
          .map((a) => a.manualChatId || a.syncedChatId!),
      ),
    ];
    if (targets.length > MAX_CAMPAIGN_ADMINS)
      throw new TelegramReportBlocked('TOO_MANY_ADMINS');
    return this.db.transaction(async (tx) => {
      await tx.query(
        "SELECT pg_advisory_xact_lock(hashtextextended('fair-telegram-test-all',0))",
      );
      const [gate] = await tx.query<{ id: string }[]>(
        `SELECT id::text FROM fair_telegram_owner_actions
         WHERE action IN ('TEST_ALL','BROADCAST') AND created_at>now()-interval '15 minutes'
         LIMIT 1`,
      );
      if (gate) throw new TelegramReportBlocked('TEST_RATE_LIMITED');
      await tx.query(
        `INSERT INTO fair_telegram_owner_actions(action,detail)
        VALUES('TEST_ALL',$1::jsonb)`,
        [JSON.stringify({ recipientCount: targets.length })],
      );
      for (const chatId of targets)
        await tx.query(
          `INSERT INTO fair_telegram_deliveries(kind,target_role,chat_id,body,requested_by)
         VALUES('TEST','ADMIN',$1::bigint,'تست','TEST')`,
          [chatId],
        );
      return {
        queued: targets.length,
        missing: list.filter(
          (a) => !a.disabled && !(a.manualChatId || a.syncedChatId),
        ).length,
      };
    });
  }

  private async broadcastTargets() {
    const list = await this.recipients();
    if (list.length > MAX_CAMPAIGN_ADMINS)
      throw new TelegramReportBlocked('TOO_MANY_ADMINS');
    const active = list.filter((a) => !a.disabled);
    const targets = [
      ...new Set(
        active
          .map((a) => a.manualChatId || a.syncedChatId)
          .filter((id): id is string => id !== null),
      ),
    ].sort();
    return {
      targets,
      missing: active.filter((a) => !(a.manualChatId || a.syncedChatId)).length,
    };
  }

  private broadcastToken(message: string, targets: string[]) {
    return createHash('sha256')
      .update(JSON.stringify([message, targets]))
      .digest('hex');
  }

  private validateMessage(message: string) {
    if (!this.bot.configured)
      throw new TelegramReportBlocked('BOT_NOT_CONFIGURED');
    if (!message.trim() || message.length > 3900 || message.includes('\0'))
      throw new TelegramReportBlocked('INVALID_MESSAGE');
  }

  async broadcastPreview(message: string) {
    this.validateMessage(message);
    const { targets, missing } = await this.broadcastTargets();
    return {
      recipients: targets.length,
      missing,
      confirmationToken: this.broadcastToken(message, targets),
    };
  }

  /** Owner-confirmed plain-text announcement; independent of automatic billing. */
  async broadcast(message: string, confirmationToken: string) {
    this.validateMessage(message);
    return this.db.transaction(async (tx) => {
      await tx.query(
        "SELECT pg_advisory_xact_lock(hashtextextended('fair-telegram-test-all',0))",
      );
      const { targets, missing } = await this.broadcastTargets();
      if (this.broadcastToken(message, targets) !== confirmationToken)
        throw new TelegramReportBlocked('RECIPIENT_PREVIEW_CHANGED');
      if (!targets.length)
        throw new TelegramReportBlocked('NO_DELIVERY_DESTINATION');
      const [gate] = await tx.query<{ id: string }[]>(
        `SELECT id::text FROM fair_telegram_owner_actions
         WHERE action IN ('TEST_ALL','BROADCAST')
           AND created_at>now()-interval '15 minutes' LIMIT 1`,
      );
      if (gate) throw new TelegramReportBlocked('TEST_RATE_LIMITED');
      const [pending] = await tx.query<{ id: string }[]>(
        `SELECT id::text FROM fair_telegram_deliveries
         WHERE kind='MESSAGE' AND status IN ('PENDING','RETRY','SENDING')
         LIMIT 1`,
      );
      if (pending) {
        throw new TelegramReportBlocked('BROADCAST_IN_PROGRESS');
      }
      const ids: string[] = [];
      for (const chatId of targets) {
        const [row] = await tx.query<{ id: string }[]>(
          `INSERT INTO fair_telegram_deliveries
           (kind,target_role,chat_id,body,requested_by)
           VALUES('MESSAGE','ADMIN',$1::bigint,$2,'MANUAL') RETURNING id::text`,
          [chatId, message],
        );
        if (!row) throw new Error('BROADCAST_INSERT_FAILED');
        ids.push(row.id);
      }
      await tx.query(
        `INSERT INTO fair_telegram_owner_actions(action,detail)
         VALUES('BROADCAST',$1::jsonb)`,
        [JSON.stringify({ recipientCount: ids.length, deliveryIds: ids })],
      );
      return { queued: ids.length, missing };
    });
  }

  /** One explicitly selected private destination. No management fallback or copies. */
  async messageOne(adminId: string, expectedChatId: string, message: string) {
    this.validateMessage(message);
    return this.db.transaction(async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
        `fair-telegram-message-one-${expectedChatId}`,
      ]);
      const [recipient] = await tx.query<Recipient[]>(
        `SELECT billing_admin_id::text,username,synced_chat_id::text,manual_chat_id::text,disabled
         FROM fair_telegram_recipients WHERE source_instance_id='primary' AND billing_admin_id=$1::bigint
         FOR SHARE`,
        [adminId],
      );
      if (!recipient || recipient.disabled)
        throw new TelegramReportBlocked('ADMIN_NOT_AVAILABLE');
      const chatId = recipient.manual_chat_id || recipient.synced_chat_id;
      if (!chatId) throw new TelegramReportBlocked('NO_DELIVERY_DESTINATION');
      if (chatId !== expectedChatId)
        throw new TelegramReportBlocked('RECIPIENT_PREVIEW_CHANGED');
      const [recent] = await tx.query<{ id: string }[]>(
        `SELECT id::text FROM fair_telegram_deliveries
         WHERE kind='MESSAGE' AND chat_id=$1::bigint
           AND created_at>now()-interval '30 seconds' LIMIT 1`,
        [chatId],
      );
      if (recent) throw new TelegramReportBlocked('ADMIN_MESSAGE_RATE_LIMITED');
      const [delivery] = await tx.query<{ id: string }[]>(
        `INSERT INTO fair_telegram_deliveries(kind,target_role,chat_id,body,requested_by)
         VALUES('MESSAGE','ADMIN',$1::bigint,$2,'MANUAL') RETURNING id::text`,
        [chatId, message],
      );
      if (!delivery) throw new Error('TELEGRAM_MESSAGE_NOT_QUEUED');
      await tx.query(
        'INSERT INTO fair_telegram_owner_actions(action,detail) VALUES($1,$2::jsonb)',
        ['ADMIN_MESSAGE', JSON.stringify({ adminId, deliveryId: delivery.id })],
      );
      return { queued: 1 };
    });
  }

  async testOne(adminId: string) {
    if (!this.bot.configured)
      throw new TelegramReportBlocked('BOT_NOT_CONFIGURED');
    const [recipient] = await this.db.query<Recipient[]>(
      `SELECT billing_admin_id::text,username,synced_chat_id::text,manual_chat_id::text,disabled
       FROM fair_telegram_recipients
       WHERE source_instance_id='primary' AND billing_admin_id=$1::bigint`,
      [adminId],
    );
    if (!recipient || recipient.disabled)
      throw new TelegramReportBlocked('ADMIN_NOT_AVAILABLE');
    const chatId = recipient.manual_chat_id || recipient.synced_chat_id;
    if (!chatId || chatId.startsWith('-'))
      throw new TelegramReportBlocked('NO_PRIVATE_DESTINATION');
    await this.db.transaction(async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
        `fair-telegram-test-one-${chatId}`,
      ]);
      const [recent] = await tx.query<{ id: string }[]>(
        `SELECT id::text FROM fair_telegram_deliveries
         WHERE kind='TEST' AND chat_id=$1::bigint
           AND created_at>now()-interval '30 seconds' LIMIT 1`,
        [chatId],
      );
      if (recent) throw new TelegramReportBlocked('TEST_RATE_LIMITED');
      await tx.query(
        `INSERT INTO fair_telegram_deliveries(kind,target_role,chat_id,body,requested_by)
         VALUES('TEST','ADMIN',$1::bigint,'تست','TEST')`,
        [chatId],
      );
    });
    await this.audit('TEST_ONE', { adminId });
    return { queued: 1 };
  }

  // Sparse closures are normal. Require source-wide daily evidence and
  // reject known gaps before interpreting an absent admin-day as inactivity.
  private async coverage(
    period: TelegramPeriod,
    bounds: { start: string; end: string },
    adminId?: string,
  ) {
    if (period === 'day')
      return { complete: true, unfinished: new Set<string>() };
    const window = jalaliValidityWindow(this.zone, bounds.start, bounds.end);
    const [health] = await this.db.query<
      { complete: boolean; unfinished: string[] }[]
    >(
      `
      SELECT (SELECT count(DISTINCT local_day) FROM fair_shadow_days
        WHERE source_instance_id='primary' AND local_day BETWEEN $1 AND $2)=$3
        AND NOT EXISTS (SELECT 1 FROM pasarguard_webhook_batches b
          WHERE b.source_instance_id='primary' AND b.received_at >= $4 AND b.received_at < $5::timestamptz + interval '10 minutes'
          AND (b.processing_status <> 'NORMALIZED' OR EXISTS (
            SELECT 1 FROM pasarguard_ingestion_issues i WHERE i.batch_id=b.id AND i.resolved_at IS NULL)))
          AS complete,
        ARRAY(SELECT DISTINCT e.billing_admin_id::text FROM pasarguard_events e
          WHERE e.source_instance_id='primary' AND e.source_enqueued_at >= $4 AND e.source_enqueued_at < $5
          AND ($6::bigint IS NULL OR e.billing_admin_id=$6)
          AND e.action IN ('user_created','user_updated','data_usage_reset','data_reset_by_next')
          AND NOT EXISTS (SELECT 1 FROM fair_shadow_items i WHERE i.event_id=e.id)
          AND NOT EXISTS (SELECT 1 FROM fair_shadow_late_events l WHERE l.event_id=e.id)
        ) AS unfinished`,
      [
        bounds.start,
        bounds.end,
        jalaliSpanDays(bounds.start, bounds.end),
        window.fromUtc,
        window.untilUtc,
        adminId ?? null,
      ],
    );
    return {
      complete: health?.complete === true,
      unfinished: new Set(health?.unfinished),
    };
  }

  private async createStatement(
    adminId: string,
    period: TelegramPeriod,
    date: string,
    systemName: string,
  ): Promise<StatementRow> {
    const bounds = completePeriodBounds(date, period, this.weekStart);
    if (bounds.end >= this.day())
      throw new TelegramReportBlocked('PERIOD_NOT_CLOSED');
    const coverage = await this.coverage(period, bounds, adminId);
    if (!coverage.complete || coverage.unfinished.has(adminId))
      throw new TelegramReportBlocked('PERIOD_MISSING_DAILY_CLOSURES');
    const existing = await this.db.query<StatementRow[]>(
      `SELECT id::text,body,content_hash FROM fair_telegram_reports
       WHERE source_instance_id='primary' AND billing_admin_id=$1::bigint
         AND period=$2 AND start_day=$3 AND end_day=$4`,
      [adminId, period, bounds.start, bounds.end],
    );
    if (existing[0]) {
      // Older versions could materialize a snapshot before its day was fully
      // verified. Never bypass current closure guards by reusing that row.
      const [closure] = await this.db.query<
        { days: string; pending: string; not_ready: string }[]
      >(
        `SELECT count(*)::text AS days,coalesce(sum(r.pending),0)::text AS pending,
           count(*) FILTER(WHERE NOT ${closedDayEvidence})::text AS not_ready
         FROM fair_shadow_day_reports r JOIN fair_shadow_days d ON d.id=r.day_id
         WHERE r.source='primary' AND r.admin=$1 AND r.day BETWEEN $2 AND $3`,
        [adminId, bounds.start, bounds.end],
      );
      if (!closure || Number(closure.days) < 1)
        throw new TelegramReportBlocked('PERIOD_MISSING_DAILY_CLOSURES');
      if (closure.pending !== '0' || closure.not_ready !== '0')
        throw new TelegramReportBlocked('PERIOD_PENDING_REVIEW');
      return existing[0];
    }

    return this.db.transaction('REPEATABLE READ', async (tx) => {
      const already = await tx.query<StatementRow[]>(
        `SELECT id::text,body,content_hash FROM fair_telegram_reports
         WHERE source_instance_id='primary' AND billing_admin_id=$1::bigint
           AND period=$2 AND start_day=$3 AND end_day=$4`,
        [adminId, period, bounds.start, bounds.end],
      );
      if (already[0]) return already[0];

      const [aggregate] = await tx.query<
        {
          count: string;
          pending: string;
          not_ready: string;
          amount: string;
          bytes: string;
        }[]
      >(
        `SELECT count(*)::text AS count,coalesce(sum(r.pending),0)::text AS pending,
          count(*) FILTER(WHERE NOT ${closedDayEvidence})::text AS not_ready,
          coalesce(sum(amount_toman),0)::text AS amount,
          coalesce(sum(sold_bytes),0)::text AS bytes
         FROM fair_shadow_day_reports r
         JOIN fair_shadow_days d ON d.id=r.day_id
         WHERE r.source='primary' AND r.admin=$1 AND r.day BETWEEN $2 AND $3`,
        [adminId, bounds.start, bounds.end],
      );
      if (!aggregate || Number(aggregate.count) < 1)
        throw new TelegramReportBlocked('PERIOD_MISSING_DAILY_CLOSURES');
      if (aggregate.pending !== '0' || aggregate.not_ready !== '0')
        throw new TelegramReportBlocked('PERIOD_PENDING_REVIEW');

      const entries = await tx.query<{ bytes: string; count: string }[]>(
        `WITH charges AS (
           SELECT i.data_limit_bytes::text AS bytes FROM fair_shadow_items i
           JOIN fair_shadow_days d ON d.id=i.day_id
           WHERE d.source_instance_id='primary' AND d.billing_admin_id=$1::bigint
             AND d.local_day BETWEEN $2 AND $3 AND i.amount_toman IS NOT NULL
           UNION ALL
           SELECT r.package_bytes::text AS bytes FROM fair_shadow_reviews r
           JOIN fair_shadow_days d ON d.id=r.day_id
           WHERE d.source_instance_id='primary' AND d.billing_admin_id=$1::bigint
             AND d.local_day BETWEEN $2 AND $3 AND r.amount_toman>0
         ) SELECT bytes,count(*)::text AS count FROM charges GROUP BY bytes ORDER BY bytes::numeric`,
        [adminId, bounds.start, bounds.end],
      );
      const breakdown: Breakdown = entries.map((row) => ({
        bytes: row.bytes,
        count: Number(row.count),
      }));
      const [owner] = await tx.query<{ username: string }[]>(
        `SELECT username FROM fair_telegram_recipients
         WHERE source_instance_id='primary' AND billing_admin_id=$1::bigint
         UNION ALL SELECT billing_admin_username AS username FROM pasarguard_events
         WHERE source_instance_id='primary' AND billing_admin_id=$1::bigint
         ORDER BY username LIMIT 1`,
        [adminId],
      );
      const name = adminId === '0' ? 'ALL_ADMINS' : owner?.username || adminId;
      const body = renderTelegramReport({
        systemName,
        adminName: name,
        period,
        startDay: bounds.start,
        endDay: bounds.end,
        totalToman: aggregate.amount,
        soldBytes: aggregate.bytes,
        breakdown,
      });
      await tx.query(
        `INSERT INTO fair_telegram_reports
          (source_instance_id,billing_admin_id,period,start_day,end_day,
           amount_toman,sold_bytes,package_breakdown,body,content_hash)
         VALUES('primary',$1::bigint,$2,$3,$4,$5::bigint,$6::numeric,$7::jsonb,$8,$9)
         ON CONFLICT(source_instance_id,billing_admin_id,period,start_day,end_day) DO NOTHING`,
        [
          adminId,
          period,
          bounds.start,
          bounds.end,
          aggregate.amount,
          aggregate.bytes,
          JSON.stringify(breakdown),
          body,
          reportHash(body),
        ],
      );
      const [record] = await tx.query<StatementRow[]>(
        `SELECT id::text,body,content_hash FROM fair_telegram_reports
         WHERE source_instance_id='primary' AND billing_admin_id=$1::bigint
           AND period=$2 AND start_day=$3 AND end_day=$4`,
        [adminId, period, bounds.start, bounds.end],
      );
      if (!record) throw new Error('TELEGRAM_STATEMENT_NOT_CREATED');
      return record;
    });
  }

  /** Existing immutable statement is reused even for a requested resend. */
  async queueOne(
    adminId: string,
    period: TelegramPeriod,
    date: string,
    scope: TargetScope = 'both',
    explicitResend = false,
    requestedBy: 'AUTO' | 'MANUAL' = 'MANUAL',
  ) {
    const settings = await this.getSettings();
    // The global switch controls the scheduler, not explicitly requested sends.
    if (
      requestedBy === 'AUTO' &&
      (!settings.enabled || !this.periodEnabled(settings, period))
    )
      throw new TelegramReportBlocked('TELEGRAM_AUTOMATION_DISABLED');
    if (requestedBy === 'MANUAL' && !this.bot.configured)
      throw new TelegramReportBlocked('BOT_NOT_CONFIGURED');
    const report =
      adminId === '0'
        ? (
            await this.db.query<StatementRow[]>(
              `SELECT id::text,body,content_hash FROM fair_telegram_reports
           WHERE source_instance_id='primary' AND billing_admin_id=0
             AND period=$1 AND start_day=$2 AND end_day=$3`,
              [
                period,
                completePeriodBounds(date, period, this.weekStart).start,
                completePeriodBounds(date, period, this.weekStart).end,
              ],
            )
          )[0]
        : await this.createStatement(
            adminId,
            period,
            date,
            settings.system_name ?? this.systemName,
          );
    if (!report) throw new TelegramReportBlocked('REPORT_NOT_READY');
    const [recipient] = await this.db.query<Recipient[]>(
      `SELECT billing_admin_id::text,username,synced_chat_id::text,manual_chat_id::text,disabled
       FROM fair_telegram_recipients WHERE source_instance_id='primary' AND billing_admin_id=$1::bigint`,
      [adminId],
    );
    if (recipient?.disabled) throw new TelegramReportBlocked('ADMIN_DISABLED');
    const { managementChatId } = this.delivery(settings);
    const targets = (
      adminId === '0'
        ? managementChatId
          ? [{ role: 'LOG' as const, chatId: managementChatId }]
          : []
        : telegramTargets(
            recipient?.synced_chat_id ?? null,
            recipient?.manual_chat_id ?? null,
            managementChatId,
            settings.copy_to_management,
          )
    ).filter(
      (target) =>
        scope === 'both' ||
        (scope === 'admin' ? target.role === 'ADMIN' : target.role === 'LOG'),
    );
    if (!targets.length)
      throw new TelegramReportBlocked(
        scope === 'admin'
          ? 'NO_PRIVATE_DESTINATION'
          : 'NO_DELIVERY_DESTINATION',
      );
    const queued: { role: string; chatId: string; status: string }[] = [];
    await this.db.transaction(async (tx) => {
      let insertedAdmin = false;
      for (const target of targets) {
        if (
          requestedBy === 'AUTO' &&
          target.role === 'LOG' &&
          adminId !== '0'
        ) {
          if (recipient?.manual_chat_id || recipient?.synced_chat_id) {
            // A missing LOG row is not a delivery obligation on its own.
            if (!insertedAdmin) continue;
            const [live] = await tx.query<SettingsRow[]>(
              'SELECT schedule,copy_to_management FROM fair_telegram_settings WHERE id=1 FOR SHARE',
            );
            if (
              !live?.copy_to_management ||
              this.delivery(live).managementChatId !== target.chatId ||
              (live.schedule.copySinceDay &&
                completePeriodBounds(date, period, this.weekStart).end <
                  live.schedule.copySinceDay)
            )
              continue;
          } else {
            // Losing the private destination must not replay old ADMIN reports.
            const prior = await tx.query<{ id: string }[]>(
              "SELECT id FROM fair_telegram_deliveries WHERE report_id=$1 AND target_role='ADMIN' LIMIT 1",
              [report.id],
            );
            if (prior.length) continue;
          }
        }
        if (requestedBy === 'MANUAL' && !settings.enabled) {
          // A legacy AUTO row must not intercept an explicit manual request.
          await tx.query(
            `UPDATE fair_telegram_deliveries SET status='FAILED',
              last_error='AUTO_SUPERSEDED',claimed_until=NULL,updated_at=now()
             WHERE report_id=$1::bigint AND target_role=$2 AND requested_by='AUTO'
               AND status IN ('PENDING','RETRY','SENDING')`,
            [report.id, target.role],
          );
        }
        const [last] = await tx.query<
          {
            status: string;
            requested_by: string;
          }[]
        >(
          `SELECT status,requested_by FROM fair_telegram_deliveries
           WHERE report_id=$1::bigint AND target_role=$2
           ORDER BY id DESC LIMIT 1`,
          [report.id, target.role],
        );
        if (
          last &&
          (['PENDING', 'SENDING', 'RETRY'].includes(last.status) ||
            (!explicitResend &&
              ['SENT', 'FAILED'].includes(last.status) &&
              !(
                requestedBy === 'MANUAL' &&
                last.requested_by === 'AUTO' &&
                last.status === 'FAILED'
              )))
        ) {
          queued.push({
            role: target.role,
            chatId: target.chatId,
            status: last.status,
          });
          continue;
        }
        const inserted = await tx.query<{ id: string }[]>(
          `INSERT INTO fair_telegram_deliveries
            (report_id,kind,target_role,chat_id,body,requested_by)
           VALUES($1::bigint,'REPORT',$2,$3::bigint,$4,$5)
           ON CONFLICT DO NOTHING RETURNING id`,
          [report.id, target.role, target.chatId, report.body, requestedBy],
        );
        if (target.role === 'ADMIN') insertedAdmin = inserted.length === 1;
        queued.push({
          role: target.role,
          chatId: target.chatId,
          status: 'PENDING',
        });
      }
    });
    if (requestedBy === 'MANUAL')
      await this.audit('SEND', {
        adminId,
        period,
        date,
        scope,
        explicitResend,
      });
    return { reportId: report.id, deliveries: queued };
  }

  async bulkPreview(period: TelegramPeriod, date: string) {
    const bounds = completePeriodBounds(date, period, this.weekStart);
    if (bounds.end >= this.day())
      throw new TelegramReportBlocked('PERIOD_NOT_CLOSED');
    const admins = await this.db.query<
      { admin: string; days: string; pending: string; not_ready: string }[]
    >(
      `SELECT r.admin,count(*)::text AS days,coalesce(sum(r.pending),0)::text AS pending,
         count(*) FILTER(WHERE NOT ${closedDayEvidence})::text AS not_ready
       FROM fair_shadow_day_reports r JOIN fair_shadow_days d ON d.id=r.day_id
       WHERE r.source='primary' AND r.day BETWEEN $1 AND $2
       GROUP BY r.admin ORDER BY r.admin LIMIT 501`,
      [bounds.start, bounds.end],
    );
    if (admins.length > MAX_CAMPAIGN_ADMINS)
      throw new TelegramReportBlocked('TOO_MANY_ADMINS');
    const recipients = await this.recipients();
    const byId = new Map(recipients.map((row) => [row.adminId, row]));
    const settings = await this.getSettings();
    const coverage = await this.coverage(period, bounds);
    const history = await this.db.query<
      { admin: string; role: string; status: string }[]
    >(
      `
      SELECT DISTINCT ON (r.billing_admin_id,d.target_role)
        r.billing_admin_id::text AS admin,d.target_role AS role,d.status
      FROM fair_telegram_reports r JOIN fair_telegram_deliveries d ON d.report_id=r.id
      WHERE r.source_instance_id='primary' AND r.period=$1 AND r.start_day=$2 AND r.end_day=$3
      ORDER BY r.billing_admin_id,d.target_role,d.id DESC`,
      [period, bounds.start, bounds.end],
    );
    const latest = new Map(
      history.map((row) => [row.admin + '/' + row.role, row.status]),
    );
    const snapshot = admins.map(({ admin, days, pending, not_ready }) => {
      const recipient = byId.get(admin);
      const targets = telegramTargets(
        recipient?.syncedChatId ?? null,
        recipient?.manualChatId ?? null,
        this.delivery(settings).managementChatId,
        settings.copy_to_management,
      );
      const role = targets[0]?.role;
      const status = role ? latest.get(admin + '/' + role) : undefined;
      const state =
        pending !== '0'
          ? 'REVIEW'
          : !coverage.complete ||
              coverage.unfinished.has(admin) ||
              not_ready !== '0'
            ? 'INCOMPLETE'
            : recipient?.disabled
              ? 'DISABLED'
              : !role
                ? 'NO_TARGET'
                : status === 'SENT'
                  ? 'SENT'
                  : status === 'FAILED'
                    ? 'FAILED'
                    : status
                      ? 'QUEUED'
                      : 'READY';
      return {
        admin,
        days,
        pending,
        not_ready,
        targets,
        reason:
          state === 'INCOMPLETE'
            ? !coverage.complete
              ? 'SOURCE'
              : coverage.unfinished.has(admin)
                ? 'EVENTS'
                : 'CLOSURE'
            : null,
        state,
        name: recipient?.username ?? admin,
        manager: latest.get(admin + '/ADMIN'),
        group: latest.get(admin + '/LOG'),
      };
    });
    const details = snapshot.map(({ targets, ...detail }) => ({
      ...detail,
      role: targets[0]?.role,
    }));
    const ready = details.filter((row) => row.state === 'READY').length;
    const held = details.filter((row) =>
      ['REVIEW', 'INCOMPLETE', 'DISABLED', 'NO_TARGET'].includes(row.state),
    ).length;
    const confirmationToken = createHash('sha256')
      .update(
        JSON.stringify([period, bounds, snapshot, settings.copy_to_management]),
      )
      .digest('hex');
    return {
      recipients: admins.length,
      ready,
      held,
      details,
      confirmationToken,
    };
  }

  async queueAll(
    period: TelegramPeriod,
    date: string,
    confirmationToken: string,
  ) {
    if (!this.bot.configured)
      throw new TelegramReportBlocked('BOT_NOT_CONFIGURED');
    const preview = await this.bulkPreview(period, date);
    if (preview.confirmationToken !== confirmationToken)
      throw new TelegramReportBlocked('RECIPIENT_PREVIEW_CHANGED');
    if (preview.ready === 0)
      throw new TelegramReportBlocked('NO_ELIGIBLE_REPORTS');
    let queued = 0;
    let held = preview.held;
    for (const { admin, state } of preview.details) {
      if (state !== 'READY') continue;
      try {
        await this.queueOne(admin, period, date, 'both', false, 'MANUAL');
        queued++;
      } catch (error) {
        if (error instanceof TelegramReportBlocked) held++;
        else throw error;
      }
    }
    await this.audit('SEND_ALL', { period, date, queued, held });
    return { queued, held };
  }

  async deliveryHistory(
    period: TelegramPeriod,
    date: string,
    adminId?: string,
  ) {
    const bounds = completePeriodBounds(date, period, this.weekStart);
    return this.db.query<
      {
        reportId: string;
        adminId: string;
        username: string;
        amountToman: string;
        soldBytes: string;
        createdAt: Date;
        role: string | null;
        status: string | null;
        chatId: string | null;
        messageId: string | null;
        sentAt: Date | null;
        error: string | null;
      }[]
    >(
      `SELECT r.id::text AS "reportId",r.billing_admin_id::text AS "adminId",
         coalesce(a.username,r.billing_admin_id::text) AS username,
         r.amount_toman::text AS "amountToman",r.sold_bytes::text AS "soldBytes",
         r.created_at AS "createdAt",d.target_role AS role,d.status,
         d.chat_id::text AS "chatId",d.message_id::text AS "messageId",
         d.sent_at AS "sentAt",d.last_error AS error
       FROM fair_telegram_reports r LEFT JOIN fair_telegram_recipients a
         ON a.source_instance_id=r.source_instance_id AND a.billing_admin_id=r.billing_admin_id
       LEFT JOIN fair_telegram_deliveries d ON d.report_id=r.id
       WHERE r.source_instance_id='primary' AND r.period=$1 AND r.start_day=$2 AND r.end_day=$3
         AND ($4::bigint IS NULL OR r.billing_admin_id=$4::bigint)
       ORDER BY r.billing_admin_id,d.id DESC LIMIT 1000`,
      [period, bounds.start, bounds.end, adminId ?? null],
    );
  }

  private async scheduleAutomatic(now: Date) {
    if (this.scheduling) return;
    this.scheduling = true;
    try {
      const settings = await this.getSettings();
      if (!settings.enabled || !settings.enabled_since_day || !this.source)
        return;
      const send = parseTelegramClock(this.clocks(settings).sendTime);
      const due = localMinute(now, this.zone) >= send.hour * 60 + send.minute;
      const today = this.day(now);
      const [gate] = await this.db.query<{ first_end: string }[]>(
        "SELECT detail->>'firstEnd' AS first_end FROM fair_telegram_owner_actions WHERE action='PERIOD_CUTOVER' ORDER BY id LIMIT 1",
      );
      const firstEnd =
        gate?.first_end ?? (due ? today : previousJalaliDay(today));
      if (!gate) await this.audit('PERIOD_CUTOVER', { firstEnd });
      if (!due) return;
      // When upstream ID sync is configured, do not broadcast to stale cached
      // recipients after a missed or failed pre-report sync. An Owner can run
      // manual sync after midnight to release the gate safely.
      if (this.source) {
        const [last] = await this.db.query<
          { last_success_at: Date | null; last_error: string | null }[]
        >(
          'SELECT last_success_at,last_error FROM fair_telegram_sync_state WHERE id=1',
        );
        const syncedDay = last?.last_success_at
          ? this.day(new Date(last.last_success_at))
          : null;
        if (
          last?.last_error ||
          (syncedDay !== today && syncedDay !== previousJalaliDay(today))
        )
          return;
      }
      const rows = await this.db.query<
        { admin: string; day: string; pending: number; ready: boolean }[]
      >(
        `SELECT r.admin,r.day,r.pending,${closedDayEvidence} AS ready
         FROM fair_shadow_day_reports r JOIN fair_shadow_days d ON d.id=r.day_id
         WHERE r.source='primary' AND r.day>=$1 AND r.day<$2
         ORDER BY r.day DESC,r.admin LIMIT 1000`,
        [settings.enabled_since_day, today],
      );
      for (const row of rows) {
        if (row.pending > 0 || !row.ready) {
          await this.db.query(
            `INSERT INTO fair_telegram_held_days
             (source_instance_id,billing_admin_id,local_day)
             VALUES('primary',$1::bigint,$2) ON CONFLICT DO NOTHING`,
            [row.admin, row.day],
          );
          continue;
        }
        const [held] = await this.db.query<{ held: boolean }[]>(
          `SELECT EXISTS(SELECT 1 FROM fair_telegram_held_days WHERE
            source_instance_id='primary' AND billing_admin_id=$1::bigint
            AND local_day=$2) AS held`,
          [row.admin, row.day],
        );
        if (
          held?.held ||
          !this.periodEnabled(settings, 'day') ||
          row.day <
            (settings.schedule?.starts?.day ?? settings.enabled_since_day)
        )
          continue;
        try {
          await this.queueOne(row.admin, 'day', row.day, 'both', false, 'AUTO');
        } catch (error) {
          if (!(error instanceof TelegramReportBlocked)) throw error;
        }
      }
      // Never replay a period whose send window had already opened at upgrade.
      const yesterday = previousJalaliDay(today);
      for (const period of ['week', 'month'] as const) {
        const bounds = completePeriodBounds(yesterday, period, this.weekStart);
        if (
          !this.periodEnabled(settings, period) ||
          bounds.end !== yesterday ||
          bounds.end < settings.enabled_since_day ||
          bounds.end <
            (settings.schedule?.starts?.[period] ??
              settings.enabled_since_day) ||
          bounds.end < firstEnd
        )
          continue;
        // Discover the whole period independently of the bounded daily backlog.
        // Old daily holds remain auditable, only current review evidence blocks a period.
        const preview = await this.bulkPreview(period, yesterday);
        for (const { admin, state } of preview.details) {
          if (state !== 'READY') continue;
          try {
            await this.queueOne(
              admin,
              period,
              yesterday,
              'both',
              false,
              'AUTO',
            );
          } catch (error) {
            if (!(error instanceof TelegramReportBlocked)) throw error;
          }
        }
        await this.queueAggregate(period, yesterday, settings);
      }
      if (
        this.periodEnabled(settings, 'day') &&
        yesterday >=
          (settings.schedule?.starts?.day ?? settings.enabled_since_day)
      )
        await this.queueAggregate('day', yesterday, settings);
    } finally {
      this.scheduling = false;
    }
  }

  private async queueAggregate(
    period: TelegramPeriod,
    date: string,
    settings: SettingsRow,
  ) {
    const { managementChatId } = this.delivery(settings);
    if (!managementChatId) return;
    const systemName = settings.system_name ?? this.systemName;
    const bounds = completePeriodBounds(date, period, this.weekStart);
    const coverage = await this.coverage(period, bounds);
    if (!coverage.complete || coverage.unfinished.size) return;
    const source = await this.db.query<
      { admin: string; count: string; pending: string; not_ready: string }[]
    >(
      `SELECT r.admin,count(*)::text AS count,sum(r.pending)::text AS pending,
         count(*) FILTER(WHERE NOT ${closedDayEvidence})::text AS not_ready
       FROM fair_shadow_day_reports r JOIN fair_shadow_days d ON d.id=r.day_id
       WHERE r.source='primary' AND r.day BETWEEN $1 AND $2
       GROUP BY r.admin`,
      [bounds.start, bounds.end],
    );
    if (
      !source.length ||
      source.some(
        (r) => Number(r.count) < 1 || r.pending !== '0' || r.not_ready !== '0',
      )
    )
      return;
    const reports = await this.db.query<
      {
        admin: string;
        amount: string;
        bytes: string;
        breakdown: Breakdown;
      }[]
    >(
      `SELECT billing_admin_id::text AS admin,amount_toman::text AS amount,
        sold_bytes::text AS bytes,package_breakdown AS breakdown
       FROM fair_telegram_reports WHERE source_instance_id='primary' AND billing_admin_id<>0
         AND period=$1 AND start_day=$2 AND end_day=$3`,
      [period, bounds.start, bounds.end],
    );
    if (reports.length !== source.length) return;
    const amount = reports.reduce((sum, r) => sum + BigInt(r.amount), 0n);
    const bytes = reports.reduce((sum, r) => sum + BigInt(r.bytes), 0n);
    const byPackage = new Map<string, number>();
    for (const report of reports)
      for (const row of report.breakdown)
        byPackage.set(row.bytes, (byPackage.get(row.bytes) ?? 0) + row.count);
    const breakdown = [...byPackage].map(([value, count]) => ({
      bytes: value,
      count,
    }));
    const body = renderTelegramReport({
      systemName,
      adminName: 'ALL_ADMINS',
      period,
      startDay: bounds.start,
      endDay: bounds.end,
      totalToman: amount.toString(),
      soldBytes: bytes.toString(),
      breakdown,
    });
    await this.db.query(
      `INSERT INTO fair_telegram_reports
       (source_instance_id,billing_admin_id,period,start_day,end_day,
        amount_toman,sold_bytes,package_breakdown,body,content_hash)
       VALUES('primary',0,$1,$2,$3,$4::bigint,$5::numeric,$6::jsonb,$7,$8)
       ON CONFLICT DO NOTHING`,
      [
        period,
        bounds.start,
        bounds.end,
        amount.toString(),
        bytes.toString(),
        JSON.stringify(breakdown),
        body,
        reportHash(body),
      ],
    );
    const [report] = await this.db.query<StatementRow[]>(
      `SELECT id::text,body,content_hash FROM fair_telegram_reports
       WHERE source_instance_id='primary' AND billing_admin_id=0 AND
         period=$1 AND start_day=$2 AND end_day=$3`,
      [period, bounds.start, bounds.end],
    );
    if (!report) return;
    const [already] = await this.db.query<{ id: string }[]>(
      `SELECT id::text FROM fair_telegram_deliveries
       WHERE report_id=$1::bigint AND target_role='LOG' LIMIT 1`,
      [report.id],
    );
    if (already) return;
    await this.db.query(
      `INSERT INTO fair_telegram_deliveries
       (report_id,kind,target_role,chat_id,body,requested_by)
       VALUES($1::bigint,'REPORT','LOG',$2::bigint,$3,'AUTO')
       ON CONFLICT DO NOTHING`,
      [report.id, managementChatId, report.body],
    );
  }

  async schedulerTick(now: Date = new Date()) {
    const sync = parseTelegramClock(
      this.clocks(await this.getSettings()).syncTime,
    );
    if (
      this.source &&
      localMinute(now, this.zone) >= sync.hour * 60 + sync.minute
    ) {
      try {
        await this.syncAdmins(false);
      } catch {
        /* The settings page shows the sanitized sync error. */
      }
    }
    await this.scheduleAutomatic(now);
  }

  /** One per process tick, durably claimed; no network call under an open SQL lock. */
  // Keep the accepted text SENT. A media retry must never re-enter sendMessage.
  private async dispatchDetails(record: {
    id: string;
    chat_id: string;
    report_id: string;
    message_id: string;
    last_error: string;
  }) {
    let failure: string | null = null;
    let delay = 0;
    try {
      const details = await readDetails(
        this.db,
        record.report_id,
        record.chat_id,
      );
      if (details.pages.length) {
        const files = await renderDetails(details);
        await this.bot.sendDetails(
          record.chat_id,
          { replyTo: record.message_id },
          files,
        );
      }
    } catch (error) {
      const attempt = Number(record.last_error.slice(-1));
      if (
        error instanceof TelegramTransportError &&
        error.retryable &&
        attempt < 3
      ) {
        failure = 'DETAIL_PENDING_' + String(attempt + 1);
        delay = error.retryAfterSeconds ?? 30 * attempt;
      } else
        failure =
          error instanceof TelegramTransportError
            ? 'DETAIL_' + error.code
            : 'DETAIL_GENERATION_FAILED';
    }
    await this.db.query(
      `UPDATE fair_telegram_deliveries SET last_error=$2,claimed_until=NULL,
       next_attempt_at=now()+($3::int*interval '1 second'),updated_at=now()
       WHERE id=$1 AND status='SENT' AND last_error=$4`,
      [record.id, failure, delay, record.last_error],
    );
    return true;
  }

  async dispatchOne(now: Date = new Date()) {
    if (this.sending || now.getTime() - this.lastSendAt < 1200) return false;
    this.sending = true;
    try {
      const settings = await this.getSettings();
      if (!this.checkedLegacyCopies) {
        await this.db.transaction(async (tx) => {
          const [current] = await tx.query<{ copy_to_management: boolean }[]>(
            'SELECT copy_to_management FROM fair_telegram_settings WHERE id=1 FOR SHARE',
          );
          await tx.query(cancelAutomaticCopies, [
            'AUTO_COPY_STALE',
            !current?.copy_to_management,
          ]);
        });
        this.checkedLegacyCopies = true;
      }
      const { intervalMs, groupIntervalMs } = this.delivery(settings);
      if (now.getTime() - this.lastSendAt < intervalMs) return false;
      const record = await this.db.transaction(async (tx) => {
        const rows = await tx.query<
          {
            id: string;
            chat_id: string;
            body: string;
            kind: string;
            requested_by: string;
            role: string;
            attempts: number;
            status: string;
            with_details: boolean;
            report_id: string;
            message_id: string;
            last_error: string;
            period: TelegramPeriod | null;
          }[]
        >(
          `SELECT id::text,chat_id::text,body,kind,requested_by,target_role AS role,attempts,status,report_id::text,message_id::text,last_error,
             (kind='REPORT' AND target_role='ADMIN' AND EXISTS (
               SELECT 1 FROM fair_telegram_reports r WHERE r.id=report_id
                 AND r.source_instance_id='primary' AND r.billing_admin_id<>0 AND r.sold_bytes>0
             )) AS with_details,
             (SELECT period FROM fair_telegram_reports WHERE id=report_id) AS period
           FROM fair_telegram_deliveries WHERE
             ((status IN ('PENDING','RETRY') AND next_attempt_at<=now())
             OR (status='SENDING' AND claimed_until<now())
             OR (status='SENT' AND target_role='ADMIN' AND kind='REPORT'
               AND last_error IN ('DETAIL_PENDING_1','DETAIL_PENDING_2','DETAIL_PENDING_3')
               AND next_attempt_at<=now() AND (claimed_until IS NULL OR claimed_until<now())))
           AND (kind='TEST' OR requested_by='MANUAL'
             OR (requested_by='AUTO' AND $1::boolean AND EXISTS (
               SELECT 1 FROM fair_telegram_reports r WHERE r.id=report_id AND r.period=ANY($2::text[]))))
           ORDER BY CASE WHEN kind='TEST' THEN 0 WHEN target_role='ADMIN' THEN 1 ELSE 2 END,id
           LIMIT 30 FOR UPDATE SKIP LOCKED`,
          [
            settings.enabled,
            reportPeriods.filter((period) =>
              this.periodEnabled(settings, period),
            ),
          ],
        );
        const timestamp = now.getTime();
        const selected = rows.find(
          (row) =>
            timestamp - (this.chatLastSent.get(row.chat_id) ?? 0) >=
              (row.chat_id.startsWith('-') ? groupIntervalMs : intervalMs) &&
            (row.role !== 'LOG' ||
              timestamp - this.lastGroupAt >= groupIntervalMs),
        );
        if (!selected) return null;
        if (selected.status === 'SENT') {
          await tx.query(
            `UPDATE fair_telegram_deliveries SET claimed_until=now()+interval '3 minutes' WHERE id=$1`,
            [selected.id],
          );
          return selected;
        }
        await tx.query(
          `UPDATE fair_telegram_deliveries
          SET status='SENDING',attempts=attempts+1,
            claimed_until=now()+interval '3 minutes',updated_at=now()
          WHERE id=$1::bigint`,
          [selected.id],
        );
        return { ...selected, attempts: selected.attempts + 1 };
      });
      if (!record) return false;
      const current =
        record.requested_by === 'AUTO' ? await this.getSettings() : null;
      if (
        current &&
        (!current.enabled ||
          !record.period ||
          !this.periodEnabled(current, record.period))
      ) {
        if (record.status === 'SENT') {
          await this.db.query(
            "UPDATE fair_telegram_deliveries SET last_error='DETAIL_AUTO_DISABLED',claimed_until=NULL WHERE id=$1 AND status='SENT'",
            [record.id],
          );
          return false;
        }
        await this.db.query(
          `UPDATE fair_telegram_deliveries SET status='FAILED',
             last_error='AUTO_DISABLED',claimed_until=NULL,updated_at=now()
           WHERE id=$1::bigint AND status='SENDING'`,
          [record.id],
        );
        return false;
      }
      // A settings change may have cancelled this row after it was claimed.
      if (record.requested_by === 'AUTO' && record.role === 'LOG') {
        const active = await this.db.query<{ id: string }[]>(
          "SELECT id FROM fair_telegram_deliveries WHERE id=$1 AND status='SENDING' AND attempts=$2",
          [record.id, record.attempts],
        );
        if (!active.length) return false;
      }
      this.lastSendAt = now.getTime();
      this.chatLastSent.set(record.chat_id, now.getTime());
      if (record.role === 'LOG') this.lastGroupAt = now.getTime();
      if (record.status === 'SENT') return await this.dispatchDetails(record);
      const combined = record.with_details && fitsStatementCaption(record.body);
      let outcome: 'SENT' | 'RETRY' | 'FAILED' = 'SENT';
      let errorCode: string | null = null;
      let messageId: string | null = null;
      let delay = 0;
      try {
        if (combined) {
          const details = await readDetails(
            this.db,
            record.report_id,
            record.chat_id,
          );
          const files = await renderDetails(details);
          messageId = await this.bot.sendDetails(
            record.chat_id,
            { caption: record.body },
            files,
          );
        } else
          messageId =
            record.kind === 'MESSAGE'
              ? await this.bot.send(record.chat_id, record.body, 'plain')
              : await this.bot.send(record.chat_id, record.body);
      } catch (error) {
        const issue =
          error instanceof TelegramTransportError
            ? error
            : new TelegramTransportError(
                combined
                  ? 'DETAIL_GENERATION_FAILED'
                  : 'TELEGRAM_DELIVERY_UNKNOWN',
                true,
              );
        errorCode = issue.code;
        outcome = issue.retryable && record.attempts < 5 ? 'RETRY' : 'FAILED';
        delay =
          issue.retryAfterSeconds ?? Math.min(3600, 2 ** record.attempts * 10);
      }
      await this.db.transaction(async (tx) => {
        await tx.query(
          `UPDATE fair_telegram_deliveries
           SET status=$2::varchar,claimed_until=NULL,message_id=$3::bigint,
             sent_at=CASE WHEN $2::varchar='SENT' THEN now() ELSE sent_at END,
             last_error=CASE WHEN $2::varchar='SENT' AND $6::boolean
               THEN 'DETAIL_PENDING_1' ELSE $4 END,next_attempt_at=now()+($5::int*interval '1 second'),
             updated_at=now() WHERE id=$1::bigint AND status='SENDING'`,
          [
            record.id,
            outcome,
            messageId,
            errorCode,
            delay,
            record.with_details && !combined,
          ],
        );
        await tx.query(
          `INSERT INTO fair_telegram_attempts
           (delivery_id,attempt,outcome,error_code,message_id)
           VALUES($1::bigint,$2,$3,$4,$5::bigint) ON CONFLICT DO NOTHING`,
          [record.id, record.attempts, outcome, errorCode, messageId],
        );
      });
      return true;
    } finally {
      this.sending = false;
    }
  }
}
