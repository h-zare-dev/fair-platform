import type { DataSource } from 'typeorm';
import { localJalaliDate } from '@fair-platform/calendar';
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
  TelegramBotClient,
  TelegramTransportError,
} from './telegram-client.js';
import { TelegramAdminSource } from './telegram-admin-sync.js';

const MAX_CAMPAIGN_ADMINS = 500;
type TargetScope = 'admin' | 'log' | 'both';
type Recipient = {
  billing_admin_id: string;
  username: string;
  synced_chat_id: string | null;
  manual_chat_id: string | null;
  disabled: boolean;
};
type SettingsRow = {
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

  private async getSettings(): Promise<SettingsRow> {
    const rows = await this.db.query<SettingsRow[]>(
      'SELECT enabled,enabled_since_day,copy_to_management,changed_at FROM fair_telegram_settings WHERE id=1',
    );
    if (!rows[0]) throw new Error('TELEGRAM_SETTINGS_MISSING');
    return rows[0];
  }

  async status() {
    const [settings, sync, count, test] = await Promise.all([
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
    ]);
    return {
      enabled: settings.enabled,
      copyToManagement: settings.copy_to_management,
      botConfigured: this.bot.configured,
      connection: this.lastConnection,
      sourceConfigured: this.source !== null,
      managementConfigured: this.logChatId !== null,
      recipients: Number(count[0]?.count ?? '0'),
      lastSync: sync[0]?.last_success_at ?? null,
      lastSyncError: sync[0]?.last_error ?? null,
      lastTestDelivery: Object.fromEntries(
        test.map((r) => [r.status, Number(r.count)]),
      ),
      sendTime: `${String(Math.floor(this.sendMinute / 60)).padStart(2, '0')}:${String(this.sendMinute % 60).padStart(2, '0')}`,
      syncTime: `${String(Math.floor(this.syncMinute / 60)).padStart(2, '0')}:${String(this.syncMinute % 60).padStart(2, '0')}`,
    };
  }

  async setSettings(enabled: boolean, copyToManagement: boolean) {
    if (enabled && !this.bot.configured)
      throw new TelegramReportBlocked('BOT_NOT_CONFIGURED');
    const day = this.day();
    await this.db.query(
      `UPDATE fair_telegram_settings SET enabled=$1,copy_to_management=$2,
       enabled_since_day=CASE WHEN $1::boolean AND NOT enabled THEN $3 ELSE enabled_since_day END,
       changed_at=now() WHERE id=1`,
      [enabled, copyToManagement, day],
    );
    await this.audit('SETTINGS', { enabled, copyToManagement });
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
    const list = await this.db.query<
      (Recipient & { synced_at: Date | null })[]
    >(
      `SELECT billing_admin_id::text,username,synced_chat_id::text,manual_chat_id::text,
        disabled,synced_at FROM fair_telegram_recipients
       WHERE source_instance_id='primary' ORDER BY username,billing_admin_id LIMIT 501`,
    );
    return list.map((row) => ({
      adminId: row.billing_admin_id,
      username: row.username,
      syncedChatId: row.synced_chat_id,
      manualChatId: row.manual_chat_id,
      effectiveChatId:
        row.manual_chat_id || row.synced_chat_id || this.logChatId,
      disabled: row.disabled,
      syncedAt: row.synced_at,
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
      } catch {
        await this.db.query(
          "UPDATE fair_telegram_sync_state SET last_error='SYNC_UNAVAILABLE' WHERE id=1",
        );
        throw new TelegramReportBlocked('ADMIN_SYNC_UNAVAILABLE');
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
         WHERE action='TEST_ALL' AND created_at>now()-interval '15 minutes'
         LIMIT 1 FOR UPDATE`,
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

  private async createStatement(
    adminId: string,
    period: TelegramPeriod,
    date: string,
  ): Promise<StatementRow> {
    const bounds = completePeriodBounds(date, period, this.weekStart);
    if (bounds.end >= this.day())
      throw new TelegramReportBlocked('PERIOD_NOT_CLOSED');
    const existing = await this.db.query<StatementRow[]>(
      `SELECT id::text,body,content_hash FROM fair_telegram_reports
       WHERE source_instance_id='primary' AND billing_admin_id=$1::bigint
         AND period=$2 AND start_day=$3 AND end_day=$4`,
      [adminId, period, bounds.start, bounds.end],
    );
    if (existing[0]) return existing[0];

    return this.db.transaction('REPEATABLE READ', async (tx) => {
      const already = await tx.query<StatementRow[]>(
        `SELECT id::text,body,content_hash FROM fair_telegram_reports
         WHERE source_instance_id='primary' AND billing_admin_id=$1::bigint
           AND period=$2 AND start_day=$3 AND end_day=$4`,
        [adminId, period, bounds.start, bounds.end],
      );
      if (already[0]) return already[0];
      const requiredDays = jalaliSpanDays(bounds.start, bounds.end);
      const [aggregate] = await tx.query<
        {
          count: string;
          pending: string;
          amount: string;
          bytes: string;
        }[]
      >(
        `SELECT count(*)::text AS count,coalesce(sum(pending),0)::text AS pending,
          coalesce(sum(amount_toman),0)::text AS amount,
          coalesce(sum(sold_bytes),0)::text AS bytes
         FROM fair_shadow_day_reports WHERE source='primary'
           AND admin=$1 AND day BETWEEN $2 AND $3`,
        [adminId, bounds.start, bounds.end],
      );
      if (!aggregate || Number(aggregate.count) !== requiredDays)
        throw new TelegramReportBlocked('PERIOD_MISSING_DAILY_CLOSURES');
      if (aggregate.pending !== '0')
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
    if (!settings.enabled) throw new TelegramReportBlocked('TELEGRAM_DISABLED');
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
        : await this.createStatement(adminId, period, date);
    if (!report) throw new TelegramReportBlocked('REPORT_NOT_READY');
    const [recipient] = await this.db.query<Recipient[]>(
      `SELECT billing_admin_id::text,username,synced_chat_id::text,manual_chat_id::text,disabled
       FROM fair_telegram_recipients WHERE source_instance_id='primary' AND billing_admin_id=$1::bigint`,
      [adminId],
    );
    if (recipient?.disabled) throw new TelegramReportBlocked('ADMIN_DISABLED');
    const targets = (
      adminId === '0'
        ? this.logChatId
          ? [{ role: 'LOG' as const, chatId: this.logChatId }]
          : []
        : telegramTargets(
            recipient?.synced_chat_id ?? null,
            recipient?.manual_chat_id ?? null,
            this.logChatId,
            settings.copy_to_management,
          )
    ).filter(
      (target) =>
        scope === 'both' ||
        (scope === 'admin'
          ? target.role === 'ADMIN' ||
            (!recipient?.synced_chat_id && !recipient?.manual_chat_id)
          : target.role === 'LOG'),
    );
    if (!targets.length)
      throw new TelegramReportBlocked('NO_DELIVERY_DESTINATION');
    const queued: { role: string; chatId: string; status: string }[] = [];
    await this.db.transaction(async (tx) => {
      for (const target of targets) {
        const [last] = await tx.query<{ status: string }[]>(
          `SELECT status FROM fair_telegram_deliveries
           WHERE report_id=$1::bigint AND target_role=$2
           ORDER BY id DESC LIMIT 1`,
          [report.id, target.role],
        );
        if (
          last &&
          (['PENDING', 'SENDING', 'RETRY'].includes(last.status) ||
            (!explicitResend && ['SENT', 'FAILED'].includes(last.status)))
        ) {
          queued.push({
            role: target.role,
            chatId: target.chatId,
            status: last.status,
          });
          continue;
        }
        await tx.query(
          `INSERT INTO fair_telegram_deliveries
            (report_id,kind,target_role,chat_id,body,requested_by)
           VALUES($1::bigint,'REPORT',$2,$3::bigint,$4,$5)
           ON CONFLICT DO NOTHING`,
          [report.id, target.role, target.chatId, report.body, requestedBy],
        );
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

  async queueAll(period: TelegramPeriod, date: string) {
    if ((await this.getSettings()).enabled !== true)
      throw new TelegramReportBlocked('TELEGRAM_DISABLED');
    const bounds = completePeriodBounds(date, period, this.weekStart);
    if (bounds.end >= this.day())
      throw new TelegramReportBlocked('PERIOD_NOT_CLOSED');
    const admins = await this.db.query<{ admin: string }[]>(
      `SELECT DISTINCT admin FROM fair_shadow_day_reports
       WHERE source='primary' AND day BETWEEN $1 AND $2
       ORDER BY admin LIMIT 501`,
      [bounds.start, bounds.end],
    );
    if (admins.length > MAX_CAMPAIGN_ADMINS)
      throw new TelegramReportBlocked('TOO_MANY_ADMINS');
    let queued = 0;
    let held = 0;
    for (const { admin } of admins) {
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

  async deliveryHistory(period: TelegramPeriod, date: string) {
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
       ORDER BY r.billing_admin_id,d.id DESC LIMIT 1000`,
      [period, bounds.start, bounds.end],
    );
  }

  private async scheduleAutomatic(now: Date) {
    if (this.scheduling) return;
    if (localMinute(now, this.zone) < this.sendMinute) return;
    this.scheduling = true;
    try {
      const settings = await this.getSettings();
      if (!settings.enabled || !settings.enabled_since_day) return;
      const today = this.day(now);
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
        { admin: string; day: string; pending: number }[]
      >(
        `SELECT admin,day,pending FROM fair_shadow_day_reports WHERE source='primary'
         AND day>=$1 AND day<$2 ORDER BY day DESC,admin LIMIT 1000`,
        [settings.enabled_since_day, today],
      );
      for (const row of rows) {
        if (row.pending > 0) {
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
        if (held?.held) continue; // Owner sends the resolved held day explicitly.
        try {
          await this.queueOne(row.admin, 'day', row.day, 'both', false, 'AUTO');
        } catch (error) {
          if (!(error instanceof TelegramReportBlocked)) throw error;
        }
      }
      // Aggregate only complete, held-free periods; no partial management totals.
      const yesterday = previousJalaliDay(today);
      for (const period of ['week', 'month'] as const) {
        const bounds = completePeriodBounds(yesterday, period, this.weekStart);
        if (
          bounds.end !== yesterday ||
          bounds.start < settings.enabled_since_day
        )
          continue;
        const admins = [
          ...new Set(
            rows
              .filter((r) => r.day >= bounds.start && r.day <= bounds.end)
              .map((r) => r.admin),
          ),
        ];
        for (const admin of admins) {
          const [held] = await this.db.query<{ held: boolean }[]>(
            `SELECT EXISTS(SELECT 1 FROM fair_telegram_held_days
             WHERE source_instance_id='primary' AND billing_admin_id=$1::bigint
               AND local_day BETWEEN $2 AND $3) AS held`,
            [admin, bounds.start, bounds.end],
          );
          if (held?.held) continue;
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
        await this.queueAggregate(period, yesterday);
      }
      await this.queueAggregate('day', yesterday);
    } finally {
      this.scheduling = false;
    }
  }

  private async queueAggregate(period: TelegramPeriod, date: string) {
    if (!this.logChatId) return;
    const bounds = completePeriodBounds(date, period, this.weekStart);
    const expectedDays = jalaliSpanDays(bounds.start, bounds.end);
    const source = await this.db.query<
      { admin: string; count: string; pending: string }[]
    >(
      `SELECT admin,count(*)::text AS count,sum(pending)::text AS pending
       FROM fair_shadow_day_reports WHERE source='primary' AND day BETWEEN $1 AND $2
       GROUP BY admin`,
      [bounds.start, bounds.end],
    );
    if (
      !source.length ||
      source.some((r) => Number(r.count) !== expectedDays || r.pending !== '0')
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
      [report.id, this.logChatId, report.body],
    );
  }

  async schedulerTick(now: Date = new Date()) {
    if (this.source && localMinute(now, this.zone) >= this.syncMinute) {
      try {
        await this.syncAdmins(false);
      } catch {
        /* The settings page shows the sanitized sync error. */
      }
    }
    await this.scheduleAutomatic(now);
  }

  /** One per process tick, durably claimed; no network call under an open SQL lock. */
  async dispatchOne(now: Date = new Date()) {
    if (this.sending || now.getTime() - this.lastSendAt < this.intervalMs)
      return false;
    this.sending = true;
    try {
      const settings = await this.getSettings();
      const record = await this.db.transaction(async (tx) => {
        const rows = await tx.query<
          {
            id: string;
            chat_id: string;
            body: string;
            kind: string;
            role: string;
            attempts: number;
          }[]
        >(
          `SELECT id::text,chat_id::text,body,kind,target_role AS role,attempts
           FROM fair_telegram_deliveries WHERE
             ((status IN ('PENDING','RETRY') AND next_attempt_at<=now())
             OR (status='SENDING' AND claimed_until<now()))
             AND (kind='TEST' OR $1::boolean)
           ORDER BY CASE WHEN kind='TEST' THEN 0 WHEN target_role='ADMIN' THEN 1 ELSE 2 END,id
           LIMIT 30 FOR UPDATE SKIP LOCKED`,
          [settings.enabled],
        );
        const timestamp = now.getTime();
        const selected = rows.find(
          (row) =>
            timestamp - (this.chatLastSent.get(row.chat_id) ?? 0) >=
              (row.chat_id.startsWith('-')
                ? this.groupIntervalMs
                : this.intervalMs) &&
            (row.role !== 'LOG' ||
              timestamp - this.lastGroupAt >= this.groupIntervalMs),
        );
        if (!selected) return null;
        await tx.query(
          `UPDATE fair_telegram_deliveries
          SET status='SENDING',attempts=attempts+1,
            claimed_until=now()+interval '60 seconds',updated_at=now()
          WHERE id=$1::bigint`,
          [selected.id],
        );
        return { ...selected, attempts: selected.attempts + 1 };
      });
      if (!record) return false;
      this.lastSendAt = now.getTime();
      this.chatLastSent.set(record.chat_id, now.getTime());
      if (record.role === 'LOG') this.lastGroupAt = now.getTime();
      let outcome: 'SENT' | 'RETRY' | 'FAILED' = 'SENT';
      let errorCode: string | null = null;
      let messageId: string | null = null;
      let delay = 0;
      try {
        messageId = await this.bot.send(record.chat_id, record.body);
      } catch (error) {
        const issue =
          error instanceof TelegramTransportError
            ? error
            : new TelegramTransportError('TELEGRAM_DELIVERY_UNKNOWN', true);
        errorCode = issue.code;
        outcome = issue.retryable && record.attempts < 5 ? 'RETRY' : 'FAILED';
        delay =
          issue.retryAfterSeconds ?? Math.min(3600, 2 ** record.attempts * 10);
      }
      await this.db.transaction(async (tx) => {
        await tx.query(
          `UPDATE fair_telegram_deliveries
           SET status=$2,claimed_until=NULL,message_id=$3::bigint,
             sent_at=CASE WHEN $2='SENT' THEN now() ELSE sent_at END,
             last_error=$4,next_attempt_at=now()+($5::int*interval '1 second'),
             updated_at=now() WHERE id=$1::bigint AND status='SENDING'`,
          [record.id, outcome, messageId, errorCode, delay],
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
