import { useState } from 'react';
export const outcomes = {
  POSTED: 'محاسبه‌شده',
  MANUAL: 'تعیین تکلیف دستی',
  PENDING: 'دارای ابهام',
  WAITING: 'در انتظار محاسبه',
  NONFINANCIAL: 'غیرمالی',
  UNKNOWN: 'نامشخص',
};
export function EventFilters({
  issues = false,
  initial = '',
  actions,
  codes,
  disabled,
  apply,
  children,
  count,
  values,
}: {
  issues?: boolean;
  initial?: string;
  actions: Record<string, string>;
  codes: Record<string, string>;
  disabled: boolean;
  children?: React.ReactNode;
  count: number;
  values: string;
  apply: (v: string) => void;
}) {
  const [revision, reset] = useState(0);
  const current = new URLSearchParams(values);
  function options(key: string, title: string, list: Record<string, string>) {
    return (
      <label>
        {title}
        <select name={key} defaultValue={current.get(key) ?? ''}>
          <option value="">همه</option>
          {Object.entries(list).map(([v, t]) => (
            <option key={v} value={v}>
              {t}
            </option>
          ))}
        </select>
      </label>
    );
  }
  return (
    <details className="more-filters">
      <summary>
        {issues
          ? 'فیلترهای پیشرفتهٔ خطاهای پردازش'
          : 'فیلترهای پیشرفتهٔ رویدادها'}
        {count > 0 && (
          <span className="badge">
            {count.toLocaleString('fa-IR')} فیلتر فعال
          </span>
        )}
      </summary>
      {children}
      <form
        key={revision}
        onSubmit={(e) => {
          e.preventDefault();
          const p = new URLSearchParams();
          new FormData(e.currentTarget).forEach((v, k) => {
            if (typeof v === 'string' && v.trim()) p.set(k, v.trim());
          });
          apply(p.toString());
        }}
      >
        <fieldset disabled={disabled} className="filters">
          <label>
            نام کاربر
            <input
              name="account"
              defaultValue={current.get('account') ?? ''}
              maxLength={255}
            />
          </label>
          <label>
            مدیر مالک
            <input
              name="owner"
              defaultValue={current.get('owner') ?? ''}
              maxLength={255}
            />
          </label>
          <label>
            انجام‌دهنده
            <input
              name="actor"
              defaultValue={current.get('actor') ?? ''}
              maxLength={255}
            />
          </label>
          {issues ? (
            <>
              {options('issueState', 'وضعیت خطا', {
                open: 'باز',
                resolved: 'برطرف‌شده',
              })}
              {options('code', 'نوع خطا', codes)}
              {options('issueAction', 'عملیات مرتبط', actions)}
            </>
          ) : (
            <>
              {options('userStatus', 'وضعیت حساب', {
                active: 'فعال',
                on_hold: 'معلق',
                limited: 'اتمام حجم',
                disabled: 'غیرفعال',
                expired: 'منقضی',
              })}
              {options('receipt', 'وضعیت دریافت', {
                READY_FOR_ACCOUNTING: 'معتبر',
                NEEDS_REVIEW: 'نیازمند بررسی',
                IGNORED_NON_FINANCIAL: 'غیرمالی',
              })}
              {options('outcome', 'نتیجه حسابداری', outcomes)}
            </>
          )}
          <button>اعمال فیلتر</button>
          <button
            type="button"
            className="secondary"
            onClick={() => {
              reset(revision + 1);
              apply(initial ? 'issueState=open' : '');
            }}
          >
            بازنشانی
          </button>
        </fieldset>
      </form>
    </details>
  );
}
