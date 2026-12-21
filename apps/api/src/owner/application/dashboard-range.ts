import {
  addJalaliDays,
  shadowPeriodBounds,
  type ReportPeriod,
  type ReportWeekStart,
} from './shadow-report-periods.js';
import {
  daysInJalaliMonth,
  formatJalaliDate,
  gregorianToJalali,
  jalaliToGregorian,
  parseJalaliDate,
} from '@fair-platform/calendar';

export type DashboardRange = '7' | '30' | '90' | '6m';
export function dashboardStart(end: string, range: DashboardRange) {
  const date = parseJalaliDate(end);
  if (range === '6m') {
    const month = ((date.month + 5) % 12) + 1;
    const year = date.year - (date.month <= 6 ? 1 : 0);
    const last = daysInJalaliMonth(year, month);
    return formatJalaliDate({ year, month, day: Math.min(date.day, last) });
  }
  const g = jalaliToGregorian(date);
  const start = new Date(
    Date.UTC(g.year, g.month - 1, g.day - Number(range) + 1),
  );
  return formatJalaliDate(
    gregorianToJalali({
      year: start.getUTCFullYear(),
      month: start.getUTCMonth() + 1,
      day: start.getUTCDate(),
    }),
  );
}

// As in live reports, month boundaries are Jalali. Offsets count whole periods back.
export function dashboardPeriods(
  today: string,
  period: ReportPeriod,
  offset: number,
  weekStart: ReportWeekStart,
) {
  const anchor = parseJalaliDate(today);
  const monthIndex = anchor.year * 12 + anchor.month - 1 - offset;
  const reference =
    period === 'month'
      ? formatJalaliDate({
          year: Math.floor(monthIndex / 12),
          month: (monthIndex % 12) + 1,
          day: 1,
        })
      : addJalaliDays(today, -offset * (period === 'week' ? 7 : 1));
  const current = shadowPeriodBounds(reference, period, weekStart);
  const previous = shadowPeriodBounds(
    addJalaliDays(current.start, -1),
    period,
    weekStart,
  );
  const dates = (from: string, through: string) => {
    const result: string[] = [];
    for (let day = from; day <= through; day = addJalaliDays(day, 1))
      result.push(day);
    return result;
  };
  const waiting = offset === 0;
  const to = waiting ? today : current.end;
  const days = dates(current.start, waiting ? addJalaliDays(today, -1) : to);
  const prior = dates(previous.start, previous.end);
  const comparisonDays = waiting ? prior.slice(0, days.length) : prior;
  return { from: current.start, to, waiting, days, comparisonDays };
}
