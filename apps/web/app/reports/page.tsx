import { redirect } from 'next/navigation';
import { ownerSession } from '../../lib/session';
import { WebhookReports } from '../../components/webhook-reports';

export const dynamic = 'force-dynamic';

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await ownerSession();
  if (session === 'anonymous') redirect('/login');
  if (session === 'unavailable')
    return (
      <main className="login-shell">
        <h1>پنل گزارش‌ها در دسترس نیست</h1>
        <p role="alert">نشست شما قابل تأیید نیست. لطفاً دوباره تلاش کنید.</p>
        <a href="/reports">تلاش دوباره</a>
      </main>
    );
  const input = await searchParams;
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(input))
    if (typeof v === 'string') params.set(k, v);
  const view = params.get('view') ?? '';
  if (['ambiguities', 'manual', 'blocked'].includes(view)) {
    if (view === 'manual') params.set('effect', 'zero');
    params.set('view', view === 'ambiguities' ? 'open' : view);
    redirect('/accounting/ambiguities?' + params.toString());
  }
  if (view === 'nonfinancial') {
    params.set('view', 'transactions');
    params.set('effect', 'nonfinancial');
    redirect('/reports?' + params.toString());
  }
  return <WebhookReports />;
}
