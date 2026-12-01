import { describe, expect, it } from 'vitest';
import {
  completePeriodBounds,
  gib,
  jalaliSpanDays,
  parseTelegramClock,
  previousJalaliDay,
  renderTelegramReport,
  reportHash,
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
