import { describe, expect, it } from 'vitest';
import {
  completePeriodBounds,
  gib,
  gibWords,
  jalaliSpanDays,
  parseTelegramClock,
  persianIntegerWords,
  previousJalaliDay,
  renderTelegramReport,
  reportHash,
  telegramDate,
  telegramTargets,
} from '../../apps/api/src/owner/application/telegram-report.js';

describe('Telegram report routing and immutable message contract', () => {
  it('uses manual override, then upstream, then management fallback', () => {
    expect(telegramTargets('12345', '67890', '-100002', true)).toEqual([
      { role: 'ADMIN', chatId: '67890' },
      { role: 'LOG', chatId: '-100002' },
    ]);
    expect(telegramTargets('12345', null, '-100002', false)).toEqual([
      { role: 'ADMIN', chatId: '12345' },
    ]);
    expect(telegramTargets(null, null, '-100002', true)).toEqual([
      { role: 'LOG', chatId: '-100002' },
    ]);
    expect(telegramTargets(null, '-100002', '-100002', true)).toEqual([
      { role: 'ADMIN', chatId: '-100002' },
    ]);
    expect(telegramTargets(null, null, null, true)).toEqual([]);
  });

  it('renders Toman, GiB and per-volume counts without any CSV', () => {
    const body = renderTelegramReport({
      adminName: '<Ali & Co>',
      period: 'day',
      startDay: '1405-09-10',
      endDay: '1405-09-10',
      totalToman: '2400000',
      soldBytes: String(250n * 1073741824n),
      breakdown: [
        { bytes: String(100n * 1073741824n), count: 2 },
        { bytes: String(50n * 1073741824n), count: 1 },
      ],
    });
    expect(body).toContain('&lt;Ali &amp; Co&gt;');
    expect(body).toContain('تومان');
    expect(body).toContain('گیگابایت');
    expect(body).toContain('عدد');
    expect(body).not.toContain('CSV');
    expect(reportHash(body)).toMatch(/^[a-f0-9]{64}$/);
    expect(reportHash(body)).toBe(reportHash(body));
  });

  it('supports fractional GiB and exact byte-preserving display', () => {
    expect(gib(String(1073741824n))).toBe('۱');
    expect(gib(String(1073741824n / 2n))).toContain('۵۰');
    expect(gib(String(0n))).toBe('۰');
  });
});

describe('Telegram uses only the tested Fair calendar', () => {
  it('handles leap Esfand and Shahrivar 31 correctly', () => {
    expect(completePeriodBounds('1403-12-30', 'month', 'SATURDAY')).toEqual({
      start: '1403-12-01',
      end: '1403-12-30',
    });
    expect(completePeriodBounds('1404-12-29', 'month', 'SATURDAY')).toEqual({
      start: '1404-12-01',
      end: '1404-12-29',
    });
    expect(completePeriodBounds('1405-06-31', 'month', 'SATURDAY')).toEqual({
      start: '1405-06-01',
      end: '1405-06-31',
    });
    expect(jalaliSpanDays('1405-06-01', '1405-06-31')).toBe(31);
    expect(previousJalaliDay('1404-01-01')).toBe('1403-12-30');
    expect(previousJalaliDay('1405-01-01')).toBe('1404-12-29');
    expect(() =>
      completePeriodBounds('1404-12-30', 'month', 'SATURDAY'),
    ).toThrow();
  });

  it('rejects invalid local scheduler clock', () => {
    expect(parseTelegramClock('23:50')).toEqual({ hour: 23, minute: 50 });
    for (const bad of ['24:00', '23:60', '1:20', '00:99', '15:00Z'])
      expect(() => parseTelegramClock(bad)).toThrow('INVALID_TELEGRAM_CLOCK');
  });
});

