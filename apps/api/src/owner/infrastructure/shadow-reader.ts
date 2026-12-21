import type { ReviewSnapshots } from './review-snapshots.js';
import { readDashboard, readBadges, readPeriodDashboard } from './dashboard.js';
import type { DashboardRange } from '../application/dashboard-range.js';
import { localJalaliDate } from '@fair-platform/calendar';
import {
  shadowPeriodBounds,
  jalaliToReportDate,
  type ReportPeriod,
  type ReportWeekStart,
} from '../application/shadow-report-periods.js';
import type { DataSource, EntityManager } from 'typeorm';
import {
  evaluateReplayStaticCatalog,
  type PreviewAssignment,
  type PreviewActionAggregate,
  type PreviewCreateAggregate,
  type PreviewIngestion,
  type PreviewMembership,
  type PreviewPackage,
} from './replay-preview.js';
import {
  evaluateReplayUpdateResetPreview,
  type PreviewOperationAggregate,
} from './replay-update-reset-preview.js';

export interface EventDecision {
  id: string;
  eventId: string;
  packageId: string | null;
  rateAssignmentId: string | null;
  amountToman: string;
  bytes: string;
}
class ReviewConflict extends Error {}
export interface ShadowFilter {
  grouped?: boolean;
  search?: string | undefined;
  from?: string | undefined;
  to?: string | undefined;
  blocked?: boolean;
  action?: string | undefined;
  source: string | null;
  admin: string | null;
  reason: string | null;
  date: string | null;
  limit: number;
  offset: number;
}

// Use the group's frozen membership and tariff cutoff for the reviewed day.
const reviewRate = `LEFT JOIN LATERAL (
  SELECT min(id) AS id,min(rate_toman_per_gib) AS rate FROM (
    SELECT a.id,a.rate_toman_per_gib,dense_rank() OVER (
      ORDER BY CASE WHEN a.target_kind='ADMIN' THEN 0 ELSE 1 END) AS priority
    FROM fair_tariff_assignments a WHERE a.source_instance_id=d.source_instance_id
      AND a.rate_toman_per_gib IS NOT NULL AND a.created_at < d.window_end
      AND a.effective_from < d.window_end AND (a.effective_until IS NULL OR a.effective_until >= d.window_end)
      AND ((a.target_kind='ADMIN' AND a.billing_admin_id=d.billing_admin_id)
        OR (a.target_kind='GROUP' AND a.group_id=d.group_id_at_close))
  ) rates WHERE priority=1 HAVING count(*)=1
) tariff ON true`;

/** Owner-only projections; display event identities without exposing raw JSON or authentication data. */
export class PostgresShadowReader {
  constructor(
    private readonly db: DataSource,
    private readonly timeZone: string = 'Asia/Tehran',
    private readonly correlationWindowSeconds: number = 600,
    private readonly weekStart: ReportWeekStart = 'SATURDAY',
    private readonly snapshots?: ReviewSnapshots,
  ) {
    if (
      !Number.isInteger(correlationWindowSeconds) ||
      correlationWindowSeconds < 1 ||
      correlationWindowSeconds > 600
    )
      throw new RangeError('INVALID_CORRELATION_WINDOW');
  }

  periodDashboard(period: ReportPeriod, offset: number) {
    return readPeriodDashboard(
      this.db,
      this.timeZone,
      period,
      offset,
      this.weekStart,
    );
  }
  dashboard(range: DashboardRange) {
    return readDashboard(this.db, this.timeZone, range);
  }
  badges() {
    return readBadges(this.db);
  }
  /** Explicit Owner-only, read-only historical pricing experiment. */
  async replayPreview() {
    // Replayed webhook events use a segregated source. Pricing and group
    // membership are configured on the actual PasarGuard source, `primary`.
    const source = 'replay-30d';
    const catalogSource = 'primary';
    const [
      packages,
      memberships,
      assignments,
      ingestionRows,
      actions,
      creates,
    ] = await Promise.all([
      this.db.query<PreviewPackage[]>(
        `SELECT id::text,package_bytes::text AS "packageBytes",
             duration_days AS "durationDays",amount_toman::text AS "amountToman"
           FROM fair_atomic_packages WHERE source_instance_id=$1 ORDER BY id LIMIT 501`,
        [catalogSource],
      ),
      this.db.query<PreviewMembership[]>(
        `SELECT billing_admin_id::text AS "billingAdminId",group_id::text AS "groupId"
           FROM fair_admin_group_memberships WHERE source_instance_id=$1
           ORDER BY billing_admin_id LIMIT 2001`,
        [catalogSource],
      ),
      this.db.query<PreviewAssignment[]>(
        `SELECT id::text,target_kind AS "targetKind",group_id::text AS "groupId",
             billing_admin_id::text AS "billingAdminId",package_id::text AS "packageId",
             rate_toman_per_gib::text AS "rateTomanPerGiB"
           FROM fair_tariff_assignments WHERE source_instance_id=$1 ORDER BY id LIMIT 501`,
        [catalogSource],
      ),
      this.db.query<PreviewIngestion[]>(
        `SELECT COUNT(*)::text AS "batchCount",
             COALESCE(SUM(event_count),0)::text AS "childCount",
             COUNT(*) FILTER (WHERE processing_status <> 'NORMALIZED')::text AS "unfinishedBatches"
           FROM pasarguard_webhook_batches WHERE source_instance_id=$1`,
        [source],
      ),
      this.db.query<PreviewActionAggregate[]>(
        `SELECT action,COUNT(*)::integer AS "eventCount"
           FROM pasarguard_events WHERE source_instance_id=$1
           GROUP BY action ORDER BY action LIMIT 101`,
        [source],
      ),
      this.db.query<PreviewCreateAggregate[]>(
        `WITH corrected AS (
             SELECT username,(source_enqueued_at AT TIME ZONE $2::text)::date AS local_day
             FROM pasarguard_events
             WHERE source_instance_id=$1 AND action IN ('user_created','user_deleted')
             GROUP BY username,local_day HAVING COUNT(*)>1
           ), create_shapes AS (
             SELECT e.billing_admin_id,e.data_limit_bytes,
               e.on_hold_expire_duration_seconds,e.event_status,
               (corrected.username IS NOT NULL) AS is_correction,
               (e.user_status='active'
                 AND e.data_limit_bytes=536870912
                 AND e.on_hold_expire_duration_seconds IS NULL
                 AND e.source_user_created_at IS NOT NULL
                 AND e.source_user_expire_at IS NOT NULL
                 AND e.source_enqueued_at-e.source_user_created_at
                   BETWEEN INTERVAL '0 seconds' AND INTERVAL '1 second'
                 AND EXTRACT(EPOCH FROM
                   (e.source_user_expire_at-e.source_user_created_at))
                   BETWEEN 172799 AND 172801
               ) AS active_two_day_date_candidate
             FROM pasarguard_events e
             LEFT JOIN corrected ON corrected.username=e.username AND
               corrected.local_day=(e.source_enqueued_at AT TIME ZONE $2::text)::date
             WHERE e.source_instance_id=$1 AND e.action='user_created'
           )
           SELECT billing_admin_id::text AS "billingAdminId",
             data_limit_bytes::text AS "dataLimitBytes",
             on_hold_expire_duration_seconds::text AS "onHoldDurationSeconds",
             event_status AS "eventStatus",is_correction AS "isCorrection",
             active_two_day_date_candidate AS "activeTwoDayDateCandidate",
             COUNT(*)::integer AS "eventCount"
           FROM create_shapes
           GROUP BY billing_admin_id,data_limit_bytes,on_hold_expire_duration_seconds,
             event_status,is_correction,active_two_day_date_candidate
           LIMIT 70001`,
        [source, this.timeZone],
      ),
    ]);
    if (
      creates.length > 70000 ||
      actions.length > 100 ||
      packages.length > 500 ||
      memberships.length > 2000 ||
      assignments.length > 500
    )
      throw new Error('REPLAY_PREVIEW_BOUNDS_EXCEEDED');
    return evaluateReplayStaticCatalog(
      packages,
      memberships,
      assignments,
      creates,
      actions,
      this.timeZone,
      ingestionRows[0] ?? {
        batchCount: '0',
        childCount: '0',
        unfinishedBatches: '0',
      },
    );
  }

