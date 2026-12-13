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

export function generateMetadata(): Metadata {
  return {
    title: `${systemName()} | پنل مدیریت`,
    description: `داشبورد فارسی مدیریت ${systemName()}`,
  };
}

export default function RootLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="fa" dir="rtl">
      <body>
        <SystemNameProvider name={systemName()}>
          <FilterCalendar
            defaultValue={
              process.env.FAIR_FILTER_CALENDAR === 'gregorian'
                ? 'gregorian'
                : 'jalali'
            }
          >
            <ToastProvider>{children}</ToastProvider>
          </FilterCalendar>
        </SystemNameProvider>
      </body>
    </html>
  );
}
