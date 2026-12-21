import type {
  ReportPeriod,
  ReportWeekStart,
} from '../application/shadow-report-periods.js';
import type { DataSource } from 'typeorm';
import { localJalaliDate } from '@fair-platform/calendar';
import {
  dashboardStart,
  dashboardPeriods,
  type DashboardRange,
} from '../application/dashboard-range.js';

// The two sets are disjoint accounting records. A review covering several
// events contributes once, regardless of the order of update and reset.
export async function readDashboard(
  db: DataSource,
  zone: string,
  range: DashboardRange,
  now = new Date(),
) {
  const [latest] = await db.query<{ day: string | null }[]>(
    `SELECT max(local_day) AS day FROM fair_shadow_days
WHERE source_instance_id='primary' AND local_day<$1`,
    [localJalaliDate(now, zone)],
  );
  if (!latest?.day) return null;
  const to = latest.day,
    from = dashboardStart(to, range);
  return { from, to, rows: await readSales(db, from, to) };
}

export async function readPeriodDashboard(
  db: DataSource,
  zone: string,
  period: ReportPeriod,
  offset: number,
  weekStart: ReportWeekStart,
  now = new Date(),
) {
  const bounds = dashboardPeriods(
    localJalaliDate(now, zone),
    period,
    offset,
    weekStart,
  );
  const load = (days: string[]) =>
    days.length ? readSales(db, days[0]!, days.at(-1)!) : Promise.resolve([]);
  const [rows, comparison] = await Promise.all([
    load(bounds.days),
    load(bounds.comparisonDays),
  ]);
  return { ...bounds, rows, comparison };
}
async function readSales(db: DataSource, from: string, to: string) {
  const rows = await db.query<
    {
      day: string | null;
      admin: string | null;
      name: string | null;
      amount: string;
      bytes: string;
      created: string;
      renewed: string;
      pending: number;
    }[]
  >(
    `
WITH days AS (
 SELECT id,local_day,billing_admin_id FROM fair_shadow_days
 WHERE source_instance_id='primary' AND local_day BETWEEN $1 AND $2
), entries AS (
 SELECT i.day_id,i.amount_toman AS amount,i.data_limit_bytes AS bytes,
 e.billing_admin_username AS name,
 CASE WHEN e.action='user_updated' AND i.data_limit_bytes<>e.data_limit_bytes THEN 'increase'
 ELSE e.action END AS action,
 (i.reason_code IS NOT NULL AND i.reason_code NOT IN ('RENEWAL_EVIDENCE','UNCHANGED_OR_DECREASED') AND v.event_id IS NULL)::int AS pending
 FROM days d JOIN fair_shadow_items i ON i.day_id=d.id
 LEFT JOIN pasarguard_events e ON e.id=i.event_id
 LEFT JOIN fair_shadow_review_events v ON v.event_id=i.event_id
 UNION ALL
 SELECT l.day_id,NULL,NULL,NULL,NULL,1 FROM days d JOIN fair_shadow_late_events l ON l.day_id=d.id
 WHERE NOT EXISTS (SELECT 1 FROM fair_shadow_review_events v WHERE v.event_id=l.event_id)
 UNION ALL
 SELECT r.day_id,r.amount_toman,r.package_bytes,max(e.billing_admin_username),
 CASE WHEN bool_and(e.action='user_created') THEN 'user_created'
 WHEN bool_and(e.action IN ('user_updated','data_usage_reset')) THEN 'user_updated' END,0
 FROM days d JOIN fair_shadow_reviews r ON r.day_id=d.id
 LEFT JOIN fair_shadow_review_events v ON v.review_id=r.id
 LEFT JOIN pasarguard_events e ON e.id=v.event_id GROUP BY r.id
)
SELECT d.local_day AS day,d.billing_admin_id::text AS admin,max(name) AS name,
 coalesce(sum(amount),0)::text AS amount,coalesce(sum(bytes) FILTER(WHERE amount IS NOT NULL),0)::text AS bytes,
 coalesce(sum(amount) FILTER(WHERE action='user_created'),0)::text AS created,
 coalesce(sum(amount) FILTER(WHERE action IN ('user_updated','data_usage_reset')),0)::text AS renewed,
 coalesce(sum(pending),0)::int AS pending
FROM days d LEFT JOIN entries i ON i.day_id=d.id GROUP BY GROUPING SETS ((d.local_day),(d.billing_admin_id)) ORDER BY d.local_day NULLS LAST`,
    [from, to],
  );
  // Return one entry per day and one per administrator, never their Cartesian product.
  return rows;
}

export async function readBadges(db: DataSource) {
  const [counts] = await db.query<
    { issues: string; ambiguities: string }[]
  >(`SELECT
 (SELECT count(*) FROM pasarguard_ingestion_issues i JOIN pasarguard_webhook_batches b ON b.id=i.batch_id
 WHERE b.source_instance_id='primary' AND i.resolved_at IS NULL)::text AS issues,
 ((SELECT count(*) FROM fair_shadow_items i WHERE source_instance_id='primary' AND reason_code IS NOT NULL
 AND reason_code NOT IN ('RENEWAL_EVIDENCE','UNCHANGED_OR_DECREASED')
 AND NOT EXISTS (SELECT 1 FROM fair_shadow_review_events v WHERE v.event_id=i.event_id))
 + (SELECT count(*) FROM fair_shadow_late_events l WHERE source_instance_id='primary'
 AND NOT EXISTS (SELECT 1 FROM fair_shadow_review_events v WHERE v.event_id=l.event_id)))::text AS ambiguities`);
  return counts;
}