  /**
   * Owner-only FP-006/007 aggregate-only replay. No source identities or
   * individual historical events are returned from SQL, and no writes occur.
   */
  async replayUpdateResetPreview() {
    const source = 'replay-30d';
    const [createPreview, operationGroups] = await Promise.all([
      this.replayPreview(),
      this.db.query<PreviewOperationAggregate[]>(
        `WITH timeline AS MATERIALIZED (
           SELECT e.id,e.action,e.billing_admin_id,e.external_user_id,
             e.source_enqueued_at,
             (e.source_enqueued_at AT TIME ZONE $3::text)::date AS local_day,
             e.data_limit_bytes,
             e.on_hold_expire_duration_seconds,e.event_status,
             LAG(e.id) OVER prev AS previous_event_id,
             LAG(e.action) OVER prev AS previous_action,
             LAG(e.data_limit_bytes) OVER prev AS previous_bytes,
             LAG(e.on_hold_expire_duration_seconds) OVER prev AS previous_duration,
             LAG(e.event_status) OVER prev AS previous_event_status,
             LAG(e.source_enqueued_at) OVER prev AS previous_at
           FROM pasarguard_events e
           WHERE e.source_instance_id=$1
           WINDOW prev AS (PARTITION BY e.billing_admin_id,e.external_user_id
             ORDER BY e.source_enqueued_at,e.id)
         ), cycle_starts AS MATERIALIZED (
           -- Only consecutive source-timeline Update/Reset actions can form
           -- one chain; other actions, a local-day change, ties and gaps
           -- beyond the Owner window terminate it. HTTP delivery is irrelevant.
           SELECT *,CASE WHEN previous_action IN ('user_updated','data_usage_reset')
             AND previous_at<source_enqueued_at
             AND local_day=(previous_at AT TIME ZONE $3::text)::date
             AND source_enqueued_at-previous_at <=
               ($2::integer*INTERVAL '1 second')
             THEN 0 ELSE 1 END AS cycle_start
           FROM timeline WHERE action IN ('user_updated','data_usage_reset')
         ), cycle_indices AS MATERIALIZED (
           SELECT *,SUM(cycle_start) OVER (
             PARTITION BY billing_admin_id,external_user_id
             ORDER BY source_enqueued_at,id ROWS UNBOUNDED PRECEDING
           ) AS cycle_id FROM cycle_starts
         ), cycle_members AS MATERIALIZED (
           SELECT *,
             ROW_NUMBER() OVER cycle AS cycle_position,
             COUNT(*) OVER cycle AS cycle_size,
             BOOL_AND(cycle_start=1 OR action<>previous_action)
               OVER cycle AS alternating,
             COUNT(*) FILTER (WHERE action='data_usage_reset') OVER (
               PARTITION BY billing_admin_id,external_user_id,local_day
             ) AS same_day_resets,
             COUNT(*) FILTER (WHERE action='user_updated') OVER (
               PARTITION BY billing_admin_id,external_user_id,local_day
             ) AS same_day_updates
           FROM cycle_indices
           WINDOW cycle AS (PARTITION BY billing_admin_id,external_user_id,cycle_id
             ORDER BY source_enqueued_at,id
             ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING)
         ), cycle_pairs AS MATERIALIZED (
           -- An even, fully alternating chain has one non-overlapping
           -- complete adjacent pairing: (1,2), (3,4), etc. Odd, tied or
           -- non-alternating chains stay unresolved; never pair by proximity.
           SELECT CASE WHEN a.action='user_updated' THEN a.id ELSE b.id END AS update_id,
             CASE WHEN a.action='data_usage_reset' THEN a.id ELSE b.id END AS reset_id,
             (a.cycle_size>2) AS multi_cycle_pair
           FROM cycle_members a JOIN cycle_members b
             ON b.billing_admin_id=a.billing_admin_id
             AND b.external_user_id=a.external_user_id
             AND b.cycle_id=a.cycle_id
             AND b.cycle_position=a.cycle_position+1
           WHERE a.cycle_position%2=1 AND a.cycle_size%2=0
             AND a.alternating AND b.alternating
         ), updates AS MATERIALIZED (
           SELECT * FROM timeline WHERE action='user_updated'
         ), resets AS MATERIALIZED (
           SELECT * FROM timeline WHERE action='data_usage_reset'
         ), pairs AS MATERIALIZED (
           SELECT cp.update_id,cp.reset_id,cp.multi_cycle_pair,
             (u.previous_bytes IS NOT NULL AND r.previous_bytes IS NOT NULL
               AND u.previous_bytes=u.data_limit_bytes
               AND r.previous_bytes=r.data_limit_bytes) AS generic_zero_delta,
             (u.data_limit_bytes=r.data_limit_bytes) AS same_package,
             (r.previous_event_id IS NULL
               AND u.previous_event_id=r.id
               AND r.source_enqueued_at<u.source_enqueued_at
               AND u.previous_bytes=r.data_limit_bytes)
               AS boundary_first_reset_pair,
             COALESCE((r.source_enqueued_at<u.source_enqueued_at
               AND u.previous_event_id=r.id
               AND r.previous_at<r.source_enqueued_at
               AND r.previous_event_status='READY_FOR_ACCOUNTING'
               AND r.previous_bytes=r.data_limit_bytes
               AND r.previous_duration=r.on_hold_expire_duration_seconds
               AND r.on_hold_expire_duration_seconds IS NOT NULL
               AND u.on_hold_expire_duration_seconds IS NOT NULL
               AND r.on_hold_expire_duration_seconds<>u.on_hold_expire_duration_seconds
               AND r.data_limit_bytes=u.data_limit_bytes),false) AS proven_duration_change
           FROM cycle_pairs cp JOIN updates u ON u.id=cp.update_id
             JOIN resets r ON r.id=cp.reset_id
           WHERE ((u.previous_bytes IS NOT NULL AND r.previous_bytes IS NOT NULL
                  AND (NOT (u.previous_bytes=u.data_limit_bytes AND
                     r.previous_bytes=r.data_limit_bytes)
                    OR u.data_limit_bytes=r.data_limit_bytes))
             OR (r.previous_event_id IS NULL AND u.previous_event_id=r.id
                AND r.source_enqueued_at<u.source_enqueued_at
                AND u.previous_bytes=r.data_limit_bytes))
         ), operation_rows AS (
           SELECT (CASE WHEN (p.generic_zero_delta
                 OR (p.boundary_first_reset_pair AND p.same_package))
                 AND NOT p.proven_duration_change
               THEN 'RESET_WITH_UPDATE_CONTEXT' ELSE 'RENEWAL' END)::text AS kind,
             (CASE WHEN (p.generic_zero_delta
                   OR (p.boundary_first_reset_pair AND p.same_package))
                   AND NOT p.proven_duration_change
               THEN r.data_limit_bytes
               WHEN r.source_enqueued_at>u.source_enqueued_at
               THEN r.data_limit_bytes ELSE u.data_limit_bytes END) AS bytes,
             NULL::numeric AS previous_bytes,
             (CASE WHEN (p.generic_zero_delta
                   OR (p.boundary_first_reset_pair AND p.same_package))
                   AND NOT p.proven_duration_change THEN
                 COALESCE(r.on_hold_expire_duration_seconds,
                   u.on_hold_expire_duration_seconds)
               WHEN r.source_enqueued_at>u.source_enqueued_at
               THEN r.on_hold_expire_duration_seconds
               ELSE u.on_hold_expire_duration_seconds END) AS duration,
             u.event_status,r.event_status AS counterpart_status,
             NULL::text AS previous_event_status,
             (r.source_enqueued_at<>u.source_enqueued_at) AS ordered_previous,
             false AS ambiguous_counterpart,
             p.same_package AND NOT p.proven_duration_change AND
               r.on_hold_expire_duration_seconds IS NOT NULL AND
               u.on_hold_expire_duration_seconds IS NOT NULL AND
               r.on_hold_expire_duration_seconds<>
                 u.on_hold_expire_duration_seconds AS duration_conflict,
             p.boundary_first_reset_pair AS boundary_first_pair
             ,p.proven_duration_change AS proven_duration_change
             ,p.multi_cycle_pair AS multi_cycle_pair
           FROM pairs p JOIN updates u ON u.id=p.update_id
             JOIN resets r ON r.id=p.reset_id
           UNION ALL
           SELECT 'UPDATE_ONLY',u.data_limit_bytes,u.previous_bytes,
             u.on_hold_expire_duration_seconds,u.event_status,NULL::text,
             u.previous_event_status,
             COALESCE(u.previous_at<u.source_enqueued_at,false),
             (u.same_day_resets>0),
             false,false,false,false
           FROM cycle_members u WHERE u.action='user_updated' AND NOT EXISTS
             (SELECT 1 FROM pairs p WHERE p.update_id=u.id)
           UNION ALL
           SELECT 'RESET_ONLY',r.data_limit_bytes,NULL::numeric,
             r.on_hold_expire_duration_seconds,r.event_status,NULL::text,
             NULL::text,false,
             (r.same_day_updates>0),
             false,false,false,false
           FROM cycle_members r WHERE r.action='data_usage_reset' AND NOT EXISTS
             (SELECT 1 FROM pairs p WHERE p.reset_id=r.id)
         )
         SELECT kind,data_limit_bytes::text AS "dataLimitBytes",
           previous_bytes::text AS "previousBytes",
           duration::text AS "onHoldDurationSeconds",
           event_status AS "eventStatus",
           counterpart_status AS "counterpartStatus",
           previous_event_status AS "previousEventStatus",
           ordered_previous AS "orderedPrevious",
           ambiguous_counterpart AS "ambiguousCounterpart",
           duration_conflict AS "durationConflict",
           boundary_first_pair AS "boundaryFirstPair",
           proven_duration_change AS "provenDurationChange",
           multi_cycle_pair AS "multiCyclePair",
           COUNT(*)::integer AS "eventCount"
         FROM (SELECT kind,bytes AS data_limit_bytes,previous_bytes,
           duration,event_status,counterpart_status,previous_event_status,
           ordered_previous,ambiguous_counterpart,duration_conflict,
           boundary_first_pair,proven_duration_change,multi_cycle_pair
           FROM operation_rows) grouped
         GROUP BY kind,data_limit_bytes,previous_bytes,duration,event_status,
           counterpart_status,previous_event_status,ordered_previous,
           ambiguous_counterpart,duration_conflict,boundary_first_pair,
           proven_duration_change,multi_cycle_pair
         LIMIT 70001`,
        [source, this.correlationWindowSeconds, this.timeZone],
      ),
    ]);
    if (operationGroups.length > 70000)
      throw new Error('REPLAY_PREVIEW_BOUNDS_EXCEEDED');
    return evaluateReplayUpdateResetPreview(
      createPreview,
      operationGroups,
      this.correlationWindowSeconds,
    );
  }

