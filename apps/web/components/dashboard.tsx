'use client';
import { useEffect, useRef, useState } from 'react';
import { Icon } from './icon';
import { OwnerHeader } from './owner-header';
import { useSystemName } from './system-name';
import { formatGiB, formatInteger, formatUtc } from '../lib/traffic';
interface Summary {
  pendingBatches: string;
  processedBatches: string;
  processedLast24h: string;
  start: string;
  end: string;
  receivedBatches: string;
  normalizedEvents: string;
  openIngestionIssues: string;
  failedBatches: string;
}
interface EventRow {
  id: string;
  action: string;
  accountName: string;
  ownerName: string;
  actorName: string | null;
  actorId: string | null;
  externalUserId: string;
  userStatus: string;
  dataLimitBytes: string;
  sourceTimestamp: string;
  receivedAt: string;
  firstSeenAt: string;
  eventStatus: string;
  billingAdminId: string;
  actorStatus: string;
  occurrenceCount: number;
}
interface IssueRow {
  id: string;
  code: string;
  message: string;
  batchIndex: number | null;
  createdAt: string;
  receivedAt: string;
  resolved: boolean;
}
interface Page<T> {
  rows: T[];
  nextCursor: string | null;
}
const eventNames: Record<string, string> = {
  user_created: 'ایجاد کاربر',
  user_updated: 'ویرایش کاربر',
  user_deleted: 'حذف کاربر',
  user_limited: 'اتمام حجم کاربر',
  user_expired: 'انقضای کاربر',
  user_enabled: 'فعال‌سازی کاربر',
  user_disabled: 'غیرفعال‌سازی کاربر',
  data_usage_reset: 'بازنشانی مصرف',
  subscription_revoked: 'ابطال لینک اشتراک',
  data_reset_by_next: 'بازنشانی با طرح بعدی',
};
const statusNames: Record<string, string> = {
  active: 'فعال',
  on_hold: 'معلق',
  disabled: 'غیرفعال',
  expired: 'منقضی‌شده',
  limited: 'اتمام حجم',
  READY_FOR_ACCOUNTING: 'آمادهٔ بررسی حسابداری',
  NEEDS_REVIEW: 'نیازمند بررسی',
  IGNORED_NON_FINANCIAL: 'غیرمالی',
  KNOWN: 'شناخته‌شده',
  UNIDENTIFIED: 'شناسایی‌نشده',
  ABSENT: 'بدون عامل ثبت‌شده',
};
const issueNames: Record<string, string> = {
  INVALID_EVENT: 'ساختار رویداد نامعتبر',
  INVALID_SOURCE_TIMESTAMP: 'زمان ثبت‌شده در منبع نامعتبر',
  UNKNOWN_ACTION: 'عملیات پشتیبانی‌نشده',
  MISSING_REQUIRED_FIELD: 'اطلاعات الزامی ناقص',
  DUPLICATE_EVENT: 'رویداد تکراری',
  NORMALIZATION_FAILED: 'خطا در پردازش رویداد',
  INGESTION_ISSUE: 'رویداد نیازمند بررسی',
};
const translation = (value: string, names: Record<string, string>) =>
  names[value] ?? `کد ${value}`;
const progressPercent = (processed: string, received: string) =>
  BigInt(received) === 0n
    ? 0
    : Number((BigInt(processed) * 100n) / BigInt(received));
