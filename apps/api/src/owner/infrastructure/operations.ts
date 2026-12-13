import { randomUUID } from 'node:crypto';
import type {
  DataSource,
  EntityManager,
  ObjectLiteral,
  SelectQueryBuilder,
} from 'typeorm';
import {
  BatchEntity,
  EventEntity,
  IssueEntity,
} from '@fair-platform/pasarguard/infrastructure';
import {
  nextCursor,
  type OperationFilter,
  type Resolution,
  type OperationsReader,
} from '../application/operations.js';
const timestamp = (column: string) =>
  `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
const issueMessages: Record<string, string> = {
  INVALID_EVENT: 'Invalid event structure',
  INVALID_SOURCE_TIMESTAMP: 'Invalid source timestamp',
  UNKNOWN_ACTION: 'Unsupported event action',
  MISSING_REQUIRED_FIELD: 'Required event field is missing',
  DUPLICATE_EVENT: 'Logical event already exists',
  NORMALIZATION_FAILED: 'Batch normalization failed',
};
// Projection only. Neither receipt validation nor a missing amount proves a sale.
const outcome = `CASE
WHEN v.event_id IS NOT NULL THEN 'MANUAL'
WHEN l.event_id IS NOT NULL THEN 'PENDING'
WHEN si.amount_toman IS NOT NULL THEN 'POSTED'
WHEN si.reason_code IN ('RENEWAL_EVIDENCE','UNCHANGED_OR_DECREASED') OR e.event_status='IGNORED_NON_FINANCIAL' THEN 'NONFINANCIAL'
WHEN si.reason_code IS NOT NULL THEN 'PENDING'
WHEN e.event_status='READY_FOR_ACCOUNTING' AND e.action IN ('user_created','user_updated','data_usage_reset','data_reset_by_next')
AND e.source_enqueued_at >= (SELECT max(window_end) FROM fair_shadow_days WHERE source_instance_id=e.source_instance_id) THEN 'WAITING'
ELSE 'UNKNOWN' END`;
function names<T extends ObjectLiteral>(
  q: SelectQueryBuilder<T>,
  f: OperationFilter,
) {
  for (const [column, value] of Object.entries({
    username: f.account,
    billing_admin_username: f.owner,
    actor_admin_username: f.actor,
  })) {
    if (value)
      q.andWhere(`strpos(lower(e.${column}),lower(:${column}))>0`, {
        [column]: value,
      });
  }
}
export class PostgresOwnerOperations implements OperationsReader {
  constructor(private readonly db: DataSource) {}
  private scope<T extends ObjectLiteral>(
    q: SelectQueryBuilder<T>,
    f: OperationFilter,
    column: string,
    sourceColumn: string,
  ) {
    q.where(
      `${column} >= CAST(:start AS timestamptz) AND ${column} < CAST(:end AS timestamptz)`,
      { start: f.start, end: f.end },
    );
    if (f.source) q.andWhere(`${sourceColumn}=:source`, { source: f.source });
    return q;
  }
  private batchEvents(m: EntityManager, f: OperationFilter, detail = false) {
    // Count and page events by the historical receipt window of their inbox
    // batch. `e.created_at` is the *new server's* normalization time, which
    // would incorrectly put an entire 30-day replay into today's totals.
    const events = this.scope(
      m
        .getRepository(EventEntity)
        .createQueryBuilder('e')
        .innerJoin('pasarguard_webhook_batches', 'b', 'b.id=e.batch_id'),
      f,
      'b.received_at',
      'b.source_instance_id',
    );
    if (f.actions)
      events.andWhere('e.action = ANY(CAST(:actions AS text[]))', {
        actions: f.actions,
      });
    names(events, f);
    if (f.userStatus)
      events.andWhere('e.user_status=:status', { status: f.userStatus });
    if (f.receipt)
      events.andWhere('e.event_status=:receipt', { receipt: f.receipt });
    if (detail || f.outcome)
      events
        .leftJoin('fair_shadow_items', 'si', 'si.event_id=e.id')
        .leftJoin('fair_shadow_late_events', 'l', 'l.event_id=e.id')
        .leftJoin('fair_shadow_review_events', 'v', 'v.event_id=e.id');
    if (f.outcome)
      events.andWhere('(' + outcome + ')=:outcome', { outcome: f.outcome });
    return events;
  }
  async summary(f: OperationFilter) {
    return this.db.transaction('REPEATABLE READ', async (m) => {
      const batch = () =>
        this.scope(
          m.getRepository(BatchEntity).createQueryBuilder('b'),
          f,
          'b.received_at',
          'b.source_instance_id',
        );
      const count = async (q: SelectQueryBuilder<ObjectLiteral>) =>
        (
          await q
            .select('COUNT(*)::text', 'count')
            .getRawOne<{ count: string }>()
        )?.count ?? '0';
      const totals = await batch()
        .select('count(*)::text', 'receivedBatches')
        .addSelect(
          "count(*) FILTER(WHERE b.processing_status='FAILED_RETRYABLE')::text",
          'failedRetryable',
        )
        .addSelect(
          "count(*) FILTER(WHERE b.processing_status='FAILED_PERMANENT')::text",
          'failedPermanent',
        )
        .addSelect(
          "count(*) FILTER(WHERE b.processing_status IN ('RECEIVED','NORMALIZING'))::text",
          'pendingBatches',
        )
        .addSelect(
          "count(*) FILTER(WHERE b.processing_status='NORMALIZED')::text",
          'processedBatches',
        )
        .getRawOne<{
          receivedBatches: string;
          failedRetryable: string;
          failedPermanent: string;
          pendingBatches: string;
          processedBatches: string;
        }>();
      if (!totals) throw new Error('BATCH_TOTALS_UNAVAILABLE');
      const {
        receivedBatches,
        failedRetryable,
        failedPermanent,
        pendingBatches,
        processedBatches,
      } = totals;
      const normalizedEvents = await count(this.batchEvents(m, f));
      const recent = m
        .getRepository(EventEntity)
        .createQueryBuilder('e')
        .where("e.created_at >= now() - interval '24 hours'")
        .andWhere('e.created_at < now()');
      if (f.source)
        recent.andWhere('e.source_instance_id=:source', { source: f.source });
      if (f.actions)
        recent.andWhere('e.action = ANY(CAST(:actions AS text[]))', {
          actions: f.actions,
        });
      // Independent throughput metric: processing *now*, not event history.
      const processedLast24h = await count(recent);
      const openIngestionIssues = await count(
        this.issueQuery(m, f).andWhere('i.resolved_at IS NULL'),
      );
      return {
        pendingBatches,
        processedBatches,
        processedLast24h,
        start: f.start,
        end: f.end,
        source: f.source,
        receivedBatches,
        normalizedEvents,
        openIngestionIssues,
        failedBatches: (
          BigInt(failedRetryable) + BigInt(failedPermanent)
        ).toString(),
        failedRetryable,
        failedPermanent,
        mode: 'STAGING / AUTHENTICATED SHADOW TEST / NO LIVE BILLING',
      };
    });
  }
  private issueQuery(m: EntityManager, f: OperationFilter) {
    return this.scope(
      m
        .getRepository(IssueEntity)
        .createQueryBuilder('i')
        .innerJoin('pasarguard_webhook_batches', 'b', 'b.id=i.batch_id'),
      f,
      'b.received_at',
      'b.source_instance_id',
    );
  }
  async events(f: OperationFilter) {
    const q = this.batchEvents(this.db.manager, f, true);
    if (f.offset) q.offset(f.offset);
    if (f.cursor)
      q.andWhere(
        '(b.received_at,e.id)<(CAST(:time AS timestamptz),CAST(:id AS bigint))',
        { time: f.cursor.time, id: f.cursor.id },
      );
    const rows = await q
      .select('e.id::text', 'id')
      .addSelect(outcome, 'outcome')
      .addSelect('e.action', 'action')
      .addSelect('e.external_user_id::text', 'externalUserId')
      .addSelect('e.username', 'accountName')
      .addSelect('e.billing_admin_username', 'ownerName')
      .addSelect('e.actor_admin_username', 'actorName')
      .addSelect('e.actor_admin_id::text', 'actorId')
      .addSelect('e.user_status', 'userStatus')
      .addSelect('e.data_limit_bytes::text', 'dataLimitBytes')
      .addSelect(timestamp('b.received_at'), 'receivedAt')
      .addSelect(timestamp('e.source_enqueued_at'), 'sourceTimestamp')
      .addSelect(timestamp('e.first_seen_at'), 'firstSeenAt')
      .addSelect('e.event_status', 'eventStatus')
      .addSelect('e.billing_admin_id::text', 'billingAdminId')
      .addSelect(
        "CASE WHEN e.actor_admin_id IS NOT NULL THEN 'KNOWN' WHEN e.actor_admin_username IS NOT NULL THEN 'UNIDENTIFIED' ELSE 'ABSENT' END",
        'actorStatus',
      )
      .addSelect('e.occurrence_count', 'occurrenceCount')
      .orderBy('b.received_at', 'DESC')
      .addOrderBy('e.id', 'DESC')
      .limit(f.limit + 1)
      .getRawMany<{
        id: string;
        action: string;
        externalUserId: string;
        accountName: string;
        ownerName: string;
        actorName: string | null;
        actorId: string | null;
        userStatus: string;
        dataLimitBytes: string;
        receivedAt: string;
        sourceTimestamp: string;
        firstSeenAt: string;
        eventStatus: string;
        billingAdminId: string;
        actorStatus: string;
        occurrenceCount: number;
      }>();
    const page = rows.slice(0, f.limit);
    const last = page.at(-1);
    return {
      start: f.start,
      end: f.end,
      rows: page,
      nextCursor:
        rows.length > f.limit && last
          ? nextCursor(f, 'events', last.receivedAt, last.id)
          : null,
    };
  }
  async issues(f: OperationFilter) {
    const q = this.issueQuery(this.db.manager, f);
    if (f.cursor)
      q.andWhere(
        '(b.received_at,i.id)<(CAST(:time AS timestamptz),CAST(:id AS bigint))',
        { time: f.cursor.time, id: f.cursor.id },
      );
    q.leftJoin('pasarguard_issue_resolutions', 'r', 'r.issue_id=i.id').leftJoin(
      'pasarguard_events',
      'e',
      'e.batch_id=i.batch_id AND e.batch_index=i.batch_index AND e.source_instance_id=b.source_instance_id',
    );
    names(q, f);
    if (f.issueState)
      q.andWhere(
        f.issueState === 'open'
          ? 'i.resolved_at IS NULL'
          : 'i.resolved_at IS NOT NULL',
      );
    if (f.code) q.andWhere('i.issue_code=:code', { code: f.code });
    if (f.issueAction)
      q.andWhere('e.action=:action', { action: f.issueAction });
    const rows = await q
      .select('i.id::text', 'id')
      .addSelect('i.issue_code', 'code')
      .addSelect('e.username', 'accountName')
      .addSelect('e.billing_admin_username', 'ownerName')
      .addSelect('e.actor_admin_username', 'actorName')
      .addSelect('e.action', 'action')
      .addSelect(
        "i.issue_message='Non-null next plan requires a verified source mapping'",
        'nextPlan',
      )
      .addSelect(
        "b.source_instance_id='primary' AND b.processing_status='NORMALIZED' AND i.resolved_at IS NULL",
        'canResolve',
      )
      .addSelect('r.decision', 'decision')
      .addSelect('r.note', 'note')
      .addSelect('r.actor', 'reviewer')
      .addSelect(timestamp('i.resolved_at'), 'resolvedAt')
      .addSelect('i.batch_index', 'batchIndex')
      .addSelect(timestamp('b.received_at'), 'receivedAt')
      .addSelect(timestamp('i.created_at'), 'createdAt')
      .addSelect('i.resolved_at IS NOT NULL', 'resolved')
      .orderBy('b.received_at', 'DESC')
      .addOrderBy('i.id', 'DESC')
      .limit(f.limit + 1)
      .getRawMany<{
        id: string;
        code: string;
        batchIndex: number | null;
        receivedAt: string;
        createdAt: string;
        resolved: boolean;
      }>();
    const page = rows.slice(0, f.limit).map((r) => ({
      ...r,
      code: Object.hasOwn(issueMessages, r.code) ? r.code : 'INGESTION_ISSUE',
      message: Object.hasOwn(issueMessages, r.code)
        ? issueMessages[r.code]!
        : 'Event requires review',
    }));
    const last = page.at(-1);
    return {
      start: f.start,
      end: f.end,
      rows: page,
      nextCursor:
        rows.length > f.limit && last
          ? nextCursor(f, 'issues', last.receivedAt, last.id)
          : null,
    };
  }
  async resolveIssue(input: Resolution) {
    const rows = await this.db.query<{ id: string }[]>(
      `WITH closed AS (
UPDATE pasarguard_ingestion_issues i SET resolved_at=now()
FROM pasarguard_webhook_batches b
WHERE i.id=$1 AND i.resolved_at IS NULL AND i.batch_id=b.id
AND b.source_instance_id='primary' AND b.processing_status='NORMALIZED'
RETURNING i.id)
INSERT INTO pasarguard_issue_resolutions (id,issue_id,decision,note)
SELECT $2,id,$3,$4 FROM closed RETURNING id`,
      [input.id, randomUUID(), input.decision, input.note],
    );
    return rows.length === 1;
  }
  async ready(): Promise<void> {
    await Promise.all([
      this.db
        .getRepository(EventEntity)
        .createQueryBuilder('e')
        .select('e.id')
        .limit(1)
        .getRawMany(),
      this.db
        .getRepository(BatchEntity)
        .createQueryBuilder('b')
        .select('b.id')
        .limit(1)
        .getRawMany(),
      this.db
        .getRepository(IssueEntity)
        .createQueryBuilder('i')
        .select('i.id')
        .limit(1)
        .getRawMany(),
      this.db.query('SELECT token_hash FROM fair_owner_sessions LIMIT 1'),
      this.db.query('SELECT id FROM fair_owner_login_budget LIMIT 1'),
      this.db.query('SELECT password_hash FROM fair_owner WHERE FALSE'),
      this.db.query('SELECT id FROM fair_pricing_rule_versions LIMIT 1'),
    ]);
  }
}