  async summary(source: string | null) {
    const [row] = await this.db.query<
      {
        closedDays: string;
        pendingDays: string;
        ambiguityCount: string;
        chargeCount: string;
      }[]
    >(
      `SELECT COUNT(*)::text AS "closedDays",
        COUNT(*) FILTER(WHERE pending>0)::text AS "pendingDays",
        COALESCE(SUM(pending),0)::text AS "ambiguityCount",
        (SELECT count(*) FROM fair_shadow_items i WHERE amount_toman IS NOT NULL AND ($1::text IS NULL OR i.source_instance_id=$1)) + (SELECT count(*) FROM fair_shadow_reviews r JOIN fair_shadow_days d ON d.id=r.day_id WHERE r.amount_toman>0 AND ($1::text IS NULL OR d.source_instance_id=$1)) AS "chargeCount"
       FROM fair_shadow_day_reports WHERE ($1::text IS NULL OR source=$1)`,
      [source],
    );
    const [late] = await this.db.query<{ count: string }[]>(
      `SELECT COUNT(*)::text AS count FROM fair_shadow_late_events
       WHERE ($1::text IS NULL OR source_instance_id=$1)`,
      [source],
    );
    return {
      ...row,
      lateCount: late?.count ?? '0',
      mode: 'SHADOW_ONLY',
      financeReportsSent: false,
    };
  }

