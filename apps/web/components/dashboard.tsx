'use client';
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { EventFilters, outcomes } from './event-filters';
import { IssueReview, type IssueRow } from './issue-review';
import { ReportDateRangePicker } from './report-date-range-picker';
import { reportDateFromJalali } from '../lib/report-calendar';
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
  outcome: keyof typeof outcomes;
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
  READY_FOR_ACCOUNTING: 'معتبر',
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
  const params = useSearchParams();
  const openOnly = params.get('issues') === 'open';
  const pageRequest = useRef<AbortController | null>(null);
  const [errorsTab, setErrorsTab] = useState(openOnly);
  const [browsingHistory, setBrowsingHistory] = useState(false);
  useEffect(() => {
    function sync() {
      pageRequest.current?.abort();
      setPageBusy(false);
      setBrowsingHistory(false);
      setErrorsTab(location.hash === '#issues' || (openOnly && !location.hash));
    }
    sync();
    window.addEventListener('hashchange', sync);
    return () => {
      pageRequest.current?.abort();
      window.removeEventListener('hashchange', sync);
    };
  }, [openOnly]);
  const [issueFilter, setIssueFilter] = useState(
    openOnly ? 'issueState=open' : '',
  );
  const [history, setHistory] = useState<string[]>([]);
  const [issues, setIssues] = useState<Page<IssueRow> | null>(null);
  const [updating, setUpdating] = useState(false);
  const [updated, setUpdated] = useState('');
  const at = Date.parse(params.get('at') ?? '');
  const related =
    Number.isFinite(at) && at > 0 && at < 8640000000000000 - 60000;
  const [windowRange, setWindowRange] = useState(
    openOnly ? 'all' : related ? 'custom' : '24h',
  );
  const [custom, setCustom] = useState(
    related
      ? 'start=' +
          new Date(at - 60000).toISOString() +
          '&end=' +
          new Date(at + 60000).toISOString()
      : '',
  );
  const [dates, setDates] = useState(['', '']);
  const [filter, setFilter] = useState(
    related
      ? new URLSearchParams({ account: params.get('account') ?? '' }).toString()
      : '',
  );
  const range = new URLSearchParams(windowRange === 'custom' ? custom : '');
  range.set('window', windowRange);
  range.set('source', 'primary');
  const rangeKey = range.toString();
  const extended = ['all', '6m', '90d', 'custom'].includes(windowRange);
  const [bounds, setBounds] = useState<{ start: string; end: string } | null>(
    null,
  );
  const [actions, setActions] = useState<string[]>(
    related && Object.hasOwn(eventNames, params.get('action') ?? '')
      ? [params.get('action')!]
      : ['user_created', 'user_updated', 'data_usage_reset'],
  );
  const actionFilter = errorsTab ? '' : actions.join(',');
  const activeFilter = errorsTab ? '' : filter;
  const issueQuery = errorsTab ? issueFilter : '';
  const issueCursor = errorsTab ? history.at(-1) : undefined;
  const resetRange = () => {
    setHistory([]);
    setBrowsingHistory(false);
    setEventPage(1);
  };
  const [summary, setSummary] = useState<Summary | null>(null);
  const [events, setEvents] = useState<Page<EventRow>>({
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

  const refreshing = useRef(false);
  const displayedQuery = useRef<string | null>(null);
  useEffect(() => {
    if (!errorsTab && browsingHistory) return;
    setUpdating(true);
    refreshing.current = true;
    const abort = new AbortController();
    const timeout = setTimeout(() => abort.abort(), 10000);
    const query = JSON.stringify([
      errorsTab,
      activeFilter,
      rangeKey,
      actionFilter,
      pageSize,
      issueQuery,
      issueCursor,
    ]);
    if (displayedQuery.current !== query) {
      displayedQuery.current = null;
      setBusy(true);
      setError('');
      setSummary(null);
      setUpdated('');
      setIssues(null);
      setEvents({ rows: [], nextCursor: null });
      setBounds(null);
    }
    const params = new URLSearchParams(rangeKey + '&' + activeFilter);
    if (!errorsTab) params.set('actions', actionFilter);
    void (async () => {
      try {
        if (errorsTab) {
          const q = new URLSearchParams(rangeKey + '&' + issueQuery);
          if (issueCursor) q.set('cursor', issueCursor);
          const [stats, data] = await Promise.all([
            request<Summary>(
              'operations/summary?' + params.toString(),
              abort.signal,
            ).catch(() => null),
            request<Page<IssueRow>>(
              'operations/issues?' + q.toString(),
              abort.signal,
            ),
          ]);
          if (abort.signal.aborted) return;
          setIssues(data);
          setSummary(stats);
          if (!stats) {
            setError('آمار وبهوک دریافت نشد.');
            return;
          }
          setError('');
          displayedQuery.current = query;
        } else {
          if (extended) {
            const e = await request<
              Page<EventRow> & { start: string; end: string }
            >(`operations/events?${params}&limit=${pageSize}`, abort.signal);
            if (abort.signal.aborted) return;
            setBounds({ start: e.start, end: e.end });
            setEvents(e);
            setEventPage(1);
            setBusy(false);
            setError('');
            displayedQuery.current = query;
            params.set('start', e.start);
            params.set('end', e.end);
          }
          const result = await request<Summary>(
            `operations/summary?${params}`,
            abort.signal,
          );
          if (abort.signal.aborted) return;
          if (!extended) {
            params.set('start', result.start);
            params.set('end', result.end);
            const e = await request<Page<EventRow>>(
              `operations/events?${params}&limit=${pageSize}`,
              abort.signal,
            );
            if (abort.signal.aborted) return;
            setBounds({ start: result.start, end: result.end });
            setEvents(e);
            setEventPage(1);
          }
          displayedQuery.current = query;
          setError('');
          setSummary(result);
        }
        setUpdated(new Date().toLocaleTimeString('fa-IR'));
      } catch {
        if (!abort.signal.aborted) {
          setSummary(null);
          setError('اطلاعات عملیاتی دریافت نشد. تعدادها قابل نمایش نیستند.');
        }
      } finally {
        clearTimeout(timeout);
        if (!abort.signal.aborted) {
          refreshing.current = false;
          setUpdating(false);
          setBusy(false);
        }
      }
    })();
    // Report a bounded timeout rather than leaving loading active indefinitely.
    const onAbort = () => {
      refreshing.current = false;
      setUpdating(false);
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
  }, [
    windowRange,
    refresh,
    browsingHistory,
    actionFilter,
    pageSize,
    activeFilter,
    errorsTab,
    issueQuery,
    issueCursor,
    extended,
    rangeKey,
  ]);
  useEffect(() => {
    if (
      extended ||
      (errorsTab ? !!issueCursor : browsingHistory) ||
      busy ||
      pageBusy
    )
      return;
    const timer = window.setInterval(() => {
      // A polling tick must not cancel the pending request before its timeout.
      if (!refreshing.current && document.visibilityState === 'visible')
        setRefresh((v) => v + 1);
    }, 10000);
    return () => window.clearInterval(timer);
  }, [
    windowRange,
    extended,
    browsingHistory,
    busy,
    pageBusy,
    errorsTab,
    issueCursor,
  ]);
  async function next(target = eventPage + 1) {
    if (!bounds || pageBusy) return;
    const controller = new AbortController();
    pageRequest.current = controller;
    const cursor = target === eventPage + 1 ? events.nextCursor : null;
    setBrowsingHistory(true);
    setUpdating(false);
    setPageBusy(true);
    setError('');
    const params = new URLSearchParams(rangeKey + '&' + filter);
    params.set('start', bounds.start);
    params.set('end', bounds.end);
    params.set('actions', actionFilter);
    params.set('limit', String(pageSize));
    if (cursor) params.set('cursor', cursor);
    else params.set('offset', String((target - 1) * pageSize));
    try {
      const result = await request<Page<EventRow>>(
        `operations/events?${params}`,
        AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
      );
      if (controller.signal.aborted) return;
      setEvents(result);
      setEventPage(target);
      setUpdated(new Date().toLocaleTimeString('fa-IR'));
      if (target === 1) setBrowsingHistory(false);
    } catch {
      if (!controller.signal.aborted)
        setError('صفحهٔ بعد بارگیری نشد؛ دوباره تلاش کنید.');
    } finally {
      if (!controller.signal.aborted) setPageBusy(false);
    }
  }
  function refreshActive() {
    if (!errorsTab && browsingHistory && bounds) {
      void next(eventPage);
    } else setRefresh((v) => v + 1);
  }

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
            <h1>تاریخچه رویدادها</h1>
          </div>
          <div className="event-update">
            <button
              className="secondary"
              disabled={updating || pageBusy}
              onClick={refreshActive}
            >
              <span
                className={updating || pageBusy ? 'event-spin' : ''}
                aria-hidden="true"
              >
                ↻
              </span>{' '}
              به‌روزرسانی
            </button>
            <small role="status">
              {updating || pageBusy
                ? 'در حال به‌روزرسانی…'
                : updated && 'آخرین دریافت موفق ' + updated}
            </small>
          </div>
        </div>
        {error && (
          <div className="error-banner" role="alert">
            {error}{' '}
            <button className="secondary" onClick={refreshActive}>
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
        {summary && (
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
                از{' '}
                {windowRange === 'all'
                  ? 'ابتدای سوابق'
                  : formatUtc(summary.start)}{' '}
                تا {formatUtc(summary.end)} (زمان دریافت دسته‌ها؛ بدون احتساب
                زمان پایان)
              </span>
            </p>
          </>
        )}
        <div className="event-bar">
          <nav className="quick-nav" aria-label="بخش‌های پنل">
            <a href="#events" aria-current={!errorsTab ? 'page' : undefined}>
              <Icon name="events" />
              تاریخچهٔ رویدادها
            </a>
            <a href="#issues" aria-current={errorsTab ? 'page' : undefined}>
              <Icon name="error" />
              خطاهای پردازش
              {summary && Number(summary.openIngestionIssues) > 0 && (
                <b>{formatInteger(summary.openIngestionIssues)}</b>
              )}
            </a>
          </nav>{' '}
          <label>
            بازهٔ زمانی
            <select
              value={windowRange}
              disabled={pageBusy}
              onChange={(e) => {
                resetRange();
                setWindowRange(e.target.value);
              }}
            >
              <option value="all">همه</option>
              <option value="1h">یک ساعت گذشته</option>
              <option value="24h">۲۴ ساعت گذشته</option>
              <option value="7d">۷ روز گذشته</option>
              <option value="30d">۳۰ روز گذشته</option>
              <option value="90d">۹۰ روز گذشته</option>
              <option value="6m">۶ ماه گذشته</option>

              {custom && <option value="custom">بازه دلخواه</option>}
            </select>
          </label>
        </div>
        <EventFilters
          key={errorsTab ? 'errors' : 'events'}
          issues={errorsTab}
          initial={errorsTab && openOnly ? 'open' : ''}
          values={errorsTab ? issueFilter : filter}
          count={
            new URLSearchParams(errorsTab ? issueFilter : filter).size +
            Number(windowRange === 'custom') +
            Number(
              !errorsTab && actions.length !== Object.keys(eventNames).length,
            )
          }
          actions={eventNames}
          codes={issueNames}
          disabled={pageBusy}
          apply={(v) => {
            if (errorsTab) {
              setIssueFilter(v);
              setHistory([]);
            } else {
              setBrowsingHistory(false);
              setFilter(v);
            }
          }}
        >
          <fieldset className="filters event-options" disabled={pageBusy}>
            {' '}
            <ReportDateRangePicker
              calendar="jalali"
              weekStart="SATURDAY"
              timeZone="Asia/Tehran"
              from={windowRange === 'custom' ? dates[0] : ''}
              to={windowRange === 'custom' ? dates[1] : ''}
              onChange={(from, to) => {
                resetRange();
                setDates([from, to]);
                if (!from || !to) {
                  setCustom('');
                  setWindowRange('24h');
                  return;
                }
                const utc = (v: string) =>
                  Date.parse(
                    reportDateFromJalali(v, 'gregorian') + 'T00:00:00Z',
                  );
                setCustom(
                  new URLSearchParams({
                    start: new Date(utc(from)).toISOString(),
                    end: new Date(utc(to) + 86400000).toISOString(),
                  }).toString(),
                );
                setWindowRange('custom');
              }}
            />
            {!errorsTab && (
              <details className="event-kinds">
                <summary>
                  نوع رویداد · {formatInteger(actions.length)} انتخاب
                </summary>{' '}
                <fieldset className="event-action-filter" disabled={pageBusy}>
                  <legend>نوع رویداد</legend>
                  <label>
                    <input
                      type="checkbox"
                      checked={
                        actions.length === Object.keys(eventNames).length
                      }
                      onChange={(e) => {
                        setBrowsingHistory(false);
                        setActions(
                          e.target.checked ? Object.keys(eventNames) : [],
                        );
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
              </details>
            )}
          </fieldset>
        </EventFilters>
        {!errorsTab && related && filter && windowRange === 'custom' && (
          <p>
            رویدادهای مرتبط با {params.get('account')} در فاصلهٔ یک دقیقه از
            دریافت خطا
          </p>
        )}
        {busy ? (
          <p role="status" className="empty">
            در حال دریافت اطلاعات…
          </p>
        ) : errorsTab ? (
          issues && (
            <Issues
              issues={issues}
              history={history}
              setHistory={setHistory}
              pageBusy={updating}
              done={() => {
                setHistory([]);
                setRefresh((v) => v + 1);
              }}
            />
          )
        ) : (
          (summary || (extended && bounds)) && (
            <>
              <div className="anchor-section">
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
                          'حسابداری و انجام‌دهنده',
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
                              <bdi>{e.accountName}</bdi> ·{' '}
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
                              مدیر مالک حساب: <bdi>{e.ownerName}</bdi>
                            </small>
                          </td>
                          <td>
                            {outcomes[e.outcome] ?? 'نامشخص'}
                            <small>
                              دریافت · {translation(e.eventStatus, statusNames)}
                            </small>
                            <small>
                              انجام‌دهنده:{' '}
                              {e.actorName ? (
                                <bdi>{e.actorName}</bdi>
                              ) : e.actorId ? (
                                'نامشخص'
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
                  جداگانه نمایش داده می‌شود.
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
                  {!summary
                    ? 'صفحهٔ ' + formatInteger(eventPage)
                    : eventCount
                      ? `رویداد ${formatInteger((eventPage - 1) * pageSize + 1)} تا ${formatInteger((eventPage - 1) * pageSize + events.rows.length)} از ${formatInteger(eventCount)}`
                      : '۰ رویداد'}
                </span>
                <button
                  className="secondary"
                  disabled={pageBusy || eventPage === 1}
                  onClick={() => void next(eventPage - 1)}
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
                        onClick={() => void next(n)}
                      >
                        {formatInteger(n)}
                      </button>
                    </span>
                  ))}
                <button
                  className="secondary"
                  disabled={pageBusy || !events.nextCursor}
                  onClick={() => void next()}
                >
                  رویدادهای بعدی ←
                </button>
              </nav>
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

function Issues({
  issues,
  history,
  setHistory,
  pageBusy,
  done,
}: {
  issues: Page<IssueRow>;
  history: string[];
  setHistory: (v: string[]) => void;
  pageBusy: boolean;
  done: () => void;
}) {
  return (
    <>
      <div className="anchor-section">
        <DataTable title="خطاهای اخیر دریافت داده" empty={!issues.rows.length}>
          <table>
            <thead>
              <tr>
                <th>نوع خطا</th>
                <th>زمان دریافت / ثبت خطا (UTC)</th>
                <th>کاربر و عملیات</th>
                <th>مالک و انجام‌دهنده</th>
                <th>وضعیت</th>
                <th>بررسی</th>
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
                    {i.accountName || 'قابل تشخیص نیست'}
                    <small>
                      {i.action
                        ? translation(i.action, eventNames)
                        : 'عملیات نامشخص'}
                    </small>
                  </td>
                  <td>
                    {i.ownerName || 'نامشخص'}
                    <small>{i.actorName || 'نامشخص'}</small>
                  </td>
                  <td>{i.resolved ? 'برطرف‌شده' : 'باز'}</td>
                  <td>
                    <IssueReview
                      row={i}
                      title={translation(i.code, issueNames)}
                      action={
                        i.action ? translation(i.action, eventNames) : 'نامشخص'
                      }
                      done={() => {
                        done();
                      }}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </DataTable>
      </div>
      <div className="pagination">
        <span>
          فقط پیام‌های امن نمایش داده می‌شوند؛ محتوای خام داده‌ها قابل مشاهده
          نیست.
        </span>
        {history.length > 0 && (
          <button
            disabled={pageBusy}
            onClick={() => setHistory(history.slice(0, -1))}
          >
            خطاهای قبلی
          </button>
        )}
        {issues?.nextCursor && (
          <button
            className="secondary"
            disabled={pageBusy}
            onClick={() => {
              setHistory([...history, issues.nextCursor!]);
            }}
          >
            خطاهای بعدی ←
          </button>
        )}
      </div>
    </>
  );
}
