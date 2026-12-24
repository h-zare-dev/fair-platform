import { execFile } from 'node:child_process';
import type { DataSource } from 'typeorm';
import {
  gib,
  type Breakdown,
  type TelegramPeriod,
} from '../application/telegram-report.js';

type Charge = {
  username: string;
  created: boolean;
  occurred: Date;
  bytes: string;
  amount: string;
};
type Statement = {
  admin: string;
  period: TelegramPeriod;
  start_day: string;
  end_day: string;
  sold: string;
  total: string;
  breakdown: Breakdown;
};

export async function readDetails(db: DataSource, id: string, chatId: string) {
  const [report] = await db.query<(Statement & { owner: string })[]>(
    `SELECT r.billing_admin_id::text AS owner,coalesce(a.username,r.billing_admin_id::text) AS admin,
      r.period,r.start_day,r.end_day,r.sold_bytes::text AS sold,r.amount_toman::text AS total,
      r.package_breakdown AS breakdown
     FROM fair_telegram_reports r LEFT JOIN fair_telegram_recipients a
       USING(source_instance_id,billing_admin_id)
     WHERE r.id=$1 AND r.source_instance_id='primary' AND r.billing_admin_id<>0
       AND NOT a.disabled AND coalesce(a.manual_chat_id,a.synced_chat_id)=$2::bigint`,
    [id, chatId],
  );
  if (!report) throw new Error('DETAIL_REPORT_MISSING');
  // One representative event per paid review, even for an update/reset pair.
  const rows = await db.query<Charge[]>(
    `WITH days AS (
       SELECT id FROM fair_shadow_days WHERE source_instance_id='primary'
         AND billing_admin_id=$1 AND local_day BETWEEN $2 AND $3
     ), charges AS (
       SELECT i.event_id,i.data_limit_bytes AS bytes,i.amount_toman AS amount
       FROM days d JOIN fair_shadow_items i ON i.day_id=d.id WHERE i.amount_toman IS NOT NULL
       UNION ALL
       SELECT (SELECT e.id FROM fair_shadow_review_events v JOIN pasarguard_events e ON e.id=v.event_id
               WHERE v.review_id=r.id AND e.source_instance_id='primary' AND e.billing_admin_id=$1
               ORDER BY CASE e.action WHEN 'user_created' THEN 0 WHEN 'user_updated' THEN 1 ELSE 2 END,
                        e.source_enqueued_at,e.id LIMIT 1),r.package_bytes,r.amount_toman
       FROM days d JOIN fair_shadow_reviews r ON r.day_id=d.id WHERE r.amount_toman>0
     ) SELECT e.username,e.action='user_created' AS created,e.source_enqueued_at AS occurred,
              c.bytes::text,c.amount::text
       FROM charges c JOIN pasarguard_events e ON e.id=c.event_id
       WHERE e.source_instance_id='primary' AND e.billing_admin_id=$1
       ORDER BY e.source_enqueued_at,e.id`,
    [report.owner, report.start_day, report.end_day],
  );
  return detailPages(report, rows);
}

const fa = (value: string) =>
  value.replace(/\d/g, (d) => String.fromCharCode(1776 + Number(d)));
