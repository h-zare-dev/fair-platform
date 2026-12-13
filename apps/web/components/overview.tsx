'use client';
import { useEffect, useState } from 'react';
import { OwnerHeader } from './owner-header';
import { endpoint, useBadges } from './badges';
import { Icon } from './icon';
import { formatGiB, formatInteger as fmt } from '../lib/traffic';
import { sales, type SalesRow } from '../lib/sales';
type Data = { from: string; to: string; rows: SalesRow[] };
const ranges = {
  '7': '۷ روز اخیر',
  '30': '۳۰ روز اخیر',
  '90': '۹۰ روز اخیر',
  '6m': '۶ ماه اخیر',
};
const date = (s: string) =>
  s.replaceAll('-', '/').replace(/\d/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]);
const ratio = (n: bigint, total: bigint) =>
  total ? Number((n * 10000n) / total) / 100 : 0;
function Trend({ days }: { days: ReturnType<typeof sales>['days'] }) {
  const [volume, set] = useState(false);
  const [index, focus] = useState<number | null>(null);
  const current = days[index ?? days.length - 1] ?? days[days.length - 1];
  const values = days.map((d) => (volume ? d.bytes : d.amount));
  const top = values.reduce((a, b) => (a > b ? a : b), 1n);
  const points = values.map((v, i) => [
    values.length === 1 ? 300 : (i * 600) / (values.length - 1),
    152 - ratio(v, top) * 1.38,
  ]);
  const path = 'M' + points.map((p) => p.join(',')).join(' L');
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
      <div className="v-read">
        {date(current.day)} ·{' '}
        <b>
          {volume
            ? formatGiB(String(current.bytes))
            : fmt(current.amount) + ' تومان'}
        </b>
      </div>
      <div
        dir="ltr"
        className="v-chart"
        onPointerLeave={() => focus(null)}
        onPointerMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          focus(
            Math.round(
              ((e.clientX - box.left) / box.width) * (days.length - 1),
            ),
          );
        }}
      >
        <svg
          role="img"
          aria-label="فروش روزهای ثبت‌شده"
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
          <path d={path + ' V155 H0 Z'} fill="url(#tint)" />
          <path
            d={path}
            fill="none"
            stroke="currentColor"
            strokeWidth="3"
            vectorEffect="non-scaling-stroke"
          />
          {points.map(([x, y], i) =>
            days.length < 16 || days[i] === current ? (
              <circle
                key={i}
                cx={x}
                cy={y}
                r={days[i] === current ? 5 : 3}
                fill="var(--surface)"
                stroke="currentColor"
                strokeWidth="2"
              />
            ) : null,
          )}
        </svg>
        <div className="v-head">
          {days.map((d, i) =>
            i % Math.ceil(days.length / 5) === 0 ? (
              <small key={d.day}>{date(d.day.slice(5))}</small>
            ) : null,
          )}
        </div>
        <input
          aria-label="مرور روزهای نمودار"
          type="range"
          min="0"
          max={days.length - 1}
          value={index ?? days.length - 1}
          onChange={(e) => focus(+e.target.value)}
        />
      </div>
    </section>
  );
}
function Charts({ data, s }: { data: Data; s: ReturnType<typeof sales> }) {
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
        <Trend days={s.days} />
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
  const [range, set] = useState('7');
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
    void fetch(endpoint + range, { cache: 'no-store', signal: abort.signal })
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
  }, [range, key]);
  const ready = result?.key === key;
  const data = ready ? result.data : null;
  const totals = data ? sales(data.rows) : null;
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
          <label>
            <Icon name="calendar" />
            <select
              aria-label="بازه فروش"
              value={range}
              onChange={(e) => set(e.target.value)}
            >
              {Object.entries(ranges).map(([v, t]) => (
                <option key={v} value={v}>
                  {t}
                </option>
              ))}
            </select>
          </label>
          {data && (
            <span>
              از {date(data.from)} تا {date(data.to)} · آخرین روز ثبت‌شده
            </span>
          )}
        </div>
        <div className="v-cards">
          <section>
            <span>
              <Icon name="money" />
              درآمد تأییدشده
            </span>
            <strong>{totals ? fmt(totals.amount) : '—'}</strong>تومان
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
            گیگابایت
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
        ) : data?.rows.length && totals ? (
          <Charts key={key} data={data} s={totals} />
        ) : (
          <p className="empty">
            هنوز روز حسابداری بسته‌شده‌ای برای نمایش وجود ندارد.
          </p>
        )}
      </main>
    </>
  );
}
