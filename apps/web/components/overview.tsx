'use client';
import { useEffect, useState } from 'react';
import { OwnerHeader } from './owner-header';
import { endpoint, useBadges } from './badges';
import { Icon } from './icon';
import { formatGiB, formatInteger as fmt } from '../lib/traffic';
import {
  growth,
  summarizePeriod,
  type PeriodData as Data,
} from '../lib/dashboard-period';
type Summary = ReturnType<typeof summarizePeriod>;
const ranges: Record<string, string> = {
  'day-0': 'امروز',
  'day-1': 'دیروز',
  'week-0': 'این هفته',
  'week-1': 'هفته گذشته',
  'week-2': 'دو هفته پیش',
  'week-3': 'سه هفته پیش',
  'month-0': 'این ماه',
  'month-1': 'ماه گذشته',
  'month-2': 'دو ماه پیش',
};
const months =
  'فروردین اردیبهشت خرداد تیر مرداد شهریور مهر آبان آذر دی بهمن اسفند'.split(
    ' ',
  );
const units: Record<string, string> = {
  day: 'روز',
  week: 'هفته',
  month: 'ماه',
};
function Change({
  value,
  prior,
}: {
  value: bigint;
  prior: bigint | undefined;
}) {
  const change = growth(value, prior);
  if (!change)
    return <small title="دورهٔ قبل ناقص است یا مبنای مثبت ندارد">—</small>;
  const text =
    change.percent === 0 && change.direction !== 'flat'
      ? 'کمتر از ۰٫۱'
      : change.percent.toLocaleString('fa-IR');
  return (
    <b className="v-change" data-direction={change.direction}>
      {change.direction === 'up'
        ? '↑'
        : change.direction === 'down'
          ? '↓'
          : '='}{' '}
      {text}٪
    </b>
  );
}
const date = (s: string) =>
  s.replaceAll('-', '/').replace(/\d/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]);
const ratio = (n: bigint, total: bigint) =>
  total ? Number((n * 10000n) / total) / 100 : 0;