async function request<T>(path: string, signal?: AbortSignal): Promise<T> {
  const r = await fetch(`/api/v1/owner/${path}`, {
    cache: 'no-store',
    signal: signal ?? AbortSignal.timeout(10000),
  });
  if (r.status === 401) {
    window.location.assign('/login');
    throw new Error('نشست شما منقضی شده است.');
  }
  if (!r.ok)
    throw new Error('اطلاعات عملیاتی در دسترس نیست؛ دوباره تلاش کنید.');
  return (await r.json()) as T;
}
function DataTable({
  title,
  children,
  empty,
}: {
  title: string;
  children: React.ReactNode;
  empty: boolean;
}) {
  return (
    <section className="table-card">
      <div className="section-heading">
        <h2>{title}</h2>
        <span className="badge">آزمایشی</span>
      </div>
      {empty ? (
        <p className="empty">در این بازه زمانی داده‌ای ثبت نشده است.</p>
      ) : (
        <div className="table-scroll">{children}</div>
      )}
    </section>
  );
}
export function Dashboard() {
  const systemName = useSystemName();
  const [windowRange, setWindowRange] = useState('24h');
  const [actions, setActions] = useState<string[]>([
    'user_created',
    'user_updated',
    'data_usage_reset',
  ]);
  const actionFilter = actions.join(',');
  const [summary, setSummary] = useState<Summary | null>(null);
  const [events, setEvents] = useState<Page<EventRow>>({
    rows: [],
    nextCursor: null,
  });
  const [issues, setIssues] = useState<Page<IssueRow>>({
    rows: [],
    nextCursor: null,
  });
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [eventPage, setEventPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const eventCount = Number(summary?.normalizedEvents ?? 0);
  const pages = Math.max(1, Math.ceil(eventCount / pageSize));
  const [pageBusy, setPageBusy] = useState(false);
  const [browsingHistory, setBrowsingHistory] = useState(false);
  const refreshing = useRef(false);
  const displayedQuery = useRef<string | null>(null);
  useEffect(() => {
    if (browsingHistory) return;
    refreshing.current = true;
    const abort = new AbortController();
    const timeout = setTimeout(() => abort.abort(), 10000);
    const query = windowRange + actionFilter + ':' + pageSize;
    if (displayedQuery.current !== query) {
      displayedQuery.current = null;
      setBusy(true);
      setError('');
      setSummary(null);
      setEvents({ rows: [], nextCursor: null });
      setIssues({ rows: [], nextCursor: null });
    }
    const params = new URLSearchParams({
      window: windowRange,
      source: 'primary',
      actions: actionFilter,
    });
    void (async () => {
      try {
        const result = await request<Summary>(
          `operations/summary?${params}`,
          abort.signal,
        );
        params.set('start', result.start);
        params.set('end', result.end);
        const [e, i] = await Promise.all([
          request<Page<EventRow>>(
            `operations/events?${params}&limit=${pageSize}`,
            abort.signal,
          ),
          request<Page<IssueRow>>(`operations/issues?${params}`, abort.signal),
        ]);
        if (!abort.signal.aborted) {
          displayedQuery.current = query;
          setError('');
          setSummary(result);
          setEventPage(1);
          setEvents(e);
          setIssues(i);
        }
      } catch {
        if (!abort.signal.aborted) {
          setSummary(null);
          setError('اطلاعات عملیاتی دریافت نشد. تعدادها قابل نمایش نیستند.');
        }
      } finally {
        clearTimeout(timeout);
        if (!abort.signal.aborted) {
          refreshing.current = false;
          setBusy(false);
        }
      }
    })();
    // Report a bounded timeout rather than leaving loading active indefinitely.
    const onAbort = () => {
      refreshing.current = false;
      setSummary(null);
      setBusy(false);
      setError('زمان پاسخ‌گویی تمام شد. لطفاً دوباره تلاش کنید.');
    };
    abort.signal.addEventListener('abort', onAbort);
    return () => {
      refreshing.current = false;
      abort.signal.removeEventListener('abort', onAbort);
      clearTimeout(timeout);
      abort.abort();
    };
  }, [windowRange, refresh, browsingHistory, actionFilter, pageSize]);
  useEffect(() => {
    if (browsingHistory || busy || pageBusy) return;
    const timer = window.setInterval(() => {
      // A polling tick must not cancel the pending request before its timeout.
      if (!refreshing.current && document.visibilityState === 'visible')
        setRefresh((v) => v + 1);
    }, 10000);
    return () => window.clearInterval(timer);
  }, [windowRange, browsingHistory, busy, pageBusy]);
  async function next(kind: 'events' | 'issues', target = eventPage + 1) {
    const cursor =
      kind === 'issues'
        ? issues.nextCursor
        : target === eventPage + 1
          ? events.nextCursor
          : null;
    if (!summary || pageBusy || (kind === 'issues' && !cursor)) return;
    setBrowsingHistory(true);
    setPageBusy(true);
    setError('');
    const params = new URLSearchParams({
      start: summary.start,
      end: summary.end,
      source: 'primary',
      actions: actionFilter,
    });
    if (cursor) params.set('cursor', cursor);
    if (kind === 'events') {
      params.set('limit', String(pageSize));
      if (!cursor) params.set('offset', String((target - 1) * pageSize));
    }
    try {
      if (kind === 'events') {
        setEvents(await request<Page<EventRow>>(`operations/events?${params}`));
        setEventPage(target);
      } else
        setIssues(await request<Page<IssueRow>>(`operations/issues?${params}`));
    } catch {
      setError('صفحهٔ بعد بارگیری نشد؛ دوباره تلاش کنید.');
    } finally {
      setPageBusy(false);
    }
  }
  const loaded = !!summary && !busy;
  useEffect(() => {
    if (loaded && window.location.hash === '#issues')
      document.getElementById('issues')?.scrollIntoView();
  }, [loaded]);
  const cards = [
    [
      'دسته‌های دریافتی',
      summary?.receivedBatches,
      'دسته‌های یکتای ثبت‌شده',
      '↙',
    ],
    [
      'رویدادهای پردازش‌شده',
      summary?.normalizedEvents,
      'رویدادهای یکتای دسته‌های دریافتی در این بازه',
      '◈',
    ],
    [
      'خطاهای باز',
      summary?.openIngestionIssues,
      'خطاهای باز در بازهٔ انتخابی',
      '!',
    ],
    ['دسته‌های ناموفق', summary?.failedBatches, 'خطاهای موقت و دائمی', '×'],
  ];
  return (
    <>
      <OwnerHeader active="dashboard" />
      <main className="dashboard">
        <div className="stage" data-staging-billing-mode="no-live-billing">
          <span className="stage-dot" aria-hidden="true" />
          <span>حسابداری سایه · بدون دریافت وجه واقعی</span>
        </div>
        <div className="intro">
          <div>
            <p className="eyebrow">نمای کلی / پایش وبهوک</p>
            <h1>تاریخچه رویدادها</h1>
            <p className="muted">زمان رویدادهای فنی بر اساس UTC است.</p>
          </div>
          <button
            className="secondary"
            disabled={busy || pageBusy}
            onClick={() => {
              setBrowsingHistory(false);
              setRefresh((v) => v + 1);
            }}
          >
            <span aria-hidden="true">↻</span> به‌روزرسانی
          </button>
        </div>
        <nav className="quick-nav" aria-label="بخش‌های پنل">
          <a href="#overview">
            <Icon name="webhook" />
            وضعیت وبهوک
          </a>
          <a href="#events">
            <Icon name="events" />
            تاریخچهٔ رویدادها
          </a>
          <a href="#issues">
            <Icon name="error" />
            خطاهای پردازش
          </a>
        </nav>
        <div className="filters" id="overview">
          <label>
            بازهٔ زمانی
            <select
              value={windowRange}
              disabled={pageBusy}
              onChange={(e) => {
                setBrowsingHistory(false);
                setWindowRange(e.target.value);
              }}
            >
              <option value="1h">یک ساعت گذشته</option>
              <option value="24h">۲۴ ساعت گذشته</option>
              <option value="7d">۷ روز گذشته</option>
              <option value="30d">۳۰ روز گذشته</option>
            </select>
          </label>
          <fieldset className="event-action-filter" disabled={pageBusy}>
            <legend>نوع رویداد</legend>
            <label>
              <input
                type="checkbox"
                checked={actions.length === Object.keys(eventNames).length}
                onChange={(e) => {
                  setBrowsingHistory(false);
                  setActions(e.target.checked ? Object.keys(eventNames) : []);
                }}
              />
              همهٔ رویدادها
            </label>
            {Object.entries(eventNames).map(([key, label]) => (
              <label key={key}>
                <input
                  type="checkbox"
                  checked={actions.includes(key)}
                  onChange={(e) => {
                    setBrowsingHistory(false);
                    setActions(
                      e.target.checked
                        ? [...actions, key]
                        : actions.filter((v) => v !== key),
                    );
                  }}
                />
                {label}
              </label>
            ))}
          </fieldset>
        </div>
        {error && (
          <div className="error-banner" role="alert">
            {error}{' '}
            <button
              className="secondary"
              onClick={() => {
                setBrowsingHistory(false);
                setRefresh((v) => v + 1);
              }}
            >
              تلاش دوباره
            </button>
          </div>
        )}
        <div className="kpis" aria-busy={busy}>
          {cards.map(([name, count, description, symbol]) => (
            <section className="kpi" key={name}>
              <span className="kpi-symbol" aria-hidden="true">
                {symbol}
              </span>
              <h2>{name}</h2>
              <p className="number">
                {busy ? '…' : count ? formatInteger(count) : '—'}
              </p>
              <p className="muted">{description}</p>
            </section>
          ))}
        </div>
        {busy ? (
          <p role="status" className="empty">
            در حال دریافت اطلاعات…
          </p>
        ) : (
          summary && (
            <>
              <section
                className="inbox-progress"
                aria-label="پیشرفت پردازش رویدادها"
              >
                <span>
                  دسته‌های پردازش‌شده:{' '}
                  <strong>{formatInteger(summary.processedBatches)}</strong> از{' '}
                  <strong>{formatInteger(summary.receivedBatches)}</strong>
                </span>
                <progress
                  value={progressPercent(
                    summary.processedBatches,
                    summary.receivedBatches,
                  )}
                  max={100}
                  aria-label="درصد تکمیل پردازش دسته‌های انتخاب‌شده"
                />
              </section>
              <p className="range">
                <span>
                  دسته‌های در انتظار:{' '}
                  <strong>{formatInteger(summary.pendingBatches)}</strong>
                </span>
                <span>
                  دسته‌های ناموفق:{' '}
                  <strong>{formatInteger(summary.failedBatches)}</strong>
                </span>
                <span>
                  رویدادهای تازه پردازش‌شده در ۲۴ ساعت اخیر (زمان سرور):{' '}
                  <strong>{formatInteger(summary.processedLast24h)}</strong>
                </span>
                <span>
                  از {formatUtc(summary.start)} تا {formatUtc(summary.end)}{' '}
                  (زمان دریافت دسته‌ها؛ بدون احتساب زمان پایان)
                </span>
              </p>
              <div id="events" className="anchor-section">
                <DataTable
                  title="تاریخچهٔ رویدادهای اخیر"
                  empty={!events.rows.length}
                >
                  <table>
                    <thead>
                      <tr>
                        {[
                          'عملیات و کاربر',
                          'زمان رویداد و دریافت',
                          'حجم بسته و مالک',
                          'وضعیت و انجام‌دهنده',
                          'تعداد تکرار',
                        ].map((h) => (
                          <th key={h}>{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {events.rows.map((e) => (
                        <tr key={e.id}>
                          <td>
                            <strong>{translation(e.action, eventNames)}</strong>
                            <small>
                              <bdi>{e.accountName}</bdi> · شناسهٔ{' '}
                              {formatInteger(e.externalUserId)} ·{' '}
                              {translation(e.userStatus, statusNames)}
                            </small>
                          </td>
                          <td>
                            {formatUtc(e.sourceTimestamp)}
                            <small>
                              اولین دریافت: {formatUtc(e.firstSeenAt)}
                            </small>
                          </td>
                          <td>
                            {formatGiB(e.dataLimitBytes)}
                            <small>
                              مدیر مالک حساب: <bdi>{e.ownerName}</bdi> (
                              {formatInteger(e.billingAdminId)})
                            </small>
                          </td>
                          <td>
                            {translation(e.eventStatus, statusNames)}
                            <small>
                              انجام‌دهنده:{' '}
                              {e.actorName ? (
                                <bdi>{e.actorName}</bdi>
                              ) : e.actorId ? (
                                formatInteger(e.actorId)
                              ) : (
                                translation(e.actorStatus, statusNames)
                              )}
                            </small>
                          </td>
                          <td>{formatInteger(e.occurrenceCount)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </DataTable>
              </div>
              <div className="pagination">
                <span>
                  مرتب‌سازی بر اساس دریافت تاریخی دسته‌ها؛ زمان رویداد در منبع
                  جداگانه نمایش داده می‌شود. «آمادهٔ حسابداری» به معنی ثبت هزینه
                  نیست.
                </span>
              </div>
              <nav className="event-pages" aria-label="صفحه‌بندی رویدادها">
                <label>
                  تعداد در صفحه
                  <select
                    value={pageSize}
                    disabled={pageBusy}
                    onChange={(e) => {
                      setBrowsingHistory(false);
                      setPageSize(Number(e.target.value));
                    }}
                  >
                    {[10, 25, 50, 100].map((n) => (
                      <option key={n} value={n}>
                        {formatInteger(n)}
                      </option>
                    ))}
                  </select>
                </label>
                <span aria-live="polite">
                  {eventCount
                    ? `رویداد ${formatInteger((eventPage - 1) * pageSize + 1)} تا ${formatInteger((eventPage - 1) * pageSize + events.rows.length)} از ${formatInteger(eventCount)}`
                    : '۰ رویداد'}
                </span>
                <button
                  className="secondary"
                  disabled={pageBusy || eventPage === 1}
                  onClick={() => void next('events', eventPage - 1)}
                >
                  قبلی
                </button>
                {Array.from(
                  new Set([1, eventPage - 1, eventPage, eventPage + 1, pages]),
                )
                  .filter((n) => n >= 1 && n <= pages)
                  .sort((a, b) => a - b)
                  .map((n, index, items) => (
                    <span key={n}>
                      {index > 0 && n - items[index - 1] > 1 && ' … '}
                      <button
                        className="secondary"
                        aria-label={`صفحهٔ ${formatInteger(n)}`}
                        aria-current={n === eventPage ? 'page' : undefined}
                        disabled={pageBusy || n === eventPage}
                        onClick={() => void next('events', n)}
                      >
                        {formatInteger(n)}
                      </button>
                    </span>
                  ))}
                <button
                  className="secondary"
                  disabled={pageBusy || !events.nextCursor}
                  onClick={() => void next('events')}
                >
                  رویدادهای بعدی ←
                </button>
              </nav>
              <div id="issues" className="anchor-section">
                <DataTable
                  title="خطاهای اخیر دریافت داده"
                  empty={!issues.rows.length}
                >
                  <table>
                    <thead>
                      <tr>
                        <th>نوع خطا</th>
                        <th>زمان دریافت / ثبت خطا (UTC)</th>
                        <th>شمارهٔ دسته</th>
                        <th>وضعیت</th>
                      </tr>
                    </thead>
                    <tbody>
                      {issues.rows.map((i) => (
                        <tr key={i.id}>
                          <td>
                            <strong>{translation(i.code, issueNames)}</strong>
                            <small>
                              کد فنی: <span dir="ltr">{i.code}</span>
                            </small>
                          </td>
                          <td>
                            {formatUtc(i.receivedAt)}
                            <small>ثبت خطا: {formatUtc(i.createdAt)}</small>
                          </td>
                          <td>
                            {i.batchIndex === null
                              ? '—'
                              : formatInteger(i.batchIndex)}
                          </td>
                          <td>{i.resolved ? 'برطرف‌شده' : 'باز'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </DataTable>
              </div>
              <div className="pagination">
                <span>
                  فقط پیام‌های امن نمایش داده می‌شوند؛ محتوای خام داده‌ها قابل
                  مشاهده نیست.
                </span>
                {issues.nextCursor && (
                  <button
                    className="secondary"
                    disabled={pageBusy}
                    onClick={() => {
                      void next('issues');
                    }}
                  >
                    خطاهای بعدی ←
                  </button>
                )}
              </div>
            </>
          )
        )}
        <footer>
          {systemName} · محیط آزمایشی · بدون دریافت وجه یا صدور صورتحساب
        </footer>
      </main>
    </>
  );
}
