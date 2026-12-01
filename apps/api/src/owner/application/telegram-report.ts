import { createHash } from 'node:crypto';
import {
  formatJalaliDate,
  gregorianToJalali,
  jalaliToGregorian,
  parseJalaliDate,
} from '@fair-platform/calendar';
import {
  shadowPeriodBounds,
  type ReportPeriod,
  type ReportWeekStart,
} from './shadow-report-periods.js';

const GIB = 1_073_741_824n;
export type TelegramPeriod = ReportPeriod;
export type DeliveryTarget = { role: 'ADMIN' | 'LOG'; chatId: string };

/** Pasarjew's destination order, with duplicate chat suppression. */
export function telegramTargets(
  synced: string | null,
  manual: string | null,
  log: string | null,
  copyToManagement: boolean,
): DeliveryTarget[] {
  const primary = manual || synced;
  const result: DeliveryTarget[] = [];
  if (primary) result.push({ role: 'ADMIN', chatId: primary });
  if (log && (!primary || (copyToManagement && log !== primary)))
    result.push({ role: 'LOG', chatId: log });
  return result;
}

export function previousJalaliDay(day: string): string {
  const g = jalaliToGregorian(parseJalaliDate(day));
  const utc = new Date(Date.UTC(g.year, g.month - 1, g.day - 1));
  return formatJalaliDate(
    gregorianToJalali({
      year: utc.getUTCFullYear(),
      month: utc.getUTCMonth() + 1,
      day: utc.getUTCDate(),
    }),
  );
}

export function jalaliSpanDays(start: string, end: string): number {
  const a = jalaliToGregorian(parseJalaliDate(start));
  const b = jalaliToGregorian(parseJalaliDate(end));
  const difference =
    (Date.UTC(b.year, b.month - 1, b.day) -
      Date.UTC(a.year, a.month - 1, a.day)) /
    86_400_000;
  if (difference < 0 || difference > 366)
    throw new RangeError('INVALID_REPORT_SPAN');
  return difference + 1;
}

export function completePeriodBounds(
  day: string,
  period: TelegramPeriod,
  weekStart: ReportWeekStart,
) {
  return shadowPeriodBounds(day, period, weekStart, 'jalali');
}

function safeText(value: string) {
  return value.replace(
    /[&<>"']/g,
    (char) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      })[char]!,
  );
}

function toman(value: string): string {
  return BigInt(value).toLocaleString('fa-IR');
}

export function gib(bytes: string): string {
  const b = BigInt(bytes);
  const whole = b / GIB;
  const decimal = ((b % GIB) * 100n) / GIB;
  return decimal === 0n
    ? toman(whole.toString())
    : `${toman(whole.toString())}٫${Number(decimal).toLocaleString('fa-IR', { minimumIntegerDigits: 2, useGrouping: false })}`;
}

export type Breakdown = { bytes: string; count: number }[];

export function renderTelegramReport(input: {
  adminName: string;
  period: TelegramPeriod;
  startDay: string;
  endDay: string;
  totalToman: string;
  soldBytes: string;
  breakdown: Breakdown;
}): string {
  const titles = { day: 'روزانه', week: 'هفتگی', month: 'ماهانه' };
  const lines = input.breakdown
    .filter((entry) => entry.count > 0)
    .sort((a, b) =>
      BigInt(a.bytes) < BigInt(b.bytes)
        ? -1
        : BigInt(a.bytes) > BigInt(b.bytes)
          ? 1
          : 0,
    )
    .map(
      ({ bytes, count }) =>
        `• ${gib(bytes)} گیگابایت: ${toman(String(count))} عدد`,
    );
  const content = [
    `📊 <b>گزارش ${titles[input.period]} فیر</b>`,
    `👤 مدیر: <b>${safeText(input.adminName)}</b>`,
    `📅 بازه: ${input.startDay === input.endDay ? input.startDay : `${input.startDay} تا ${input.endDay}`}`,
    '',
    `📦 حجم کل: <b>${gib(input.soldBytes)} گیگابایت</b>`,
    `💰 مبلغ کل: <b>${toman(input.totalToman)} تومان</b>`,
    '',
    '📋 تعداد بسته‌های ثبت‌شده:',
    ...(lines.length ? lines : ['• بدون فروش']),
  ].join('\n');
  if (content.length > 3900) throw new Error('TELEGRAM_REPORT_TEXT_TOO_LONG');
  return content;
}

export function reportHash(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

/** Strictly local wall-clock minute, with 00..23:00..59 validation. */
export function parseTelegramClock(raw: string): {
  hour: number;
  minute: number;
} {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(raw))
    throw new RangeError('INVALID_TELEGRAM_CLOCK');
  return { hour: Number(raw.slice(0, 2)), minute: Number(raw.slice(3)) };
}

export function localMinute(now: Date, zone: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const part = (key: string) =>
    Number(parts.find((p) => p.type === key)?.value);
  return part('hour') * 60 + part('minute');
}