function Trend({ data, summary }: { data: Data; summary: Summary }) {
  const [volume, set] = useState(false);
  const [compare, toggle] = useState(false);
  const [index, focus] = useState<number | null>(null);
  const field = volume ? 'bytes' : 'amount';
  const format = (value: bigint | undefined) =>
    value === undefined
      ? 'بدون داده'
      : volume
        ? formatGiB(String(value))
        : fmt(value) + ' تومان';
  const series = (dates: string[], rows: Summary['current']['days']) =>
    dates.map((day) => rows.find((d) => d.day === day)?.[field]);
  const values = series(data.days, summary.current.days);
  const prior = compare
    ? series(data.comparisonDays, summary.previous.days)
    : [];
  const length = Math.max(values.length, prior.length);
  const top = [...values, ...prior].reduce<bigint>(
    (a, b) => (b !== undefined && b > a ? b : a),
    1n,
  );
  const cursor = Math.min(
    length - 1,
    Math.max(0, index ?? data.days.indexOf(summary.current.days.at(-1)!.day)),
  );
  const x = (i: number) => (length === 1 ? 300 : (i * 600) / (length - 1));
  const y = (v: bigint) => 152 - ratio(v, top) * 1.38;
  function line(points: (bigint | undefined)[], past: boolean) {
    const color = past ? 'var(--muted)' : 'currentColor';
    const path = points
      .map((v, i) =>
        v === undefined
          ? ''
          : (points[i - 1] === undefined ? 'M' : 'L') + x(i) + ',' + y(v),
      )
      .join(' ');
    return (
      <g>
        {!past && points.length > 1 && !points.includes(undefined) && (
          <path d={path + ' V155 H0 Z'} fill="url(#tint)" />
        )}
        <path
          d={path}
          fill="none"
          stroke={color}
          strokeDasharray={past ? '6 5' : undefined}
          strokeWidth={past ? 2 : 3}
          vectorEffect="non-scaling-stroke"
        />
        {points.map((v, i) =>
          v !== undefined &&
          (length < 16 ||
            i === cursor ||
            points[i - 1] === undefined ||
            points[i + 1] === undefined) ? (
            <circle
              key={i}
              cx={x(i)}
              cy={y(v)}
              r={i === cursor ? 5 : 3}
              fill="var(--surface)"
              stroke={color}
              strokeWidth="2"
            />
          ) : null,
        )}
      </g>
    );
  }
  return (
    <section className="v-box">
      <div className="v-head">
        <h2>روند فروش</h2>
        <div className="v-tabs">
          {['تومان', 'حجم'].map((t, i) => (
            <button
              key={t}
              aria-pressed={volume === !!i}
              className={volume !== !!i ? 'secondary' : ''}
              onClick={() => set(!!i)}
            >
              {t}
            </button>
          ))}
        </div>
      </div>
      <div className="v-read v-head">
        <div>
          {data.days[cursor] ? date(data.days[cursor]) : 'خارج از بازه'} ·{' '}
          <b>{format(values[cursor])}</b>
        </div>
        <label className="v-compare">
          <input
            type="checkbox"
            checked={compare}
            disabled={!summary.previous.days.length}
            onChange={(e) => {
              toggle(e.target.checked);
              focus(null);
            }}
          />
          مقایسه با دوره قبل
        </label>
      </div>
      {compare && (
        <div className="v-prior">
          ┄ دوره قبل ·{' '}
          {data.comparisonDays[cursor]
            ? date(data.comparisonDays[cursor])
            : 'خارج از بازه'}{' '}
          · {format(prior[cursor])}{' '}
          {values[cursor] !== undefined && (
            <Change value={values[cursor]} prior={prior[cursor]} />
          )}
        </div>
      )}
      <div
        dir="ltr"
        className="v-chart"
        onPointerLeave={() => focus(null)}
        onPointerMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          focus(
            Math.round(((e.clientX - box.left) / box.width) * (length - 1)),
          );
        }}
      >
        <svg
          role="img"
          aria-label={
            compare
              ? 'فروش این دوره و دوره قبل با خط‌چین'
              : 'فروش روزهای ثبت‌شده'
          }
          viewBox="0 0 600 160"
          preserveAspectRatio="none"
        >
          <defs>
            <linearGradient id="tint" x2="0" y2="1">
              <stop stopColor="currentColor" stopOpacity=".35" />
              <stop offset="1" stopColor="currentColor" stopOpacity=".02" />
            </linearGradient>
          </defs>
          {[14, 60, 106, 152].map((y) => (
            <path
              key={y}
              d={'M0 ' + y + 'h600'}
              stroke="var(--line)"
              strokeDasharray="4 5"
            />
          ))}
          {compare && line(prior, true)}
          {line(values, false)}
        </svg>
        <div className="v-head">
          {data.days.map((d, i) =>
            i % Math.ceil(length / 5) === 0 ? (
              <small key={d}>{date(d.slice(5))}</small>
            ) : null,
          )}
        </div>
        <input
          aria-label="مرور روزهای نمودار"
          type="range"
          min="0"
          max={length - 1}
          disabled={length === 1}
          value={cursor}
          onChange={(e) => focus(+e.target.value)}
        />
      </div>
    </section>
  );
}
function Charts({ data, summary }: { data: Data; summary: Summary }) {
  const s = summary.current;
  const previous = new Map(
    summary.previous.managers.map((m) => [m.id, m.amount]),
  );
  const [page, set] = useState(0);

  const parts = [
    ['ایجاد حساب', s.created],
    ['تمدید', s.renewed],
    ['افزایش حجم و سایر', s.other],
  ] as const;
  const pages = Math.ceil(s.managers.length / 5);
  return (
    <>
      <div className="v-charts">
        <Trend data={data} summary={summary} />
        <section className="v-box">
          <h2>درآمد به تفکیک نوع فروش</h2>
          <div className="v-donut">
            <svg viewBox="0 0 120 120" aria-hidden="true">
              <circle cx="60" cy="60" r="52" stroke="var(--line)" />
              {parts.map(([title, n], i) => (
                <circle
                  key={title}
                  cx="60"
                  cy="60"
                  r="52"
                  pathLength="100"
                  stroke={['var(--accent)', '#859fff', '#d59a32'][i]}
                  strokeDasharray={ratio(n, s.amount) + ' 100'}
                  strokeDashoffset={
                    -ratio(
                      i === 0
                        ? 0n
                        : i === 1
                          ? s.created
                          : s.created + s.renewed,
                      s.amount,
                    )
                  }
                />
              ))}
            </svg>
            <strong>
              {fmt(s.amount)}
              <small>تومان</small>
            </strong>
          </div>
          {parts.map(([title, n], i) =>
            i === 2 && !n ? null : (
              <div className="v-part" key={title}>
                <span>{title}</span>
                <b>{fmt(n)}</b>
                <small>{ratio(n, s.amount).toLocaleString('fa-IR')}٪</small>
              </div>
            ),
          )}
        </section>
      </div>
      <section className="v-box">
        <div className="v-head">
          <h2>عملکرد مدیران</h2>
          <a
            href={'/reports?from=' + data.from + '&to=' + data.to}
            className="v-link"
          >
            <Icon name="reports" />
            همه مدیران
          </a>
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                {[
                  'رتبه',
                  'مدیر',
                  'درآمد (تومان) ↓',
                  'تغییر درآمد',
                  'حجم تأییدشده',
                  'ابهام باز در بازه',
                  'جزئیات',
                ].map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {s.managers.slice(page * 5, page * 5 + 5).map((m, i) => (
                <tr key={m.id}>
                  <td>{fmt(String(page * 5 + i + 1))}</td>
                  <td>
                    <bdi>{m.name}</bdi>
                  </td>
                  <td>{fmt(m.amount)}</td>
                  <td>
                    <Change
                      value={m.amount}
                      prior={
                        summary.comparable ? previous.get(m.id) : undefined
                      }
                    />
                  </td>
                  <td>{formatGiB(String(m.bytes))}</td>
                  <td>
                    <b className={m.pending ? 'warning-count' : 'badge'}>
                      {m.pending ? fmt(String(m.pending)) : 'بدون ابهام'}
                    </b>
                  </td>
                  <td>
                    <a
                      className="v-link"
                      href={
                        '/reports?view=transactions&admin=' +
                        m.id +
                        '&from=' +
                        data.from +
                        '&to=' +
                        data.to
                      }
                    >
                      <Icon name="reports" />
                      ریز گزارش
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="v-pager">
          <button
            className="secondary"
            disabled={!page}
            onClick={() => set(page - 1)}
          >
            قبلی
          </button>
          {fmt(String(page + 1))} از {fmt(String(pages))}
          <button
            className="secondary"
            disabled={page + 1 >= pages}
            onClick={() => set(page + 1)}
          >
            بعدی
          </button>
        </div>
      </section>
    </>
  );
}
export function Overview() {
  const [range, set] = useState('week-0');
  const [unit = 'week', back] = range.split('-');
  const offset = Number(back);
  const query = unit + '&offset=' + offset;
  const [retry, reload] = useState(0);
  const [result, save] = useState<{
    key: string;
    data: Data | null;
    error?: boolean;
  }>();
  const counts = useBadges();
  const key = range + '-' + retry;
  useEffect(() => {
    const abort = new AbortController();
    void fetch(endpoint + query, { cache: 'no-store', signal: abort.signal })
      .then(async (r) => {
        if (r.status === 401) location.assign('/login');
        if (!r.ok) throw Error();
        const { data } = (await r.json()) as { data: Data | null };
        if (!abort.signal.aborted) save({ key, data });
      })
      .catch(() => {
        if (!abort.signal.aborted) save({ key, error: true, data: null });
      });
    return () => abort.abort();
  }, [query, key]);
  const ready = result?.key === key;
  const data = ready ? result.data : null;
  const summary = data ? summarizePeriod(data) : null;
  const totals = summary?.current.days.length ? summary.current : null;
  const prior = summary?.comparable ? summary.previous : null;
  const status =
    data && summary
      ? [
          data.waiting ? 'امروز در انتظار محاسبه شبانه' : '',
          !summary.complete ? 'پوشش روزها ناقص است' : '',
          summary.pending
            ? 'دارای ' + fmt(summary.pending) + ' ابهام در بازه'
            : '',
          !data.waiting && summary.complete && !summary.pending
            ? 'محاسبه روزهای بازه انجام شده'
            : '',
        ]
          .filter(Boolean)
          .join(' · ')
      : '';
  return (
    <>
      <OwnerHeader active="dashboard" counts={counts} />
      <main className="dashboard v-home">
        <div className="v-head">
          <h1>داشبورد</h1>
          <div className="stage" data-staging-billing-mode="no-live-billing">
            حسابداری سایه · بدون دریافت وجه واقعی
          </div>
        </div>
        <div className="v-period">
          <button
            className="secondary"
            disabled={offset >= 1200}
            onClick={() => set(unit + '-' + (offset + 1))}
          >
            دوره قبلی
          </button>
          <label>
            <Icon name="calendar" />
            <select
              aria-label="بازه فروش"
              value={range}
              onChange={(e) => set(e.target.value)}
            >
              {!ranges[range] && (
                <option value={range}>
                  {fmt(offset)} {units[unit]} پیش
                </option>
              )}
              {Object.entries(ranges).map(([v, t]) => (
                <option key={v} value={v}>
                  {t}
                </option>
              ))}
            </select>
          </label>
          <button
            className="secondary"
            disabled={offset === 0}
            onClick={() => set(unit + '-' + (offset - 1))}
          >
            دوره بعدی
          </button>
          {data && (
            <span>
              {unit === 'month' && (
                <b>
                  {months[Number(data.from.slice(5, 7)) - 1]}{' '}
                  {date(data.from.slice(0, 4))} ·{' '}
                </b>
              )}
              {date(data.from)}
              {data.to !== data.from ? ' تا ' + date(data.to) : ''}
            </span>
          )}
          {data && (
            <small className="v-period-status" role="status">
              {status}
            </small>
          )}
        </div>
        {data && summary && totals && (
          <div className="v-coverage">
            <span>
              {fmt(totals.days.length)} روز ثبت‌شده · تا{' '}
              {date(totals.days.at(-1)!.day)}
            </span>
            <span>
              {prior
                ? 'مقایسه با ' +
                  date(data.comparisonDays[0]!) +
                  (data.comparisonDays.length > 1
                    ? ' تا ' + date(data.comparisonDays.at(-1)!)
                    : '') +
                  (summary.priorPending ? ' · دوره قبل دارای ابهام است' : '')
                : 'دادهٔ کافی برای مقایسهٔ کامل موجود نیست'}
            </span>
          </div>
        )}
        <div className="v-cards">
          <section>
            <span>
              <Icon name="money" />
              درآمد تأییدشده
            </span>
            <strong>{totals ? fmt(totals.amount) : '—'}</strong>تومان{' '}
            {totals && <Change value={totals.amount} prior={prior?.amount} />}
            {summary?.average != null && (
              <small className="v-average">
                میانگین روزهای ثبت‌شده · {fmt(summary.average)} تومان
              </small>
            )}
          </section>
          <section>
            <span>
              <Icon name="volume" />
              حجم فروش
            </span>
            <strong>
              {totals
                ? formatGiB(String(totals.bytes)).replace(' گیگابایت', '')
                : '—'}
            </strong>
            گیگابایت{' '}
            {totals && <Change value={totals.bytes} prior={prior?.bytes} />}
          </section>
          <a href="/accounting/ambiguities">
            <span>
              <Icon name="ambiguities" />
              ابهامات باز
            </span>
            <strong>{fmt(counts.ambiguities ?? '—')}</strong>بررسی ابهامات ←
          </a>
          <a href="/events?issues=open#issues">
            <span>
              <Icon name="error" />
              خطاهای باز
            </span>
            <strong>{fmt(counts.issues ?? '—')}</strong>مشاهده خطاها ←
          </a>
        </div>
        {!ready ? (
          <p role="status">در حال دریافت اطلاعات…</p>
        ) : result.error ? (
          <p role="alert">
            دریافت فروش ناموفق بود.{' '}
            <button onClick={() => reload(retry + 1)}>تلاش دوباره</button>
          </p>
        ) : data && totals && summary ? (
          <Charts key={key} data={data} summary={summary} />
        ) : (
          <p className="empty">
            {data?.waiting && !data.days.length
              ? 'پس از بستن حساب امشب، فروش این بازه نمایش داده می‌شود.'
              : 'برای این بازه روز حسابداری ثبت‌شده‌ای وجود ندارد.'}
          </p>
        )}
      </main>
    </>
  );
}