  async review(
    id: string,
    eventIds: string[],
    packageId: string | null,
    rateAssignmentId: string | null = null,
  ) {
    if (packageId && rateAssignmentId) return false;
    const ids = [...new Set(eventIds)].sort();
    return this.db.transaction(async (tx) => {
      await tx.query(
        "SELECT pg_advisory_xact_lock(hashtextextended('fair-shadow-review',0))",
      );
      return this.writeReview(tx, id, ids, packageId, rateAssignmentId);
    });
  }

  async decideEvents(items: EventDecision[]) {
    if (
      !items.length ||
      items.length > 100 ||
      new Set(items.map((x) => x.eventId)).size !== items.length ||
      new Set(items.map((x) => x.id)).size !== items.length
    )
      return false;
    try {
      return await this.db.transaction(async (tx) => {
        await tx.query(
          "SELECT pg_advisory_xact_lock(hashtextextended('fair-shadow-review',0))",
        );
        for (const item of items) {
          if (
            (item.packageId && item.rateAssignmentId) ||
            !(await this.writeReview(
              tx,
              item.id,
              [item.eventId],
              item.packageId,
              item.rateAssignmentId,
              item,
            ))
          )
            throw new ReviewConflict();
        }
        return true;
      });
    } catch (error) {
      if (error instanceof ReviewConflict) return false;
      throw error;
    }
  }

  async currentAccounts(ids: string[], refresh: boolean) {
    if (!this.snapshots) return [];
    const rows = await this.db.query<{ account: string }[]>(
      `SELECT DISTINCT e.external_user_id::text AS account
    FROM pasarguard_events e WHERE e.source_instance_id='primary' AND e.id=ANY($1::bigint[])
    AND NOT EXISTS (SELECT FROM fair_shadow_review_events v WHERE v.event_id=e.id)
    AND (EXISTS (SELECT FROM fair_shadow_items i WHERE i.event_id=e.id AND i.reason_code NOT IN ('RENEWAL_EVIDENCE','UNCHANGED_OR_DECREASED'))
    OR EXISTS (SELECT FROM fair_shadow_late_events l WHERE l.event_id=e.id))`,
      [ids],
    );
    return this.snapshots
      .read(
        rows.map((r) => r.account),
        refresh,
      )
      .catch(() => []);
  }

