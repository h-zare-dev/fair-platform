'use client';
import { ToastFeedback } from './feedback-toast';
import { useEffect, useState } from 'react';
import { ReportAdminFilter } from './report-admin-filter';
import { ReportDateRangePicker } from './report-date-range-picker';
import { shadowReasons as names } from '../lib/shadow-reasons';
import { useSearchParams } from 'next/navigation';
import { WebhookReports } from './webhook-reports';
import { reportDateToJalali } from '../lib/report-calendar';
import { actions } from '../lib/views';
import { OwnerHeader } from './owner-header';
import { TelegramReportRowAction } from './telegram-report-delivery';
import { formatGiB, formatInteger } from '../lib/traffic';

import type { Case, ReviewPackage } from './review-model';
import { ReviewQueue } from './review-queue';
interface Page {
  rows: Case[];
  nextOffset: number | null;
}
async function get<T>(url: string): Promise<T> {
  const result = await fetch(url, {
    cache: 'no-store',
    signal: AbortSignal.timeout(10000),
  });
  if (result.status === 401) {
    window.location.assign('/login');
    throw new Error('نشست منقضی شده است.');
  }
  if (!result.ok) throw new Error('دریافت داده‌ها ناموفق بود.');
  return result.json() as Promise<T>;
}
export function AccountingAmbiguities({
  reports = false,
}: { reports?: boolean } = {}) {
  const params = useSearchParams();
  function readDate(key: string) {
    try {
      return reportDateToJalali(params.get(key) ?? '', 'jalali');
    } catch {
      return '';
    }
  }
  const tab = params.get('view') ?? 'open';
  const blocked = tab === 'blocked',
    manual = tab === 'manual',
    history = tab === 'history';
  const queue = !manual && !history && !blocked && !reports;
  const [action, setAction] = useState('');
  const [until, setUntil] = useState(readDate('to'));
  const [search, setSearch] = useState('');
  const [admin, setAdmin] = useState(params.get('admin') ?? '');
  const [adminName, setAdminName] = useState(params.get('name') ?? '');
  const [reason, setReason] = useState('');
  const [day, setDay] = useState(readDate('from'));
  const [applied, setApplied] = useState({
    source: 'primary',
    search: queue ? search : '',
    admin,
    reason,
    from: day,
    to: until,
    action,
  });
  const [period, setPeriod] = useState('day');
  const [reportOffset, setReportOffset] = useState(0);
  const [offset, setOffset] = useState(0);
  const [page, setPage] = useState<Page>({ rows: [], nextOffset: null });
  const [packages, setPackages] = useState<ReviewPackage[]>([]);
  const [days, setDays] = useState<
    {
      source: string;
      admin: string;
      ownerName?: string | null;
      day: string;
      amountToman: string;
      soldBytes: string;
      periodSoldBytes: string;
      periodAmountToman: string;
      pending: number;
    }[]
  >([]);
  const [revision, setRevision] = useState(0);

  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (manual) return;
    let active = true;
    setBusy(true);

    setError('');
    const params = new URLSearchParams({
      ...Object.fromEntries(Object.entries(applied).filter(([, v]) => v)),
      offset: String(offset),
      limit: queue ? '10' : '25',
      ...(queue ? { grouped: '1' } : {}),
    });
    void Promise.all([
      !queue
        ? { rows: [], nextOffset: null }
        : get<Page>(
            `/api/v1/owner/operations/accounting/ambiguities?${params}`,
          ),
      queue
        ? []
        : get<typeof days>(
            `/api/v1/owner/operations/accounting/${reports ? 'days' : 'ambiguity-days'}?${new URLSearchParams({ ...Object.fromEntries(params), ...(reports ? { period } : blocked ? { blocked: '1' } : {}), limit: '26', offset: String(reportOffset) })}`,
          ),
      !queue
        ? { packages: [] }
        : get<{
            packages: {
              id: string;
              name: string;
              packageBytes: string;
              amountToman: string;
            }[];
          }>(
            `/api/v1/owner/catalog/config?source=${encodeURIComponent(applied.source || 'primary')}`,
          ),
    ])
      .then(([p, daily, catalog]) => {
        if (active) {
          setDays(daily);
          setPackages(catalog.packages);
          setPage(p);
        }
      })
      .catch(() => {
        if (active)
          setError(
            'فهرست ابهامات در دسترس نیست؛ اتصال و اجرای شبانه را بررسی کنید.',
          );
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [
    applied,
    offset,
    revision,
    period,
    reportOffset,
    reports,
    manual,
    queue,
    blocked,
  ]);
  return (
    <>
      <OwnerHeader active={reports ? 'reports' : 'dashboard'} />
      <main className="dashboard webhook-accounting" dir="rtl">
        <div className="stage">
          حسابداری سایه · ارسال دستی تلگرام مستقل از ارسال خودکار
        </div>
        <div className="intro">
          <div>
            <h1>{reports ? 'گزارش‌های جامع حسابداری' : 'ابهامات ثبت شبانه'}</h1>
          </div>
        </div>
        <nav className="case-tabs">
          {Object.entries({
            open: 'ابهامات باز',
            history: 'سوابق ابهامات',
            manual: 'تصمیم‌های دستی',
            blocked: 'صورتحساب‌های معلق',
          }).map(([k, t]) => (
            <a
              key={k}
              href={'/accounting/ambiguities?view=' + k}
              aria-current={tab === k ? 'page' : undefined}
            >
              {t}
            </a>
          ))}
        </nav>
        {manual ? (
          <WebhookReports manual />
        ) : (
          <>
            <form
              className="filters"
              onSubmit={(event) => {
                event.preventDefault();
                setReportOffset(0);
                setOffset(0);
                setApplied({
                  source: 'primary',
                  search: queue ? search : '',
                  admin,
                  reason,
                  from: day,
                  to: until,
                  action,
                });
              }}
            >
              {queue && (
                <label>
                  نام کاربری
                  <input
                    type="search"
                    maxLength={100}
                    value={search}
                    placeholder="جستجوی حساب"
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </label>
              )}
              <ReportAdminFilter
                hideId
                selectedId={admin}
                selectedName={adminName}
                onSelect={(id, name) => {
                  setAdmin(id);
                  setAdminName(name);
                }}
              />
              {!reports && (
                <label>
                  نوع ابهام
                  <select
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  >
                    <option value="">همهٔ علت‌ها</option>
                    {Object.entries(names).map(([key, value]) => (
                      <option value={key} key={key}>
                        {value}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {blocked && (
                <label>
                  نوع عملیات
                  <select
                    value={action}
                    onChange={(e) => setAction(e.target.value)}
                  >
                    <option value="">همه</option>
                    {Object.entries(actions).map(([k, t]) => (
                      <option key={k} value={k}>
                        {t}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <ReportDateRangePicker
                calendar="jalali"
                timeZone="Asia/Tehran"
                weekStart="SATURDAY"
                from={day}
                to={until}
                onChange={(v, end) => {
                  setDay(v);
                  setUntil(end);
                }}
              />
              <button className="secondary" type="submit" disabled={busy}>
                اعمال فیلتر
              </button>
            </form>
            <ToastFeedback text={error} tone="error" />
            {!queue && (
              <section className="table-card statement-card">
                <div className="section-heading">
                  <h2>
                    {blocked
                      ? 'صورتحساب‌های معلق'
                      : reports
                        ? 'صورتحساب وبهوک'
                        : 'خلاصهٔ روزهای دارای سابقهٔ ابهام'}
                  </h2>
                  {reports && (
                    <label>
                      بازه{' '}
                      <select
                        aria-label="بازه"
                        value={period}
                        onChange={(e) => {
                          setPeriod(e.target.value);
                          setReportOffset(0);
                        }}
                      >
                        <option value="day">روزانه</option>
                        <option value="week">هفتگی</option>
                        <option value="month">ماهانه</option>
                      </select>
                    </label>
                  )}
                </div>
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>روز</th>
                        <th>مدیر</th>
                        <th>حجم تأییدشده</th>
                        <th>مبلغ (تومان)</th>
                        {reports && <th>جمع مدیران انتخاب‌شده در بازه</th>}
                        <th>وضعیت</th>
                        {!reports && (
                          <>
                            <th>ارسال تلگرام</th>
                            <th>وضعیت ارسال</th>
                          </>
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {days.slice(0, 25).map((d) => (
                        <tr key={JSON.stringify([d.source, d.admin, d.day])}>
                          <td>
                            {d.day}
                            <a
                              className="v-link"
                              href={
                                (blocked
                                  ? '/accounting/ambiguities?view=open'
                                  : '/reports?view=transactions&effect=cases') +
                                '&' +
                                new URLSearchParams({
                                  admin: d.admin,
                                  name: d.ownerName ?? d.admin,
                                  from: d.day,
                                  to: d.day,
                                }).toString()
                              }
                            >
                              {blocked ? 'بررسی' : 'جزئیات'}
                            </a>
                          </td>
                          <td>{d.ownerName || 'نام مدیر ثبت نشده'}</td>
                          <td>{formatGiB(d.soldBytes)}</td>
                          <td>{formatInteger(d.amountToman)}</td>
                          {reports && (
                            <td>
                              {formatGiB(d.periodSoldBytes)} ·{' '}
                              {formatInteger(d.periodAmountToman)} تومان
                            </td>
                          )}
                          <td>
                            {d.pending
                              ? `جمع موقت · ${formatInteger(String(d.pending))} مورد در انتظار تصمیم`
                              : !reports
                                ? 'رفع ابهام شده'
                                : period === 'day'
                                  ? 'آمادهٔ ارسال'
                                  : 'بدون ابهام ثبت‌شده'}
                          </td>
                          {!reports && (
                            <TelegramReportRowAction
                              adminId={d.admin}
                              adminName={d.ownerName || 'نام مدیر ثبت نشده'}
                              period="day"
                              day={d.day}
                              from=""
                              to=""
                              pending={d.pending}
                              disabled={busy}
                            />
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {!days.length && !error && (
                  <p className="empty">
                    {busy
                      ? 'در حال بارگیری…'
                      : reports
                        ? 'صورتحسابی برای این بازه ثبت نشده است.'
                        : 'روزی با سابقهٔ ابهام برای این فیلتر پیدا نشد.'}
                  </p>
                )}
                <div className="statement-pagination">
                  <button
                    disabled={busy || reportOffset === 0}
                    onClick={() => setReportOffset(reportOffset - 25)}
                  >
                    قبلی
                  </button>
                  <button
                    disabled={busy || days.length <= 25}
                    onClick={() => setReportOffset(reportOffset + 25)}
                  >
                    بعدی
                  </button>
                </div>
              </section>
            )}
            {queue && (
              <ReviewQueue
                rows={page.rows}
                packages={packages}
                busy={busy}
                failed={!!error}
                offset={offset}
                next={page.nextOffset}
                navigate={setOffset}
                saved={() => {
                  setOffset(0);
                  setRevision((v) => v + 1);
                }}
              />
            )}
          </>
        )}{' '}
      </main>
    </>
  );
}