const clock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Tehran',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});
const date = new Intl.DateTimeFormat('en-US-u-ca-persian-nu-latn', {
  timeZone: 'Asia/Tehran',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
function day(value: Date) {
  const parts = date.formatToParts(value);
  return fa(
    ['year', 'month', 'day']
      .map((k) => parts.find((p) => p.type === k)?.value)
      .join('/'),
  );
}
function clean(name: string) {
  return name.replace(/[\p{Cc}\p{Bidi_Control}\u2028\u2029]/gu, ' ');
}

export function detailPages(report: Statement, rows: Charge[]) {
  const expected = new Map(report.breakdown.map((b) => [b.bytes, b.count]));
  let sold = 0n,
    total = 0n,
    created = 0n,
    count = 0;
  for (const row of rows) {
    if (
      !row.username ||
      !(row.occurred instanceof Date) ||
      !expected.get(row.bytes)
    )
      throw new Error('DETAIL_MISMATCH');
    expected.set(row.bytes, (expected.get(row.bytes) ?? 0) - 1);
    sold += BigInt(row.bytes);
    total += BigInt(row.amount);
    if (row.created) {
      created += BigInt(row.bytes);
      count++;
    }
  }
  if (
    [...expected.values()].some((n) => n !== 0) ||
    sold !== BigInt(report.sold) ||
    total !== BigInt(report.total)
  )
    throw new Error('DETAIL_MISMATCH');
  const pdf = report.period === 'month' || rows.length > 100;
  const size = Math.ceil(rows.length / 25);
  const title = { day: 'روزانه', week: 'هفتگی', month: 'ماهانه' }[
    report.period
  ];
  const range = fa(
    (report.start_day === report.end_day
      ? report.start_day
      : 'از ' + report.start_day + '   تا   ' + report.end_day
    ).replaceAll('-', '/'),
  );
  const pages = Array.from({ length: size }, (_, i) => {
    const items = rows.slice(i * 25, i * 25 + 25);
    const subtotal = items.reduce((sum, r) => sum + BigInt(r.bytes), 0n);
    const last = i === size - 1;
    return (
      [
        [
          String(items.length),
          'ریز فروش ' + title,
          clean(report.admin),
          range,
          fa(`صفحه ${i + 1} از ${size}`),
        ],
        ...items.map((r, j) => [
          gib(r.bytes),
          r.created ? 'ساخت' : 'تمدید',
          clean(r.username),
          fa(clock.format(r.occurred)),
          day(r.occurred),
          fa(String(i * 25 + j + 1)),
        ]),
        [
          'جمع صفحه   ' + gib(String(subtotal)) + ' گیگابایت',
          last
            ? fa(
                `ساخت   ${count} مورد   (${gib(String(created))} گیگ)       تمدید   ${rows.length - count} مورد   (${gib(String(sold - created))} گیگ)`,
              )
            : ' ',
          last
            ? `جمع کل   ${gib(report.sold)} گیگابایت      •      ${total.toLocaleString('fa-IR')} تومان`
            : ' ',
        ],
      ]
        .map((fields) => fields.join('\t'))
        .join('\n') + '\n'
    );
  });
  return { pdf, pages };
}

// Only the fixed renderer receives account data, on stdin. Never expose stderr or write temporary files.
function render(pdf: boolean, input: string) {
  return new Promise<Blob>((resolve, reject) => {
    const fail = () => reject(new Error('DETAIL_RENDER_FAILED'));
    const child = execFile(
      '/usr/local/bin/fair-statement',
      [pdf ? 'pdf' : 'png'],
      { encoding: 'buffer', timeout: 30000, maxBuffer: 45 * 1024 * 1024 },
      (error, data) => {
        if (error || !data.length) return fail();
        resolve(
          new Blob([new Uint8Array(data)], {
            type: pdf ? 'application/pdf' : 'image/png',
          }),
        );
      },
    );
    child.stdin?.on('error', fail);
    child.stdin?.end(input);
  });
}

export async function renderDetails(details: ReturnType<typeof detailPages>) {
  if (details.pdf) return [await render(true, details.pages.join(''))];
  const files: Blob[] = [];
  for (const page of details.pages) files.push(await render(false, page));
  return files;
}

// Telegram limits media captions after HTML entity parsing. Statements use only bold tags.
function visibleText(html: string) {
  return html
    .replace(/<\/?b>/g, '')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&amp;', '&');
}
export function prepareStatement(
  body: string,
  details: ReturnType<typeof detailPages>,
) {
  const plain = visibleText(body);
  if (Array.from(plain).length <= 1024) return { ...details, caption: body };
  // Keep whole HTML paragraphs and include the entire statement in the same document.
  let caption = 'متن کامل گزارش در فایل پیوست است.';
  const prefix = body.split('\n\n📋')[0];
  if (
    prefix &&
    prefix !== body &&
    Array.from(visibleText(prefix)).length <= 980
  )
    caption = prefix + '\n\n' + caption;
  const lines = plain
    .split('\n')
    .map(clean)
    .filter((line) => line.trim());
  const summary: string[] = [];
  for (let i = 0; i < lines.length; i += 25) {
    const part = lines.slice(i, i + 25);
    summary.push(
      [part.length, 'صورت‌حساب', ' ', ' ', 'summary'].join('\t') +
        '\n' +
        part.join('\n') +
        '\n',
    );
  }
  return { caption, pdf: true, pages: [...summary, ...details.pages] };
}