describe('Persian presentation and number words', () => {
  it.each([
    [0n, 'صفر'],
    [11n, 'یازده'],
    [19n, 'نوزده'],
    [100n, 'صد'],
    [101n, 'صد و یک'],
    [999n, 'نهصد و نود و نه'],
    [1000n, 'یک هزار'],
    [1000001n, 'یک میلیون و یک'],
    [53249000n, 'پنجاه و سه میلیون و دویست و چهل و نه هزار'],
    [1000000000n, 'یک میلیارد'],
    [10000000000n, 'ده میلیارد'],
    [-150n, 'منفی صد و پنجاه'],
  ])('spells %s correctly', (number, words) => {
    expect(persianIntegerWords(number)).toBe(words);
  });

  it('round-trips every small number and samples the full zero to ten billion range', () => {
    const vocabulary = new Map<string, bigint>();
    for (const [words, values] of [
      [
        'صفر یک دو سه چهار پنج شش هفت هشت نه ده یازده دوازده سیزده چهارده پانزده شانزده هفده هجده نوزده',
        1,
      ],
      ['بیست سی چهل پنجاه شصت هفتاد هشتاد نود', 10],
      ['صد دویست سیصد چهارصد پانصد ششصد هفتصد هشتصد نهصد', 100],
    ] as const) {
      const first = values === 1 ? 0 : values === 10 ? 20 : 100;
      words.split(' ').forEach((word, i) => {
        vocabulary.set(word, BigInt(first + i * values));
      });
    }
    const units = new Map<string, bigint>([
      ['هزار', 1000n],
      ['میلیون', 1000000n],
      ['میلیارد', 1000000000n],
    ]);
    function decode(text: string): bigint {
      let total = 0n;
      let part = 0n;
      for (const token of text.split(' ')) {
        if (token === 'و') continue;
        const unit = units.get(token);
        if (unit !== undefined) {
          total += part * unit;
          part = 0n;
        } else {
          const value = vocabulary.get(token);
          if (value === undefined) throw new Error('Unknown number word');
          part += value;
        }
      }
      return total + part;
    }
    for (let n = 0n; n <= 10000n; n++)
      expect(decode(persianIntegerWords(n))).toBe(n);
    const max = 10000000000n;
    for (const scale of [1000n, 1000000n, 1000000000n]) {
      for (let group = 1n; group * scale <= max && group < 1000n; group++) {
        const base = group * scale;
        for (const delta of [-1n, 0n, 1n]) {
          const n = base + delta;
          if (n <= max) expect(decode(persianIntegerWords(n))).toBe(n);
        }
      }
    }
    let seed = 42n;
    for (let i = 0; i < 10000; i++) {
      seed = (seed * 1664525n + 1013904223n) % (max + 1n);
      expect(decode(persianIntegerWords(seed))).toBe(seed);
    }
  });

  it('keeps fractional volume words consistent with displayed decimal precision', () => {
    const bytes = 26624n * 1073741824n + 536870912n;
    expect(gib(String(bytes))).toBe('۲۶٬۶۲۴٫۵۰');
    expect(gibWords(String(bytes))).toBe(
      'بیست و شش هزار و ششصد و بیست و چهار و نیم',
    );
    expect(gibWords('0')).toBe('صفر');
    expect(gibWords('536870912')).toBe('نیم');
    expect(gibWords('268435456')).toBe('بیست و پنج صدم');
  });

  it('displays Persian dates day/month/year and safe customizable branding', () => {
    expect(telegramDate('1405-09-11')).toBe('\u200e۱۱/۰۹/۱۴۰۵\u200e');
    expect(telegramDate('1403-12-30')).toBe('\u200e۳۰/۱۲/۱۴۰۳\u200e');
    const report = renderTelegramReport({
      adminName: 'Fair',
      systemName: 'نام <آزمایشی>',
      period: 'day',
      startDay: '1405-09-11',
      endDay: '1405-09-11',
      totalToman: '53249000',
      soldBytes: String(26624n * 1073741824n + 536870912n),
      breakdown: [{ bytes: String(50n * 1073741824n), count: 334 }],
    });
    expect(report).toContain('گزارش روزانه نام &lt;آزمایشی&gt;');
    expect(report).toContain('مدیر: <b>Fair</b>');
    expect(report).toContain('۵۳٬۲۴۹٬۰۰۰ تومان');
    expect(report).toContain(
      'پنجاه و سه میلیون و دویست و چهل و نه هزار تومان',
    );
    expect(report).toContain('📦 ۵۰ گیگابایت: ۳۳۴ عدد');
    expect(report).not.toContain('•');
  });
});
