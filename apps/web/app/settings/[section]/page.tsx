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
  return (
    <>
      <OwnerHeader active="settings" />
      <main className="dashboard settings-main">
        {section === 'general' ? (
          <GeneralSettings settings={await panelSettings()} />
        ) : section === 'webhook' ? (
          <section className="settings-catalog">
            <div className="settings-heading">
              <div>
                <p className="eyebrow">پنل مدیریت / تنظیمات</p>
                <h1>وبهوک</h1>
              </div>
            </div>
            <WebhookSettings />
          </section>
        ) : section === 'telegram' ? (
          <section className="settings-catalog">
            <div className="settings-heading">
              <div>
                <p className="eyebrow">پنل مدیریت / تنظیمات</p>
                <h1>ارسال گزارش تلگرام</h1>
              </div>
            </div>

            <TelegramSettings />
          </section>
        ) : section === 'security' ? (
          <>
            <div className="settings-heading">
              <div>
                <p className="eyebrow">پنل مدیریت / تنظیمات</p>
                <h1>امنیت حساب</h1>
              </div>
            </div>

            <ChangePassword />
          </>
        ) : section === 'initialization' ? (
          <section
            className="settings-catalog initialization-settings"
            aria-label="راه‌اندازی اولیه حسابداری"
          >
            <div className="stage" data-staging-billing-mode="no-live-billing">
              محیط آزمایشی · بدون تغییر موجودی واقعی
            </div>
            <div className="settings-heading">
              <div>
                <p className="eyebrow">پنل مدیریت / تنظیمات</p>
                <h1>راه‌اندازی اولیه</h1>
                <p className="muted">
                  دریافت و بازنشانی وضعیت اولیهٔ اکانت‌ها، بدون اتصال وب‌هوک و
                  بدون ثبت مالی.
                </p>
              </div>
            </div>

            <OpeningBaseline />
            <details className="catalog-source-panel">
              <summary>ابزار راه‌اندازی یک‌بارهٔ پکیج‌ها (در صورت نیاز)</summary>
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
      </main>
    </>
  );
}
