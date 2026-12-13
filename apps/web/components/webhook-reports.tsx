'use client';
import { useEffect, useState } from 'react';
import { shadowReasons } from '../lib/shadow-reasons';
import { OwnerHeader } from './owner-header';
import { ReportAdminFilter } from './report-admin-filter';
import { ReportDateRangePicker } from './report-date-range-picker';
import { formatUtc, formatGiB, formatInteger } from '../lib/traffic';
import { TelegramReportRowAction } from './telegram-report-delivery';

import { actions, views, type View } from '../lib/views';
import { Icon } from './icon';
import {
  reportDateFromJalali,
  reportDateToJalali,
  type ReportCalendar,
} from '../lib/report-calendar';
import { useSearchParams } from 'next/navigation';
type Row = {
  decidedAt?: string | null;
  totalBytes?: string;
  totalAmount?: string;
  admin: string | null;
  name: string | null;
  day: string;
  detail: string | null;
  account: string | null;
  bytes: string | null;
  amount: string | null;
  pending: number;
};
type Page = { rows: Row[]; nextOffset: number | null };
type ScopedPage = Page & { scope: string };

function safeDate(value: string | null) {
  if (!value) return '';
  try {
    return reportDateToJalali(value, 'jalali');
  } catch {
    return '';
  }
}
const labels: Record<string, string> = {
  ...actions,
  ...shadowReasons,
  RENEWAL_EVIDENCE: 'شواهد تمدید',
  UNCHANGED_OR_DECREASED: 'بدون افزایش حجم',
};
export function WebhookReports({ manual = false }: { manual?: boolean } = {}) {
  const params = useSearchParams();
  const initial = params.get('view') ?? '';
  const view = manual
    ? 'manual'
    : Object.hasOwn(views, initial)
      ? (initial as View)
      : 'admins';
  return <Report key={params.toString()} view={view} />;
}
function Report({ view }: { view: View }) {
  const params = useSearchParams();
  const manual = view === 'manual';
  const [calendar, setCalendar] = useState<ReportCalendar>('jalali');
  const [effect, setEffect] = useState(
    manual
      ? 'reviewed'
      : view === 'transactions'
        ? (params.get('effect') ?? '')
        : '',
  );
  function setView(key: View, id = admin) {
    const query = new URLSearchParams({ view: key });
    if (id) query.set('admin', id);
    if (from) query.set('from', from);
    if (to) query.set('to', to);
    const url = '/reports?' + query.toString();
    if (manual) location.assign(url);
    else window.history.pushState(null, '', url);
  }
  const [admin, setAdmin] = useState(params.get('admin') ?? '');
  const [name, setName] = useState(admin);
  const [from, setFrom] = useState(safeDate(params.get('from')));
  const [to, setTo] = useState(safeDate(params.get('to')));
  const [offset, setOffset] = useState(0);
  const [loadedPage, setPage] = useState<ScopedPage | null>(null);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState('');
  const [reason, setReason] = useState('');
  const [action, setAction] = useState('');
  const [retry, setRetry] = useState(0);
  const scope = JSON.stringify([
    view,
    admin,
    from,
    to,
    offset,
    retry,
    effect,
    search,
    reason,
    action,
  ]);
  const page = loadedPage?.scope === scope ? loadedPage : null;
  function selectAdmin(id: string, label: string) {
    setAdmin(id);
    setName(label);
    setOffset(0);
  }
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({
      view: manual ? 'transactions' : view,
      offset: String(offset),
    });
    if (effect) params.set('effect', effect);
    if (search) params.set('search', search);
    if (reason && view === 'ambiguities') params.set('reason', reason);
    if (action && (view === 'transactions' || manual || view === 'blocked'))
      params.set('action', action);
    if (admin) params.set('admin', admin);
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    setPage(null);
    setFailed(false);
    void fetch(
      '/api/v1/owner/operations/accounting/reports?' + params.toString(),
      {
        cache: 'no-store',
        signal: controller.signal,
      },
    )
      .then(async (response) => {
        if (response.status === 401) location.assign('/login');
        if (!response.ok) throw new Error();
        const result = (await response.json()) as Page;
        if (!controller.signal.aborted) setPage({ ...result, scope });
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [
    view,
    admin,
    from,
    to,
    offset,
    retry,
    search,
    reason,
    action,
    scope,
    effect,
    manual,
  ]);
  const period =
    view === 'day' || view === 'week' || view === 'month' ? view : null;
  const details = [
    'transactions',
    'ambiguities',
    'manual',
    'blocked',
    'nonfinancial',
  ].includes(view);
  return (
    <>
      {!manual && (
        <OwnerHeader
          active="reports"
          view={view}
          select={(key) => {
            setView(key);
            setOffset(0);
          }}
        />
      )}
      <div className={manual ? '' : 'dashboard webhook-accounting'} dir="rtl">
        {!manual && (
          <>
            <div className="stage">
              حسابداری سایه · ارسال دستی تلگرام مستقل از ارسال خودکار
            </div>
            <div className="intro">
              <h1>گزارش‌های جامع حسابداری</h1>
            </div>
          </>
        )}
        <div className="filters">
          {(manual || view === 'transactions') && (
            <label>
              اثر مالی
              <select
                value={effect}
                onChange={(e) => {
                  setEffect(e.target.value);
                  setOffset(0);
                }}
              >
                {Object.entries(
                  manual
                    ? {
                        reviewed: 'همهٔ تصمیم‌ها',
                        zero: 'بدون مبلغ',
                        positive: 'دارای مبلغ',
                      }
                    : {
                        '': 'همه',
                        paid: 'دارای مبلغ',
                        nonfinancial: 'غیرمالی',
                        renewal: 'شواهد تمدید',
                        unchanged: 'بدون افزایش حجم',
                        zero: 'تصمیم دستی بدون مبلغ',
                        pending: 'دارای ابهام',
                        waiting: 'در انتظار محاسبه',
                        cases: 'سوابق ابهام',
                      },
                ).map(([v, t]) => (
                  <option key={v} value={v}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
          )}
          {(manual || view === 'transactions') && (
            <details>
              <summary>جست‌وجوی پیشرفته</summary>
              <input
                aria-label="نام کاربر یا مدیر"
                placeholder="نام کاربر یا مدیر"
                type="search"
                maxLength={64}
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setOffset(0);
                }}
              />
            </details>
          )}
          {(view === 'admins' || view === 'nonfinancial') && (
            <label>
              جست‌وجو
              <input
                type="search"
                maxLength={64}
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setOffset(0);
                }}
              />
            </label>
          )}
          {view === 'ambiguities' && (
            <label>
              دلیل ابهام
              <select
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value);
                  setOffset(0);
                }}
              >
                <option value="">همهٔ دلایل</option>
                {Object.entries(shadowReasons).map(([code, title]) => (
                  <option key={code} value={code}>
                    {title}
                  </option>
                ))}
              </select>
            </label>
          )}
          {(view === 'transactions' || manual || view === 'blocked') && (
            <label>
              نوع عملیات
              <select
                value={action}
                onChange={(e) => {
                  setAction(e.target.value);
                  setOffset(0);
                }}
              >
                <option value="">همهٔ عملیات</option>
                {Object.entries(actions).map(([code, title]) => (
                  <option key={code} value={code}>
                    {title}
                  </option>
                ))}
              </select>
            </label>
          )}
          <ReportAdminFilter
            selectedId={admin}
            selectedName={name}
            onSelect={selectAdmin}
          />
          <label>
            تقویم
            <select
              value={calendar}
              onChange={(e) =>
                setCalendar(
                  e.target.value === 'jalali' ? 'jalali' : 'gregorian',
                )
              }
            >
              <option value="jalali">شمسی</option>
              <option value="gregorian">میلادی</option>
            </select>
          </label>
          <ReportDateRangePicker
            key={calendar}
            calendar={calendar}
            weekStart="SATURDAY"
            timeZone="Asia/Tehran"
            from={from && reportDateFromJalali(from, calendar)}
            to={to && reportDateFromJalali(to, calendar)}
            onChange={(start, end) => {
              setFrom(start && reportDateToJalali(start, calendar));
              setTo(end && reportDateToJalali(end, calendar));
              setOffset(0);
            }}
          />
        </div>
        {!details && page?.rows[0]?.totalAmount && (
          <div className="v-totals">
            <strong>
              <Icon name="money" /> فروش تأییدشده{' '}
              {formatInteger(page.rows[0].totalAmount)} تومان
            </strong>
            <strong>
              <Icon name="volume" /> حجم تأییدشده{' '}
              {formatGiB(page.rows[0].totalBytes ?? '0')}
            </strong>
          </div>
        )}
        <section className="table-card">
          <div className="section-heading">
            <h2>{manual ? 'سوابق تصمیم‌گیری' : 'صورتحساب وبهوک'}</h2>
            <strong>{views[view]}</strong>
            {period && (
              <a className="v-link" href="/settings/telegram">
                <Icon name="telegram" />
                تنظیمات تلگرام
              </a>
            )}
          </div>
          {failed ? (
            <p role="alert">
              دریافت گزارش ناموفق بود.{' '}
              <button onClick={() => setRetry(retry + 1)}>تلاش دوباره</button>
            </p>
          ) : !page ? (
            <p role="status">در حال دریافت گزارش…</p>
          ) : !page.rows.length ? (
            <p className="empty">برای این فیلتر رکوردی ثبت نشده است.</p>
          ) : (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>مدیر</th>
                    {view !== 'admins' && <th>تاریخ</th>}
                    {details && <th>حساب</th>}
                    {details && <th>عملیات</th>}
                    <th>حجم تأییدشده</th>
                    <th>مبلغ (تومان)</th>
                    <th>ابهام باز</th>
                    {period && (
                      <>
                        <th>ارسال تلگرام</th>
                        <th>وضعیت ارسال</th>
                      </>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {page.rows.map((row, index) => (
                    <tr key={index}>
                      <td>
                        {row.admin ? (
                          <button
                            className="secondary"
                            onClick={() => {
                              selectAdmin(row.admin!, row.name || row.admin!);
                              setView('transactions', row.admin!);
                            }}
                          >
                            {row.name || row.admin}
                          </button>
                        ) : (
                          name || 'همهٔ مدیران'
                        )}
                      </td>
                      {view !== 'admins' && <td>{row.day || '—'}</td>}
                      {details && <td>{row.account || '—'}</td>}
                      {details && (
                        <td>
                          {row.detail
                            ?.split(' · ')
                            .map((k) => labels[k] ?? k)
                            .join(' · ') || '—'}
                          {row.decidedAt && (
                            <small>{formatUtc(row.decidedAt)}</small>
                          )}
                        </td>
                      )}
                      <td>{row.bytes === null ? '—' : formatGiB(row.bytes)}</td>
                      <td>
                        {row.amount === null ? '—' : formatInteger(row.amount)}
                      </td>
                      <td>{formatInteger(row.pending)}</td>
                      {period && (
                        <TelegramReportRowAction
                          key={JSON.stringify([
                            period,
                            row.admin ?? admin,
                            row.day,
                          ])}
                          period={period}
                          adminId={row.admin ?? admin}
                          adminName={row.name || name || row.admin || admin}
                          day={row.day}
                          from={from}
                          to={to}
                          pending={row.pending}
                        />
                      )}
                    </tr>
                  ))}
                </tbody>
                {page.rows[0]?.totalBytes && page.rows[0]?.totalAmount && (
                  <tfoot>
                    <tr>
                      <th colSpan={view === 'admins' ? 1 : 2}>جمع بازه</th>
                      <td>{formatGiB(page.rows[0].totalBytes)}</td>
                      <td>{formatInteger(page.rows[0].totalAmount)}</td>
                      <td />
                      {period && <td colSpan={2} />}
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          )}
          <div className="section-heading">
            <button
              disabled={!page || offset === 0}
              onClick={() => setOffset(Math.max(0, offset - 25))}
            >
              قبلی
            </button>
            <button
              disabled={page?.nextOffset == null}
              onClick={() => setOffset(page!.nextOffset!)}
            >
              بعدی
            </button>
          </div>
        </section>
      </div>
    </>
  );
}
