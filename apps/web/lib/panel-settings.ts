import 'server-only';
import { cache } from 'react';
import { cookies } from 'next/headers';
import type { ReportCalendar } from './report-calendar';
export type Preferences = {
  systemName: string;
  filterCalendar: ReportCalendar;
  revision: string;
  accounting: {
    zone: string;
    weekStart: string;
    reportCalendar: string;
    shadow: boolean;
    replayCredit: boolean;
    replayWindow: number;
    nightlyWindow: number;
    graceMinutes: number;
  };
};
export const panelSettings = cache(async (): Promise<Preferences | null> => {
  const token = (await cookies()).get('__Host-fair_owner')?.value;
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  try {
    const result = await fetch(
      'http://owner-api:3001/api/v1/owner/settings/general',
      {
        cache: 'no-store',
        headers: { Cookie: '__Host-fair_owner=' + token },
        signal: AbortSignal.timeout(3000),
      },
    );
    if (!result.ok) return null;
    return (await result.json()) as Preferences;
  } catch {
    return null;
  }
});