  private async writeReview(
    tx: EntityManager,
    id: string,
    ids: string[],
    packageId: string | null,
    rateAssignmentId: string | null,
    expected?: EventDecision,
  ) {
    const matches = (actual: { amount: string; bytes: string }) =>
      !expected ||
      (actual.amount === expected.amountToman &&
        actual.bytes === expected.bytes);
    const existing = await tx.query<
      {
        eventIds: string[];
        amount: string;
        bytes: string;
        packageId: string | null;
        rateAssignmentId: string | null;
      }[]
    >(
      `SELECT r.amount_toman::text AS amount,r.package_bytes::text AS bytes,r.rate_assignment_id::text AS "rateAssignmentId",r.package_id::text AS "packageId", array_agg(e.event_id::text) AS "eventIds"
         FROM fair_shadow_reviews r JOIN fair_shadow_review_events e ON e.review_id=r.id
         WHERE r.id=$1 GROUP BY r.id`,
      [id],
    );
    if (existing[0])
      return (
        matches(existing[0]) &&
        existing[0].packageId === packageId &&
        existing[0].rateAssignmentId === rateAssignmentId &&
        JSON.stringify(existing[0].eventIds.sort()) === JSON.stringify(ids)
      );
    const [result] = await tx.query<
      { id: string; amount: string; bytes: string }[]
    >(
      `WITH eligible AS (
           SELECT day_id,event_id,source_instance_id FROM fair_shadow_items WHERE reason_code IS NOT NULL AND reason_code NOT IN ('RENEWAL_EVIDENCE','UNCHANGED_OR_DECREASED')
           UNION ALL SELECT day_id,event_id,source_instance_id FROM fair_shadow_late_events
         ), chosen AS (
           SELECT min(c.day_id) AS day_id,min(c.source_instance_id) AS source,
             CASE WHEN count(DISTINCT e.data_limit_bytes)=1 THEN min(e.data_limit_bytes) END AS bytes
           FROM eligible c JOIN pasarguard_events e ON e.id=c.event_id
           WHERE c.event_id=ANY($2::bigint[]) AND NOT EXISTS
             (SELECT FROM fair_shadow_review_events v WHERE v.event_id=c.event_id)
           HAVING count(*)=cardinality($2::bigint[]) AND count(DISTINCT c.day_id)=1
             AND count(DISTINCT e.external_user_id)=1
         )
         INSERT INTO fair_shadow_reviews(id,day_id,package_id,package_name,amount_toman,package_bytes,rate_assignment_id,rate_toman_per_gib)
         SELECT $1,c.day_id,p.id,p.name,
           CASE WHEN $4::bigint IS NOT NULL THEN ceil(c.bytes::numeric*tariff.rate/1073741824)::bigint ELSE coalesce(p.amount_toman,0) END,
           CASE WHEN $4::bigint IS NOT NULL THEN c.bytes ELSE coalesce(p.package_bytes,0) END,
           CASE WHEN $4::bigint IS NOT NULL THEN tariff.id END,
           CASE WHEN $4::bigint IS NOT NULL THEN tariff.rate END
         FROM chosen c JOIN fair_shadow_days d ON d.id=c.day_id ${reviewRate} LEFT JOIN fair_atomic_packages p ON p.id=$3 AND p.source_instance_id=c.source
         WHERE ($3::bigint IS NULL OR p.id IS NOT NULL)
           AND ($4::bigint IS NULL OR (tariff.id=$4 AND c.bytes>0 AND ceil(c.bytes::numeric*tariff.rate/1073741824)<=9223372036854775807)) RETURNING fair_shadow_reviews.id,amount_toman::text AS amount,package_bytes::text AS bytes`,
      [id, ids, packageId, rateAssignmentId],
    );
    if (!result) return false;
    if (!matches(result)) throw new ReviewConflict();
    await tx.query(
      `INSERT INTO fair_shadow_review_events(review_id,event_id)
        SELECT $1,unnest($2::bigint[])`,
      [id, ids],
    );
    return true;
  }

