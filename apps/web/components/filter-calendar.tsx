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
    <section className="prefs-general">
      <form
        className="filters prefs-fields"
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
          <small>نام پنل و گزارش‌های جدید تلگرام</small>
        </label>
        <label>
          تقویم انتخاب تاریخ فیلترها
          <select name="filterCalendar" defaultValue={settings.filterCalendar}>
            <option value="jalali">شمسی</option>
            <option value="gregorian">میلادی</option>
          </select>
          <small>فقط برای انتخاب تاریخ در فیلترها</small>
        </label>
        <button disabled={busy}>
          {busy ? 'در حال ذخیره…' : 'ذخیره تنظیمات عمومی'}
        </button>
      </form>
      {error && <p role="alert">{error}</p>}
      <section className="table-card">
        <div className="section-heading">
          <h2>تنظیمات حسابداری</h2>
          <span className="badge">فقط نمایش</span>
        </div>
        <dl className="finance-facts">
          {[
            [
              'حسابداری سایه',
              a.shadow ? 'فعال' : 'غیرفعال',
              'ثبت آزمایشی حسابداری بدون دریافت وجه واقعی.',
            ],
            ['منطقه زمانی', a.zone, 'مبنای ساعت بستن حساب و ارسال خودکار.'],
            [
              'شروع هفته',
              weekdays[a.weekStart] ?? a.weekStart,
              'اولین روز هر دورهٔ گزارش هفتگی.',
            ],
            [
              'تقویم گزارش آرشیو',
              a.reportCalendar === 'jalali' ? 'شمسی' : 'میلادی',
              'مبنای دوره‌های آرشیو، مستقل از تقویم فیلترها.',
            ],
            [
              'تطبیق ویرایش و ریست در ثبت شبانه',
              a.nightlyWindow.toLocaleString('fa-IR') + ' ثانیه',
              'حداکثر فاصله برای بررسی ارتباط ویرایش و ریست در ثبت شبانه.',
            ],
            [
              'تطبیق در بازپخش',
              a.replayWindow.toLocaleString('fa-IR') + ' ثانیه',
              'بازهٔ بررسی ارتباط رویدادها هنگام پردازش دوبارهٔ آرشیو.',
            ],
            [
              'مهلت دریافت پس از نیمه‌شب',
              a.graceMinutes.toLocaleString('fa-IR') + ' دقیقه',
              'فرصت رسیدن رویدادهای روز قبل پس از نیمه‌شب.',
            ],
            [
              'اعتبار حذف در بازپخش',
              a.replayCredit ? 'فعال' : 'غیرفعال',
              'بررسی اعتبار آخرین خرید قابل اثبات هنگام حذف حساب در بازپخش.',
            ],
          ].map(([label, value, hint]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>
                {value}
                <small>{hint}</small>
              </dd>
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
