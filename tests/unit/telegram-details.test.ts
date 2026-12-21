import { expect, it, vi } from 'vitest';
import { detailPages } from '../../apps/api/dist/owner/infrastructure/telegram-details.js';
import { TelegramBotClient } from '../../apps/api/dist/owner/infrastructure/telegram-client.js';

function sample(n: number, period: 'day' | 'week' | 'month' = 'week') {
  const bytes = '53687091200';
  const report = {
    period,
    admin: 'synthetic',
    start_day: '1405-09-26',
    end_day: '1405-09-26',
    breakdown: [{ bytes, count: n }],
    sold: String(Number(bytes) * n),
    total: String(100000 * n),
  };
  const rows = Array.from({ length: n }, (_, i) => ({
    username: 'account_' + i,
    created: i === 0,
    bytes,
    amount: '100000',
    occurred: new Date('2026-12-16T20:31:02Z'),
  }));
  return { report, rows };
}
it('paginates 25 rows, keeps the full account, and uses the Tehran date across midnight', () => {
  const { report, rows } = sample(100);
  const { pdf, pages } = detailPages(report, rows);
  expect(pdf).toBe(false);
  expect(pages).toHaveLength(4);
  expect(pages[0]).toContain('۵۰\tساخت\taccount_0\t۰۰:۰۱:۰۲\t۱۴۰۵/۰۹/۲۶\t۱');
  expect(pages[0]).not.toContain('account_25');
  expect(pages[1]).toContain('تمدید\taccount_25');
  expect(pages[3]).toContain('account_99');
  expect(pages[3]).toContain('۱۰٬۰۰۰٬۰۰۰ تومان');
});
it('uses one PDF for monthly or over 100 sales and rejects stale totals and missing evidence', () => {
  for (const data of [sample(1, 'month'), sample(101, 'day')]) {
    expect(detailPages(data.report, data.rows).pdf).toBe(true);
    expect(() =>
      detailPages({ ...data.report, total: '0' }, data.rows),
    ).toThrow('DETAIL_MISMATCH');
    expect(() => detailPages(data.report, [])).toThrow('DETAIL_MISMATCH');
  }
});
it('keeps the HTML send intact and replies with a photo, album or document without captions', async () => {
  const http = vi
    .fn<typeof fetch>()
    .mockImplementation(() =>
      Promise.resolve(Response.json({ ok: true, result: { message_id: 82 } })),
    );
  const bot = new TelegramBotClient('fixture', http, () =>
    Promise.resolve('123456:' + 'x'.repeat(24)),
  );
  const text = '📊 <b>گزارش</b>\n\nمتن';
  const id = await bot.send('-42', text);
  expect(http.mock.calls[0]?.[1]?.body).toBe(
    JSON.stringify({
      chat_id: '-42',
      text,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
    }),
  );
  const photo = new Blob(['fixture'], { type: 'image/png' });
  for (const [method, files] of [
    ['sendPhoto', [photo]],
    ['sendMediaGroup', [photo, photo]],
    ['sendDocument', [new Blob(['fixture'], { type: 'application/pdf' })]],
  ] as const) {
    await bot.sendDetails('-42', id, [...files]);
    const call = http.mock.calls.at(-1);
    expect(call?.[0]).toEqual(expect.stringContaining('/' + method));
    const form = call?.[1]?.body as FormData;
    expect(form.get('chat_id')).toBe('-42');
    expect(form.get('reply_parameters')).toBe(
      '{"message_id":82,"allow_sending_without_reply":false}',
    );
    expect(form.has('caption')).toBe(false);
    expect(
      form.has(
        method === 'sendPhoto'
          ? 'photo'
          : method === 'sendMediaGroup'
            ? 'media'
            : 'document',
      ),
    ).toBe(true);
  }
});