  async liveReport(q: {
    view:
      | 'admins'
      | 'day'
      | 'week'
      | 'month'
      | 'transactions'
      | 'ambiguities'
      | 'manual'
      | 'blocked'
      | 'nonfinancial';
    effect?: string | undefined;
    search?: string | undefined;
    reason?: string | undefined;
    action?: string | undefined;
    from?: string | undefined;
    to?: string | undefined;
    admin?: string | undefined;
    offset: number;
    limit: number;
  }) {
    const args = [
      q.admin ?? null,
      q.from ?? null,
      q.to ?? null,
      q.limit + 1,
      q.offset,
      q.search || null,
    ];
    const dayScope = `source='primary' AND ($1::bigint IS NULL OR admin=$1::text)
      AND ($2::text IS NULL OR day >= $2) AND ($3::text IS NULL OR day <= $3)`;
    type Row = {
      day: string;
      admin: string | null;
      name: string | null;
      bytes: string | null;
      amount: string | null;
      pending: number;
      detail: string | null;
      account: string | null;
    };
    let rows: Row[];
    if (
      q.view === 'admins' ||
      q.view === 'day' ||
      q.view === 'week' ||
      q.view === 'month'
    ) {
      const weekday = [
        'SUNDAY',
        'MONDAY',
        'TUESDAY',
        'WEDNESDAY',
        'THURSDAY',
        'FRIDAY',
        'SATURDAY',
      ].indexOf(this.weekStart);
      const group = {
        admins: 'r.admin',
        day: 'r.day',
        month: 'left(r.day,7)',
        week: `(local_date - ((extract(dow from local_date)::int - ${weekday} + 7) % 7))`,
      }[q.view];
      const byAdmin = q.view === 'admins';
      rows = await this.db.query<Row[]>(
        `WITH scoped AS (SELECT r.*,(d.window_start AT TIME ZONE d.time_zone)::date AS local_date
        FROM fair_shadow_day_reports r JOIN fair_shadow_days d ON d.id=r.day_id WHERE ${dayScope}
        AND ($6::text IS NULL OR r.admin=$6 OR EXISTS(SELECT 1 FROM pasarguard_events e WHERE e.source_instance_id=r.source AND e.billing_admin_id=r.admin::bigint AND strpos(lower(e.billing_admin_username),lower($6))>0))), grouped AS (
        SELECT min(r.day) AS day,${byAdmin ? 'r.admin' : 'NULL::text'} AS admin,
        sum(sold_bytes)::text AS bytes,sum(amount_toman)::text AS amount,sum(pending)::int AS pending,
        sum(sum(sold_bytes)) over()::text AS "totalBytes",sum(sum(amount_toman)) over()::text AS "totalAmount"
        FROM scoped r GROUP BY ${group} ORDER BY min(r.day) DESC,admin LIMIT $4 OFFSET $5)
        SELECT g.*,n.name,NULL::text AS detail,NULL::text AS account FROM grouped g
        LEFT JOIN LATERAL (SELECT billing_admin_username AS name FROM pasarguard_events
        WHERE source_instance_id='primary' AND billing_admin_id=g.admin::bigint ORDER BY id DESC LIMIT 1) n ON true
        ORDER BY g.day DESC,g.admin`,
        args,
      );
      if (q.view === 'week' || q.view === 'month')
        for (const row of rows) {
          const bounds = shadowPeriodBounds(row.day, q.view, this.weekStart);
          row.day = bounds.start + ' — ' + bounds.end;
        }
      if (q.view === 'admins') for (const row of rows) row.day = '';
    } else {
      const predicate = {
        transactions: 'true',
        blocked:
          'EXISTS(SELECT 1 FROM fair_shadow_day_reports d WHERE d.day_id=entries.day_id AND d.pending>0)',
        ambiguities:
          "decision IS NULL AND (late OR reason NOT IN ('RENEWAL_EVIDENCE','UNCHANGED_OR_DECREASED'))",
        manual: 'decision IS NOT NULL AND review_amount=0',
        nonfinancial:
          "event_status='IGNORED_NON_FINANCIAL' OR reason IN ('RENEWAL_EVIDENCE','UNCHANGED_OR_DECREASED')",
      }[q.view];
      const effects: Record<string, string> = {
        paid: 'amount>0',
        renewal: "reason='RENEWAL_EVIDENCE'",
        unchanged: "reason='UNCHANGED_OR_DECREASED'",
        zero: 'decision IS NOT NULL AND review_amount=0',
        reviewed: 'decision IS NOT NULL',
        positive: 'decision IS NOT NULL AND review_amount>0',
        pending:
          "decision IS NULL AND (late OR reason NOT IN ('RENEWAL_EVIDENCE','UNCHANGED_OR_DECREASED'))",
        cases:
          "decision IS NOT NULL OR late OR reason NOT IN ('RENEWAL_EVIDENCE','UNCHANGED_OR_DECREASED')",
        nonfinancial:
          "event_status='IGNORED_NON_FINANCIAL' OR reason IN ('RENEWAL_EVIDENCE','UNCHANGED_OR_DECREASED')",
        waiting:
          "day_id IS NULL AND event_status='READY_FOR_ACCOUNTING' AND action IN ('user_created','user_updated','data_usage_reset','data_reset_by_next') AND stamp >= (SELECT max(window_end) FROM fair_shadow_days WHERE source_instance_id='primary')",
      };
      const effect =
        q.effect && Object.hasOwn(effects, q.effect)
          ? effects[q.effect]
          : 'true';
      const result = await this.db.query<(Row & { stamp: Date })[]>(
        `WITH entries AS (
        SELECT e.id,e.billing_admin_id::text AS admin,e.billing_admin_username AS name,e.username AS account,
        e.source_enqueued_at AS stamp,e.event_status,e.action,i.reason_code AS reason,l.event_id IS NOT NULL AS late,
        v.review_id AS decision,r.amount_toman AS review_amount,r.decided_at,
        CASE WHEN v.event_id IS NULL THEN i.amount_toman WHEN v.event_id=(SELECT min(event_id) FROM fair_shadow_review_events WHERE review_id=r.id) THEN r.amount_toman END AS amount,
        CASE WHEN i.amount_toman IS NOT NULL THEN i.data_limit_bytes WHEN v.event_id=(SELECT min(event_id) FROM fair_shadow_review_events WHERE review_id=r.id) THEN r.package_bytes END AS bytes,
        coalesce(i.local_day,l.local_day) AS day,coalesce(i.day_id,l.day_id) AS day_id
        FROM pasarguard_events e LEFT JOIN fair_shadow_items i ON i.event_id=e.id
        LEFT JOIN fair_shadow_late_events l ON l.event_id=e.id LEFT JOIN fair_shadow_review_events v ON v.event_id=e.id
        LEFT JOIN fair_shadow_reviews r ON r.id=v.review_id
        WHERE e.source_instance_id='primary' AND ($1::bigint IS NULL OR e.billing_admin_id=$1)
        AND ($2::date IS NULL OR e.source_enqueued_at >= ($2::timestamp AT TIME ZONE $6))
        AND ($3::date IS NULL OR e.source_enqueued_at < (($3::date+1)::timestamp AT TIME ZONE $6)))
        SELECT day,stamp,admin,name,account,decided_at AS "decidedAt",bytes::text,amount::text,
        concat_ws(' · ',action,CASE WHEN late THEN 'LATE_EVENT_AFTER_CLOSE' ELSE reason END, CASE WHEN decision IS NOT NULL THEN CASE WHEN review_amount=0 THEN 'بدون مبلغ' ELSE 'تصمیم دستی' END END) AS detail,
        CASE WHEN decision IS NULL AND (late OR reason NOT IN ('RENEWAL_EVIDENCE','UNCHANGED_OR_DECREASED')) THEN 1 ELSE 0 END AS pending FROM entries WHERE (${predicate}) AND (${effect}) AND ($7::text IS NULL OR strpos(lower(concat_ws(' ',admin,name,account,action)),lower($7))>0) AND ($8::text IS NULL OR coalesce(reason,CASE WHEN late THEN 'LATE_EVENT_AFTER_CLOSE' END)=$8) AND ($9::text IS NULL OR action=$9) ORDER BY stamp DESC,id DESC LIMIT $4 OFFSET $5`,
        [
          q.admin ?? null,
          q.from ? jalaliToReportDate(q.from, 'gregorian') : null,
          q.to ? jalaliToReportDate(q.to, 'gregorian') : null,
          q.limit + 1,
          q.offset,
          this.timeZone,
          q.search || null,
          q.reason || null,
          q.action || null,
        ],
      );
      rows = result.map(({ stamp, ...row }) => ({
        ...row,
        day: row.day ?? localJalaliDate(stamp, this.timeZone),
      }));
    }
    return {
      rows: rows.slice(0, q.limit),
      nextOffset: rows.length > q.limit ? q.offset + q.limit : null,
    };
  }

