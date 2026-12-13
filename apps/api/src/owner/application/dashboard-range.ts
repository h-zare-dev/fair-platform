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
