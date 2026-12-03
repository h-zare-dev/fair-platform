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

const DEFAULT_SYSTEM_NAME = 'اینترنت عادلانه';
const ones = [
  'صفر',
  'یک',
  'دو',
  'سه',
  'چهار',
  'پنج',
  'شش',
  'هفت',
  'هشت',
  'نه',
  'ده',
  'یازده',
  'دوازده',
  'سیزده',
  'چهارده',
  'پانزده',
  'شانزده',
  'هفده',
  'هجده',
  'نوزده',
];
const tens = [
  '',
  '',
  'بیست',
  'سی',
  'چهل',
  'پنجاه',
  'شصت',
  'هفتاد',
  'هشتاد',
  'نود',
];
const hundreds = [
  '',
  'صد',
  'دویست',
  'سیصد',
  'چهارصد',
  'پانصد',
  'ششصد',
  'هفتصد',
  'هشتصد',
  'نهصد',
];
const scales = [
  '',
  'هزار',
  'میلیون',
  'میلیارد',
  'تریلیون',
  'کوادریلیون',
  'کوینتیلیون',
];

function groupWords(n: number): string {
  const parts: string[] = [];
  if (n >= 100) parts.push(hundreds[Math.floor(n / 100)]!);
  const rest = n % 100;
  if (rest >= 20) {
    parts.push(tens[Math.floor(rest / 10)]!);
    if (rest % 10) parts.push(ones[rest % 10]!);
  } else if (rest) parts.push(ones[rest]!);
  return parts.join(' و ');
}

export function persianIntegerWords(value: bigint): string {
  if (value === 0n) return 'صفر';
  if (value < 0n) return 'منفی ' + persianIntegerWords(-value);
  const groups: string[] = [];
  for (let scale = 0; value > 0n; scale++, value /= 1000n) {
    const group = Number(value % 1000n);
    if (!group) continue;
    if (scale >= scales.length)
      throw new RangeError('NUMBER_WORDS_OUT_OF_RANGE');
    groups.unshift(
      [groupWords(group), scales[scale]].filter(Boolean).join(' '),
    );
  }
  return groups.join(' و ');
}

function gibParts(bytes: string) {
  const b = BigInt(bytes);
  const abs = b < 0n ? -b : b;
  return {
    negative: b < 0n,
    whole: abs / GIB,
    decimal: ((abs % GIB) * 100n) / GIB,
  };
}

export function gib(bytes: string): string {
  const { negative, whole, decimal } = gibParts(bytes);
  const sign = negative ? '−' : '';
  return decimal === 0n
    ? sign + toman(whole.toString())
    : `${sign}${toman(whole.toString())}٫${Number(decimal).toLocaleString('fa-IR', { minimumIntegerDigits: 2, useGrouping: false })}`;
}

export function gibWords(bytes: string): string {
  const { negative, whole, decimal } = gibParts(bytes);
  const prefix = negative ? 'منفی ' : '';
  if (decimal === 0n) return prefix + persianIntegerWords(whole);
  if (decimal === 50n)
    return (
      prefix + (whole === 0n ? 'نیم' : persianIntegerWords(whole) + ' و نیم')
    );
  const tenths = decimal % 10n === 0n;
  const fraction = persianIntegerWords(tenths ? decimal / 10n : decimal);
  return (
    prefix +
    (whole ? persianIntegerWords(whole) + ' و ' : '') +
    fraction +
    (tenths ? ' دهم' : ' صدم')
  );
}

export function telegramDate(day: string): string {
  const [year, month, date] = formatJalaliDate(parseJalaliDate(day)).split('-');
  // Isolate each numeric date from surrounding RTL text and range labels.
  return (
    '\u2066' +
    [date, month, year]
      .join('/')
      .replace(/\d/g, (digit) => '۰۱۲۳۴۵۶۷۸۹'[Number(digit)]!) +
    '\u2069'
  );
}

const jalaliMonths = [
  'فروردین',
  'اردیبهشت',
  'خرداد',
  'تیر',
  'مرداد',
  'شهریور',
  'مهر',
  'آبان',
  'آذر',
  'دی',
  'بهمن',
  'اسفند',
];

function dayOrdinal(day: number): string {
  if (day === 1) return 'اول';
  if (day === 3) return 'سوم';
  if (day === 30) return 'سی‌ام';
  if (day === 23) return 'بیست و سوم';
  return persianIntegerWords(BigInt(day)) + 'م';
}

export function telegramDateWords(value: string): string {
  const { year, month, day } = parseJalaliDate(value);
  return `${dayOrdinal(day)} ${jalaliMonths[month - 1]} ${year.toLocaleString('fa-IR', { useGrouping: false })}`;
}

export type Breakdown = { bytes: string; count: number }[];

export function renderTelegramReport(input: {
  adminName: string;
  systemName?: string;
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
        `📦 ${gib(bytes)} گیگابایت: ${toman(String(count))} عدد`,
    );
  const dateWords =
    input.startDay === input.endDay
      ? telegramDateWords(input.startDay)
      : `${telegramDateWords(input.startDay)} تا ${telegramDateWords(input.endDay)}`;
  const content = [
    `📊 <b>گزارش ${titles[input.period]} ${safeText(input.systemName || DEFAULT_SYSTEM_NAME)}</b>`,
    '',
    `👤 مدیر: <b>${safeText(input.adminName === 'ALL_ADMINS' ? 'همه مدیران' : input.adminName)}</b>`,
    '',
    `📅 بازه: ${input.startDay === input.endDay ? telegramDate(input.startDay) : `${telegramDate(input.startDay)} تا ${telegramDate(input.endDay)}`}`,
    '',
    dateWords,
    '',
    `📦 حجم کل: <b>${gib(input.soldBytes)} گیگابایت</b>`,
    `(${gibWords(input.soldBytes)} گیگابایت)`,
    '',
    `💰 مبلغ کل: <b>${toman(input.totalToman)} تومان</b>`,
    `(${persianIntegerWords(BigInt(input.totalToman))} تومان)`,
    '',
    '📋 تعداد بسته‌های ثبت‌شده:',
    ...(lines.length ? lines : ['📦 بدون فروش']),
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