  async ambiguityDays(filter: ShadowFilter) {
    return this.db.query<
      {
        source: string;
        admin: string;
        ownerName: string | null;
        day: string;
        amountToman: string;
        soldBytes: string;
        pending: number;
      }[]
    >(
      `SELECT r.source,r.admin,r.day,e.billing_admin_username AS "ownerName",
        r.amount_toman::text AS "amountToman",r.sold_bytes::text AS "soldBytes",r.pending
      FROM fair_shadow_day_reports r
      JOIN LATERAL (
        SELECT event_id FROM (
          SELECT event_id,reason_code FROM fair_shadow_items
          WHERE day_id=r.day_id AND reason_code NOT IN ('RENEWAL_EVIDENCE','UNCHANGED_OR_DECREASED')
          UNION ALL
          SELECT event_id,reason_code FROM fair_shadow_late_events WHERE day_id=r.day_id
        ) cases WHERE $3::text IS NULL OR reason_code=$3
        ORDER BY event_id DESC LIMIT 1
      ) evidence ON true
      LEFT JOIN pasarguard_events e ON e.id=evidence.event_id
      WHERE ($1::text IS NULL OR r.source=$1) AND ($2::text IS NULL OR r.admin=$2)
        AND ($4::text IS NULL OR r.day=$4)
      AND ($7::text IS NULL OR r.day>=$7) AND ($8::text IS NULL OR r.day<=$8)
AND (NOT $9::boolean OR r.pending>0)
AND ($10::text IS NULL OR EXISTS (SELECT 1 FROM (SELECT event_id FROM fair_shadow_items WHERE day_id=r.day_id UNION ALL SELECT event_id FROM fair_shadow_late_events WHERE day_id=r.day_id) x JOIN pasarguard_events pe ON pe.id=x.event_id WHERE pe.action=$10))
ORDER BY r.day DESC,r.day_id DESC LIMIT $5 OFFSET $6`,
      [
        filter.source,
        filter.admin,
        filter.reason,
        filter.date,
        filter.limit,
        filter.offset,
        filter.from ?? null,
        filter.to ?? null,
        filter.blocked ?? false,
        filter.action ?? null,
      ],
    );
  }

  async dayReports(filter: ShadowFilter, period: ReportPeriod = 'day') {
    const date = filter.date || localJalaliDate(new Date(), this.timeZone);
    const bounds = shadowPeriodBounds(date, period, this.weekStart);
    if (period !== 'day')
      return this.db.query<
        {
          source: string;
          admin: string;
          day: string;
          amountToman: string;
          soldBytes: string;
          pending: number;
        }[]
      >(
        `SELECT source,admin,$3::text || ' — ' || $4::text AS day,sum(amount_toman)::text AS "amountToman",
       sum(sold_bytes)::text AS "soldBytes",sum(sum(amount_toman)) OVER ()::text AS "periodAmountToman",sum(sum(sold_bytes)) OVER ()::text AS "periodSoldBytes",sum(pending)::integer AS pending FROM fair_shadow_day_reports
       WHERE ($1::text IS NULL OR source=$1) AND ($2::text IS NULL OR admin=$2) AND day BETWEEN $3 AND $4
       GROUP BY source,admin ORDER BY source,admin LIMIT $5 OFFSET $6`,
        [
          filter.source,
          filter.admin,
          bounds.start,
          bounds.end,
          filter.limit,
          filter.offset,
        ],
      );
    return this.db.query<
      {
        source: string;
        admin: string;
        day: string;
        amountToman: string;
        soldBytes: string;
        pending: number;
      }[]
    >(
      `SELECT source,admin,day,amount_toman::text AS "amountToman",sold_bytes::text AS "soldBytes",sum(amount_toman) OVER (PARTITION BY day)::text AS "periodAmountToman",sum(sold_bytes) OVER (PARTITION BY day)::text AS "periodSoldBytes",pending
       FROM fair_shadow_day_reports WHERE ($1::text IS NULL OR source=$1)
       AND ($2::text IS NULL OR admin=$2) AND ($3::text IS NULL OR day=$3)
       ORDER BY day DESC,day_id DESC LIMIT $4 OFFSET $5`,
      [filter.source, filter.admin, filter.date, filter.limit, filter.offset],
    );
  }

