import { sales, type SalesRow } from './sales';
export type PeriodData = {
  from: string;
  to: string;
  waiting: boolean;
  days: string[];
  comparisonDays: string[];
  rows: SalesRow[];
  comparison: SalesRow[];
};
export function summarizePeriod(data: PeriodData) {
  const current = sales(data.rows),
    previous = sales(data.comparison);
  const pending = current.managers.reduce((sum, m) => sum + m.pending, 0);
  const priorPending = previous.managers.some((m) => m.pending > 0);
  const count = BigInt(current.days.length);
  const complete = current.days.length === data.days.length;
  const comparable =
    complete &&
    count > 0n &&
    previous.days.length === data.comparisonDays.length &&
    (!data.waiting || data.days.length === data.comparisonDays.length);
  return {
    current,
    previous,
    pending,
    priorPending,
    complete,
    comparable,
    average: count ? (current.amount + count / 2n) / count : null,
  };
}
export function growth(current: bigint, previous: bigint | undefined) {
  if (previous === undefined || previous <= 0n) return null;
  const delta = current - previous;
  const absolute = delta < 0n ? -delta : delta;
  return {
    direction: delta < 0n ? 'down' : delta > 0n ? 'up' : 'flat',
    percent: Number((absolute * 1000n + previous / 2n) / previous) / 10,
  };
}
