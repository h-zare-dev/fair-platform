'use client';
import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import type { ReportCalendar } from '../lib/report-calendar';

type Preference = ReportCalendar | 'server';
const key = 'fair.filterCalendar';
const Context = createContext<{
  defaultValue: ReportCalendar;
  choice: Preference;
  change: (v: Preference) => void;
  error: boolean;
}>({
  defaultValue: 'jalali',
  choice: 'server',
  change: () => {},
  error: false,
});
export function FilterCalendar({
  defaultValue,
  children,
}: {
  defaultValue: ReportCalendar;
  children: ReactNode;
}) {
  const [choice, setChoice] = useState<Preference>('server');
  const [error, setError] = useState(false);
  useEffect(() => {
    function read() {
      try {
        const v = localStorage.getItem(key);
        setChoice(v === 'gregorian' || v === 'jalali' ? v : 'server');
      } catch {
        setError(true);
      }
    }
    read();
    window.addEventListener('storage', read);
    return () => window.removeEventListener('storage', read);
  }, []);
  function change(v: Preference) {
    try {
      if (v === 'server') localStorage.removeItem(key);
      else localStorage.setItem(key, v);
      setChoice(v);
      setError(false);
    } catch {
      setError(true);
    }
  }
  return (
    <Context.Provider value={{ defaultValue, choice, change, error }}>
      {children}
    </Context.Provider>
  );
}
export function useFilterCalendar() {
  const { choice, defaultValue } = useContext(Context);
  return choice === 'server' ? defaultValue : choice;
}
export function GeneralSettings() {
  const { choice, defaultValue, change, error } = useContext(Context);
  return (
    <section className="settings-catalog">
      <div className="settings-heading">
        <h1>تنظیمات عمومی</h1>
      </div>
      <div className="filters">
        <label>
          تقویم انتخاب تاریخ فیلترها
          <select
            value={choice}
            onChange={(e) => change(e.target.value as Preference)}
          >
            <option value="server">
              پیش‌فرض سرور ({defaultValue === 'jalali' ? 'شمسی' : 'میلادی'})
            </option>
            <option value="jalali">شمسی</option>
            <option value="gregorian">میلادی</option>
          </select>
        </label>
        <p className="muted">
          انتخاب شما در این مرورگر ذخیره می‌شود. تاریخ گزارش‌ها و دوره‌های
          حسابداری ثابت می‌مانند.
        </p>
      </div>
      {error && <p role="alert">ذخیره‌سازی در این مرورگر در دسترس نیست.</p>}
    </section>
  );
}
