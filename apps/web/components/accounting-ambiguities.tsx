'use client';
import { ToastFeedback, useToast } from './feedback-toast';
import { useEffect, useState } from 'react';
import { ReportAdminFilter } from './report-admin-filter';
import { ReportDateRangePicker } from './report-date-range-picker';
import { shadowReasons as names } from '../lib/shadow-reasons';
import { useSearchParams } from 'next/navigation';
import { WebhookReports } from './webhook-reports';
import {
  reportDateFromJalali,
  reportDateToJalali,
  type ReportCalendar,
} from '../lib/report-calendar';
import { actions } from '../lib/views';
import { OwnerHeader } from './owner-header';
import { TelegramReportRowAction } from './telegram-report-delivery';
import { formatGiB, formatInteger, formatUtc } from '../lib/traffic';

const diagnosticText: Record<string, string> = {
  MULTIPLE_CHANGES:
    'در زمان بستن روز، بیش از دو رویداد ویرایش یا ریست برای این حساب وجود داشت.',
  NO_SINGLE_PAIR: 'در زمان بستن روز دقیقاً یک ویرایش و یک ریست وجود نداشت.',
  SOURCE_REVIEW: 'حداقل یکی از دو وبهوک برای بررسی حسابداری آماده نبود.',
  PAIR_WINDOW: 'فاصلهٔ دو رویداد بیش از پنج دقیقه است.',
  DURATION_CONFLICT: 'وبهوک‌ها دو مدت متفاوت ثبت کرده‌اند.',
  CHECK_CLOSE_TARIFF:
    'در زمان بستن روز، نرخ گیگی یکتا برای این مدیر یافت نشد. تخصیص تعرفه و عضویت مدیر در آن تاریخ را بررسی کنید.',
  CHECK_CLOSE_PAIR:
    'یک ویرایش و یک ریست در بازه پیدا شد. علت دقیق در ثبت قدیمی ذخیره نشده است.',
};
interface Case {
  eventId: string;
  accountId: string;
  rateAssignmentId: string | null;
  rateTomanPerGib: string | null;
  accountName: string | null;
  ownerName: string | null;
  actorName: string | null;
  action: string;
  code: string;
  diagnostic?: string;
  sourceInstanceId: string;
  billingAdminId: string;
  localDay: string;
  dataLimitBytes: string;
  durationDays: number | null;
  sourceTimestamp: string;
  detectedAt: string;
}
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
  const [calendar, setCalendar] = useState<ReportCalendar>('jalali');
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
  const [now, clock] = useState(0);
  useEffect(() => {
    clock(Date.now());
    const timer = setInterval(() => clock(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);
  const [admin, setAdmin] = useState(params.get('admin') ?? '');
  const [adminName, setAdminName] = useState(params.get('name') ?? admin);
  const [reason, setReason] = useState('');
  const [day, setDay] = useState(readDate('from'));
  const [applied, setApplied] = useState({
    source: 'primary',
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
  const [selected, setSelected] = useState<string[]>([]);
  const [packageId, setPackageId] = useState('');
  const [packages, setPackages] = useState<
    { id: string; name: string; packageBytes?: string; amountToman?: string }[]
  >([]);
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
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const notify = useToast();
  useEffect(() => {
    if (manual) return;
    let active = true;
    setBusy(true);
    setSelected([]);
    setError('');
    const params = new URLSearchParams({
      ...Object.fromEntries(Object.entries(applied).filter(([, v]) => v)),
      offset: String(offset),
      limit: '25',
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
              packageBytes?: string;
              amountToman?: string;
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
  const selection = page.rows.filter((r) => selected.includes(r.eventId));
  const first = selection[0];
  const rate =
    first?.rateAssignmentId &&
    first.rateTomanPerGib &&
    BigInt(first.dataLimitBytes) > 0n &&
    selection.every(
      (r) =>
        r.accountId === first.accountId &&
        r.billingAdminId === first.billingAdminId &&
        r.localDay === first.localDay &&
        r.sourceInstanceId === first.sourceInstanceId &&
        r.dataLimitBytes === first.dataLimitBytes &&
        r.rateAssignmentId === first.rateAssignmentId,
    )
      ? first
      : null;
  async function decide(chosen: string | null, rateAssignmentId?: string) {
    setSaving(true);
    setError('');
    try {
      const response = await fetch(
        '/api/v1/owner/operations/accounting/review',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-fair-csrf': '1' },
          body: JSON.stringify({
            id: crypto.randomUUID(),
            eventIds: selected,
            packageId: chosen,
            rateAssignmentId,
          }),
        },
      );
      if (!response.ok) throw new Error();
      window.dispatchEvent(new Event('fair-review'));
      notify('تصمیم رفع ابهام ثبت شد.', 'success');
      setRevision((v) => v + 1);
    } catch {
      setError(
        'تصمیم ثبت نشد. رویدادهای یک حساب، یک مدیر و یک روز را انتخاب کنید.',
      );
    } finally {
      setSaving(false);
    }
  }
  const chosen = packages.find((p) => p.id === packageId);
  const pair = page.rows.filter((i) => selected.includes(i.eventId));
  const [a, b] = pair;
  const gap =
    pair.length === 2 &&
    a.accountId === b.accountId &&
    a.billingAdminId === b.billingAdminId &&
    a.localDay === b.localDay &&
    ['user_updated', 'data_usage_reset'].every((action) =>
      pair.some((i) => i.action === action),
    )
      ? Math.abs(
          Date.parse(a.sourceTimestamp) - Date.parse(b.sourceTimestamp),
        ) / 1000
      : null;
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
                  admin,
                  reason,
                  from: day,
                  to: until,
                  action,
                });
              }}
            >
              <ReportAdminFilter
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
                timeZone="Asia/Tehran"
                weekStart="SATURDAY"
                from={day && reportDateFromJalali(day, calendar)}
                to={until && reportDateFromJalali(until, calendar)}
                onChange={(v, end) => {
                  setDay(v && reportDateToJalali(v, calendar));
                  setUntil(end && reportDateToJalali(end, calendar));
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
                          <td>{d.ownerName || formatInteger(d.admin)}</td>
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
                              adminName={d.ownerName || d.admin}
                              period="day"
                              day={d.day}
                              from=""
                              to=""
                              pending={d.pending}
                              disabled={saving || busy}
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
              <>
                <section className="table-card">
                  <div className="section-heading">
                    <h2>موارد نیازمند بررسی</h2>
                    {gap !== null && (
                      <strong className="badge">
                        فاصلهٔ ویرایش و ریست{' '}
                        {formatInteger(Math.floor(gap / 60))} دقیقه و{' '}
                        {formatInteger(Math.floor(gap % 60))} ثانیه
                      </strong>
                    )}
                    {rate && (
                      <button
                        disabled={saving || busy}
                        onClick={() =>
                          void decide(null, rate.rateAssignmentId!)
                        }
                      >
                        تأیید یک تمدید · {formatGiB(rate.dataLimitBytes)} ×{' '}
                        {formatInteger(rate.rateTomanPerGib!)} تومان ={' '}
                        {formatInteger(
                          (BigInt(rate.dataLimitBytes) *
                            BigInt(rate.rateTomanPerGib!) +
                            1073741823n) /
                            1073741824n,
                        )}{' '}
                        تومان
                      </button>
                    )}
                    {packages.length > 0 && (
                      <>
                        {' '}
                        <label>
                          بسته{' '}
                          <select
                            value={packageId}
                            onChange={(e) => setPackageId(e.target.value)}
                          >
                            <option value="">انتخاب بسته</option>
                            {packages.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name}
                              </option>
                            ))}
                          </select>
                          {chosen?.amountToman && chosen.packageBytes && (
                            <small>
                              {formatGiB(chosen.packageBytes)} ·{' '}
                              {formatInteger(chosen.amountToman)} تومان
                            </small>
                          )}
                        </label>
                        <button
                          disabled={
                            busy || saving || !selected.length || !packageId
                          }
                          onClick={() => void decide(packageId)}
                        >
                          ثبت یک بسته
                        </button>
                      </>
                    )}
                    <button
                      disabled={busy || saving || !selected.length}
                      onClick={() => void decide(null)}
                    >
                      بدون اثر مالی
                    </button>
                  </div>
                  {busy ? (
                    <p className="empty">در حال بارگیری…</p>
                  ) : page.rows.length === 0 ? (
                    <p className="empty">
                      ابهامی با این فیلتر ثبت نشده است. وضعیت دریافت و اجرای
                      شبانه را جداگانه بررسی کنید.
                    </p>
                  ) : (
                    <div className="table-scroll">
                      <table>
                        <thead>
                          <tr>
                            <th>انتخاب</th>
                            <th>حساب و عملیات</th>
                            <th>نوع ابهام</th>
                            <th>مدیر مالک و روز</th>
                            <th>حجم و مدت</th>
                            <th>زمان رویداد</th>
                            <th>شناسهٔ رویداد</th>
                          </tr>
                        </thead>
                        <tbody>
                          {page.rows.map((item) => (
                            <tr
                              key={item.eventId}
                              data-selected={selected.includes(item.eventId)}
                            >
                              <td>
                                <input
                                  type="checkbox"
                                  aria-label={`انتخاب رویداد ${item.eventId}`}
                                  checked={selected.includes(item.eventId)}
                                  onChange={(e) =>
                                    setSelected(
                                      e.target.checked
                                        ? [...selected, item.eventId]
                                        : selected.filter(
                                            (id) => id !== item.eventId,
                                          ),
                                    )
                                  }
                                />
                              </td>
                              <td>
                                <strong>
                                  <bdi>
                                    {item.accountName || 'نام کاربری ثبت نشده'}
                                  </bdi>
                                </strong>
                                <small>
                                  شناسهٔ حساب: {formatInteger(item.accountId)}
                                </small>
                                <small>
                                  {item.action === 'user_updated'
                                    ? 'ویرایش کاربر'
                                    : item.action === 'data_usage_reset'
                                      ? 'بازنشانی مصرف'
                                      : item.action}
                                </small>
                              </td>
                              <td>
                                <strong className="warning-count">
                                  {names[item.code] ?? item.code}
                                </strong>
                                {now > 0 && (
                                  <small>
                                    مدت انتظار{' '}
                                    {formatInteger(
                                      Math.max(
                                        0,
                                        Math.floor(
                                          (now - Date.parse(item.detectedAt)) /
                                            3600000,
                                        ),
                                      ),
                                    )}{' '}
                                    ساعت
                                  </small>
                                )}
                                {item.diagnostic && (
                                  <small>
                                    {diagnosticText[item.diagnostic]}
                                  </small>
                                )}
                                <small>
                                  انجام‌دهنده:{' '}
                                  <bdi>{item.actorName || 'ثبت نشده'}</bdi>
                                </small>
                              </td>
                              <td>
                                <strong>
                                  <bdi>
                                    {item.ownerName || 'نام مدیر ثبت نشده'}
                                  </bdi>{' '}
                                  ({formatInteger(item.billingAdminId)})
                                </strong>
                                <small>{item.localDay}</small>
                              </td>
                              <td>
                                {formatGiB(item.dataLimitBytes)}
                                <small>
                                  {item.durationDays === null
                                    ? 'مدت روزانه در رویداد مشخص نیست'
                                    : `${formatInteger(item.durationDays)} روز`}
                                </small>
                              </td>
                              <td>
                                {formatUtc(item.sourceTimestamp)}
                                <small>
                                  ثبت ابهام: {formatUtc(item.detectedAt)}
                                </small>
                              </td>
                              <td>{formatInteger(item.eventId)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
                <div className="pagination">
                  <span>
                    این بخش مبلغ یا پکیج را حدس نمی‌زند و گزارش‌های بسته‌شده را
                    تغییر نمی‌دهد.
                  </span>
                  {offset > 0 && (
                    <button
                      className="secondary"
                      disabled={busy}
                      onClick={() => setOffset(Math.max(0, offset - 25))}
                    >
                      صفحهٔ قبل
                    </button>
                  )}
                  {page.nextOffset !== null && (
                    <button
                      className="secondary"
                      disabled={busy}
                      onClick={() => setOffset(page.nextOffset!)}
                    >
                      صفحهٔ بعد
                    </button>
                  )}
                </div>
              </>
            )}
          </>
        )}{' '}
      </main>
    </>
  );
}