  async ambiguities(filter: ShadowFilter) {
    const rows = await this.db.query<
      {
        groupNo: number;
        eventId: string;
        accountId: string;
        accountName: string | null;
        ownerName: string | null;
        actorName: string | null;
        action: string;
        code: string;
        sourceInstanceId: string;
        billingAdminId: string;
        localDay: string;
        dataLimitBytes: string;
        durationDays: number | null;
        sourceTimestamp: Date;
        detectedAt: Date;
      }[]
    >(
      `WITH evidence AS (
         SELECT i.day_id,i.event_id,i.reason_code,i.source_instance_id,i.billing_admin_id,
           i.local_day,i.data_limit_bytes,i.duration_days,i.source_enqueued_at,
           i.recorded_at AS detected_at
         FROM fair_shadow_items i WHERE i.reason_code IS NOT NULL AND i.reason_code NOT IN ('RENEWAL_EVIDENCE','UNCHANGED_OR_DECREASED')
         UNION ALL
         SELECT l.day_id,l.event_id,l.reason_code,l.source_instance_id,l.billing_admin_id,
           l.local_day,e.data_limit_bytes,
           CASE WHEN e.on_hold_expire_duration_seconds BETWEEN 1 AND 3153600000
             AND mod(e.on_hold_expire_duration_seconds,86400)=0
             THEN (e.on_hold_expire_duration_seconds / 86400)::integer ELSE NULL END,
           e.source_enqueued_at,l.discovered_at
         FROM fair_shadow_late_events l JOIN pasarguard_events e ON e.id=l.event_id
       ), filtered AS (
         SELECT c.*, e.external_user_id, max(c.detected_at) OVER(PARTITION BY c.day_id,e.external_user_id) AS newest
         FROM evidence c JOIN pasarguard_events e ON e.id=c.event_id
       WHERE NOT EXISTS (SELECT FROM fair_shadow_review_events v WHERE v.event_id=c.event_id)
         AND ($1::text IS NULL OR c.source_instance_id=$1)
         AND ($2::bigint IS NULL OR c.billing_admin_id=$2)
         AND ($3::text IS NULL OR c.reason_code=$3)
         AND ($4::text IS NULL OR c.local_day=$4) AND ($7::text IS NULL OR c.local_day>=$7) AND ($8::text IS NULL OR c.local_day<=$8)
 AND ($9::text IS NULL OR strpos(lower(e.username),lower($9))>0)
       ), numbered AS (
         SELECT f.*, ${filter.grouped ? 'dense_rank() OVER(ORDER BY newest DESC,day_id DESC,external_user_id)' : 'row_number() OVER(ORDER BY detected_at DESC,event_id DESC)'} AS group_no FROM filtered f
       ), cases AS (
         SELECT * FROM numbered WHERE group_no>$5::bigint AND group_no<=$5::bigint+$6::bigint
       )
       SELECT c.group_no::int AS "groupNo",c.event_id::text AS "eventId", e.external_user_id::text AS "accountId",
         tariff.id::text AS "rateAssignmentId",tariff.rate::text AS "rateTomanPerGib",e.username AS "accountName",e.billing_admin_username AS "ownerName",
         e.actor_admin_username AS "actorName",e.action,c.reason_code AS code,
         CASE WHEN c.reason_code='AMBIGUOUS_CORRELATION' AND e.action IN ('user_updated','data_usage_reset') THEN (
           SELECT CASE
             WHEN count(*) FILTER (WHERE x.action IN ('user_updated','data_usage_reset'))>2 THEN 'MULTIPLE_CHANGES'
             WHEN count(*) FILTER (WHERE x.action='user_updated')<>1 OR count(*) FILTER (WHERE x.action='data_usage_reset')<>1 THEN 'NO_SINGLE_PAIR'
             WHEN bool_or(x.event_status<>'READY_FOR_ACCOUNTING') FILTER (WHERE x.action IN ('user_updated','data_usage_reset')) THEN 'SOURCE_REVIEW'
             WHEN max(x.source_enqueued_at) FILTER (WHERE x.action IN ('user_updated','data_usage_reset'))
               - min(x.source_enqueued_at) FILTER (WHERE x.action IN ('user_updated','data_usage_reset')) > interval '5 minutes' THEN 'PAIR_WINDOW'
             WHEN count(DISTINCT x.on_hold_expire_duration_seconds) FILTER (WHERE x.action IN ('user_updated','data_usage_reset'))>1 THEN 'DURATION_CONFLICT'
             WHEN tariff.id IS NULL THEN 'CHECK_CLOSE_TARIFF'
             ELSE 'CHECK_CLOSE_PAIR' END
           FROM pasarguard_events x WHERE x.source_instance_id=d.source_instance_id AND x.billing_admin_id=d.billing_admin_id
             AND x.external_user_id=e.external_user_id AND x.first_seen_at<=d.source_watermark
             AND x.source_enqueued_at>=d.window_start AND x.source_enqueued_at<d.window_end
         ) END AS diagnostic,
         c.source_instance_id AS "sourceInstanceId", c.billing_admin_id::text AS "billingAdminId",
         c.local_day AS "localDay",c.data_limit_bytes::text AS "dataLimitBytes",
         COALESCE(c.duration_days, CASE WHEN e.on_hold_expire_duration_seconds BETWEEN 1 AND 3153600000
           AND mod(e.on_hold_expire_duration_seconds,86400)=0
           THEN (e.on_hold_expire_duration_seconds / 86400)::integer END) AS "durationDays",c.source_enqueued_at AS "sourceTimestamp",
         c.detected_at AS "detectedAt"
       FROM cases c JOIN fair_shadow_days d ON d.id=c.day_id ${reviewRate} LEFT JOIN pasarguard_events e ON e.id=c.event_id
       ORDER BY c.group_no,c.detected_at DESC,c.event_id DESC`,
      [
        filter.source,
        filter.admin,
        filter.reason,
        filter.date,
        filter.offset,
        filter.limit + 1,
        filter.from ?? null,
        filter.to ?? null,
        filter.search || null,
      ],
    );
    const end = filter.offset + filter.limit;
    const visible = rows.flatMap(({ groupNo, ...row }) =>
      groupNo <= end ? [row] : [],
    );
    return {
      rows: visible,
      nextOffset: rows.length > visible.length ? end : null,
    };
  }
}
