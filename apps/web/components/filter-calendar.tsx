'use client';
import { createContext, useContext, useState, type ReactNode } from 'react';
import type { Preferences } from '../lib/panel-settings';
import type { ReportCalendar } from '../lib/report-calendar';

const Context = createContext<ReportCalendar>('jalali');
export function FilterCalendar({
  defaultValue,
  children,
}: {
  defaultValue: ReportCalendar;
  children: ReactNode;
}) {
  return <Context.Provider value={defaultValue}>{children}</Context.Provider>;
}
export function useFilterCalendar() {
  return useContext(Context);
}

const weekdays: Record<string, string> = {
  SATURDAY: 'شنبه',
  SUNDAY: 'یکشنبه',
  MONDAY: 'دوشنبه',
  TUESDAY: 'سه‌شنبه',
  WEDNESDAY: 'چهارشنبه',
  THURSDAY: 'پنجشنبه',
  FRIDAY: 'جمعه',
};
export function GeneralSettings({
  settings,
}: {
  settings: Preferences | null;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!settings)
    return (
      <p role="alert">
        دریافت تنظیمات ناموفق بود. صفحه را دوباره بارگذاری کنید.
      </p>
    );
  const a = settings.accounting;
  return (
    <section className="settings-catalog">
      <div className="settings-heading">
        <h1>تنظیمات عمومی</h1>
      </div>
      <form
        className="filters"
        onSubmit={(e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          void (async () => {
            setBusy(true);
            setError('');
            try {
              const result = await fetch('/api/v1/owner/settings/general', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'X-Fair-CSRF': '1',
                },
                body: JSON.stringify({
                  revision: settings.revision,
                  systemName: form.get('systemName'),
                  filterCalendar: form.get('filterCalendar'),
                }),
                signal: AbortSignal.timeout(10000),
              });
              if (result.status === 401) {
                location.assign('/login');
                return;
              }
              if (result.ok) {
                location.reload();
                return;
              }
              setError(
                result.status === 409
                  ? 'تنظیمات تغییر کرده است. صفحه را دوباره بارگذاری کنید.'
                  : 'ذخیره انجام نشد. نام و تقویم را بررسی کنید.',
              );
            } catch {
              setError('ارتباط با سرور برقرار نشد.');
            } finally {
              setBusy(false);
            }
          })();
        }}
      >
        <label>
          نام سامانه
          <input
            required
            name="systemName"
            maxLength={80}
            defaultValue={settings.systemName}
          />
        </label>
        <label>
          تقویم انتخاب تاریخ فیلترها
          <select name="filterCalendar" defaultValue={settings.filterCalendar}>
            <option value="jalali">شمسی</option>
            <option value="gregorian">میلادی</option>
          </select>
        </label>
        <button disabled={busy}>
          {busy ? 'در حال ذخیره…' : 'ذخیره تنظیمات عمومی'}
        </button>
      </form>
      {error && <p role="alert">{error}</p>}
      <p className="muted">
        تقویم فیلترها در همه مرورگرها یکسان است. نام جدید روی گزارش‌های تازه
        تلگرام هم نمایش داده می‌شود.
      </p>
      <section className="table-card">
        <div className="section-heading">
          <h2>تنظیمات حسابداری</h2>
          <span className="badge">فقط نمایش</span>
        </div>
        <dl className="finance-facts">
          {[
            ['حسابداری سایه', a.shadow ? 'فعال' : 'غیرفعال'],
            ['منطقه زمانی', a.zone],
            ['شروع هفته', weekdays[a.weekStart] ?? a.weekStart],
            [
              'تقویم گزارش آرشیو',
              a.reportCalendar === 'jalali' ? 'شمسی' : 'میلادی',
            ],
            [
              'تطبیق ویرایش و ریست در ثبت شبانه',
              a.nightlyWindow.toLocaleString('fa-IR') + ' ثانیه',
            ],
            [
              'تطبیق در بازپخش',
              a.replayWindow.toLocaleString('fa-IR') + ' ثانیه',
            ],
            [
              'مهلت دریافت پس از نیمه‌شب',
              a.graceMinutes.toLocaleString('fa-IR') + ' دقیقه',
            ],
            ['اعتبار حذف در بازپخش', a.replayCredit ? 'فعال' : 'غیرفعال'],
          ].map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        <a className="v-link" href="/settings/telegram">
          تنظیم ساعت بستن حساب ←
        </a>
      </section>
    </section>
  );
}
