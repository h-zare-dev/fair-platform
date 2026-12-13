'use client';
import { ToastFeedback } from './feedback-toast';

import { useState } from 'react';
import { ThemeToggle } from './theme-toggle';
import { SystemWordmark } from './system-name';

import { usePathname } from 'next/navigation';
import { Icon } from './icon';
import { useBadges, type Counts } from './badges';
import { views, type View } from '../lib/views';
import { formatInteger } from '../lib/traffic';
const settings = {
  packages: 'پکیج‌ها',
  groups: 'گروه‌های مدیران',
  telegram: 'تلگرام',
  webhook: 'وبهوک',
  initialization: 'راه‌اندازی اولیه',
  security: 'امنیت حساب',
};
export function OwnerHeader({
  active,
  view,
  select,
  counts,
}: {
  active: 'dashboard' | 'reports' | 'settings';
  view?: View;
  select?: (key: View) => void;
  counts?: Counts;
}) {
  const path = usePathname();
  const [open, toggle] = useState(false);
  const fetched = useBadges(!counts);
  const { issues, ambiguities } = counts ?? fetched;
  const [error, setError] = useState('');
  async function logout() {
    setError('');
    try {
      const r = await fetch('/api/v1/owner/auth/logout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Fair-CSRF': '1' },
        body: '{}',
        signal: AbortSignal.timeout(10000),
      });
      if (r.ok || r.status === 401) window.location.assign('/login');
      else setError('خروج از حساب انجام نشد؛ دوباره تلاش کنید.');
    } catch {
      setError('خروج از حساب انجام نشد؛ دوباره تلاش کنید.');
    }
  }
  return (
    <>
      <header className="topbar">
        <a className="wordmark owner-home-link" href="/dashboard">
          <SystemWordmark />
        </a>
        <button
          className="secondary v-menu"
          aria-expanded={open}
          aria-controls="rail"
          onClick={() => toggle(!open)}
        >
          <Icon name="menu" /> منو
        </button>
        <nav
          id="rail"
          className="v-rail"
          data-open={open}
          aria-label="ناوبری اصلی"
        >
          <small>نمای کلی</small>
          <a
            href="/dashboard"
            aria-current={path === '/dashboard' ? 'page' : undefined}
          >
            <Icon name="dashboard" />
            داشبورد
          </a>
          <a
            href="/events"
            aria-current={path === '/events' ? 'page' : undefined}
          >
            <Icon name="events" />
            تاریخچه رویدادها
            {issues && issues !== '0' && (
              <b className="danger-count" aria-label="خطاهای باز">
                {formatInteger(issues)}
              </b>
            )}
          </a>
          <a
            href="/accounting/ambiguities"
            aria-current={
              path === '/accounting/ambiguities' ? 'page' : undefined
            }
          >
            <Icon name="ambiguities" />
            ابهامات
            {ambiguities && ambiguities !== '0' && (
              <b className="warning-count">{formatInteger(ambiguities)}</b>
            )}
          </a>
          <details open={active !== 'settings'}>
            <summary>
              <Icon name="reports" />
              گزارش‌ها
            </summary>
            {(Object.keys(views) as View[]).map((key) =>
              select ? (
                <button
                  key={key}
                  type="button"
                  aria-pressed={key === view}
                  onClick={() => {
                    select(key);
                    toggle(false);
                  }}
                >
                  {views[key]}
                </button>
              ) : (
                <a
                  key={key}
                  href={key === 'admins' ? '/reports' : '/reports?view=' + key}
                >
                  {views[key]}
                </a>
              ),
            )}
          </details>
          <small>تنظیمات</small>
          {(Object.keys(settings) as (keyof typeof settings)[]).map((key) => (
            <a
              key={key}
              href={'/settings/' + key}
              aria-current={path === '/settings/' + key ? 'page' : undefined}
            >
              <Icon name={key} />
              {settings[key]}
            </a>
          ))}
        </nav>
        <div className="topbar-actions">
          <ThemeToggle />
          <button className="secondary" onClick={() => void logout()}>
            خروج از حساب
          </button>
        </div>
      </header>
      <ToastFeedback text={error} tone="error" />
    </>
  );
}
