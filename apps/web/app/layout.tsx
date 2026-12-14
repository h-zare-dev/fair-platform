import { panelSettings } from '../lib/panel-settings';
import './globals.css';
import './owner.css';
import { ToastProvider } from '../components/feedback-toast';
import { FilterCalendar } from '../components/filter-calendar';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { SystemNameProvider } from '../components/system-name';

export const dynamic = 'force-dynamic';

function systemName() {
  return process.env.FAIR_SYSTEM_NAME?.trim() || 'اینترنت عادلانه';
}

export async function generateMetadata(): Promise<Metadata> {
  const name = (await panelSettings())?.systemName ?? systemName();
  return {
    title: `${name} | پنل مدیریت`,
    description: `داشبورد فارسی مدیریت ${name}`,
  };
}

export default async function RootLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  const panel = await panelSettings();
  return (
    <html lang="fa" dir="rtl">
      <body>
        <SystemNameProvider name={panel?.systemName ?? systemName()}>
          <FilterCalendar
            defaultValue={
              panel?.filterCalendar ??
              (process.env.FAIR_FILTER_CALENDAR === 'gregorian'
                ? 'gregorian'
                : 'jalali')
            }
          >
            <ToastProvider>{children}</ToastProvider>
          </FilterCalendar>
        </SystemNameProvider>
      </body>
    </html>
  );
}
