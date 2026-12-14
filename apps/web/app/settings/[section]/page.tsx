import { SettingsHeader } from '../../../components/settings-header';
import { panelSettings } from '../../../lib/panel-settings';
import { GeneralSettings } from '../../../components/filter-calendar';
import { notFound, redirect } from 'next/navigation';
import { ownerSession } from '../../../lib/session';
import { CatalogManagement } from '../../../components/catalog';
import { OwnerHeader } from '../../../components/owner-header';
import { OpeningBaseline } from '../../../components/opening-baseline';
import { CatalogBootstrap } from '../../../components/catalog-bootstrap';
import { WebhookSettings } from '../../../components/webhook-settings';
import { ChangePassword } from '../../../components/change-password';
import { TelegramSettings } from '../../../components/telegram-settings';

export const dynamic = 'force-dynamic';

export default async function SettingsSectionPage({
  params,
}: {
  params: Promise<{ section: string }>;
}) {
  const { section } = await params;
  if (
    section !== 'general' &&
    section !== 'packages' &&
    section !== 'groups' &&
    section !== 'initialization' &&
    section !== 'security' &&
    section !== 'webhook' &&
    section !== 'telegram'
  )
    notFound();
  const session = await ownerSession();
  if (session === 'anonymous') redirect('/login');
  if (session === 'unavailable')
    return (
      <main className="login-shell">
        <h1>تنظیمات در دسترس نیست</h1>
        <p role="alert">نشست شما قابل تأیید نیست. لطفاً دوباره تلاش کنید.</p>
        <a href="/settings/packages">تلاش دوباره</a>
      </main>
    );
  const settings = await panelSettings();
  return (
    <>
      <OwnerHeader active="settings" />
      <main className="dashboard settings-main">
        <SettingsHeader section={section} settings={settings} />
        <div className="settings-catalog">
          {section === 'general' ? (
            <GeneralSettings settings={settings} />
          ) : section === 'webhook' ? (
            <WebhookSettings />
          ) : section === 'telegram' ? (
            <TelegramSettings />
          ) : section === 'security' ? (
            <ChangePassword />
          ) : section === 'initialization' ? (
            <section
              className="initialization-settings"
              aria-label="راه‌اندازی اولیه حسابداری"
            >
              <OpeningBaseline />
              <details className="catalog-source-panel">
                <summary>
                  ابزار راه‌اندازی یک‌بارهٔ پکیج‌ها (در صورت نیاز)
                </summary>
                <p className="muted">
                  اگر پکیج‌ها و گروه‌ها از قبل ثبت شده‌اند، نیازی به اجرای مجدد
                  این ابزار نیست. ثبت دوباره روی تنظیمات موجود مسدود است.
                </p>
                <CatalogBootstrap />
              </details>
            </section>
          ) : (
            <CatalogManagement section={section} />
          )}
        </div>
      </main>
    </>
  );
}
