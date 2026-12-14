'use client';
import { Icon } from './icon';
import { useToast } from './feedback-toast';
import { useEffect, useState } from 'react';

export function WebhookSettings() {
  const [url, setUrl] = useState('');
  const notify = useToast();
  const [received, setReceived] = useState<string>();
  useEffect(() => {
    const abort = new AbortController();
    void fetch('/api/v1/owner/operations/summary?window=24h&source=primary', {
      signal: abort.signal,
      cache: 'no-store',
    })
      .then(async (r) => {
        if (r.ok)
          setReceived(
            ((await r.json()) as { receivedBatches: string }).receivedBatches,
          );
      })
      .catch(() => {});
    return () => abort.abort();
  }, []);
  useEffect(() => {
    setUrl(new URL('/api/v1/owner/webhook/pasarguard', location.origin).href);
  }, []);

  async function copy(secret: boolean) {
    try {
      let value = url;
      if (secret) {
        const response = await fetch(
          '/api/v1/owner/settings/webhook/credential',
          {
            method: 'POST',
            cache: 'no-store',
            headers: { 'Content-Type': 'application/json', 'x-fair-csrf': '1' },
            body: '{}',
          },
        );
        if (response.status === 401) {
          location.assign('/login');
          return;
        }
        if (!response.ok) {
          notify(
            response.status === 503
              ? 'رمز وب‌هوک روی سرور تنظیم نشده است.'
              : 'دریافت رمز ناموفق بود.',
            'error',
          );
          return;
        }
        const credential: unknown = await response.json();
        if (
          typeof credential !== 'object' ||
          credential === null ||
          !('secret' in credential) ||
          typeof credential.secret !== 'string' ||
          !credential.secret
        ) {
          notify('پاسخ سرور شامل رمز وب‌هوک معتبر نیست.', 'error');
          return;
        }
        value = credential.secret;
      }
      await navigator.clipboard.writeText(value);
      notify(secret ? 'رمز وب‌هوک کپی شد.' : 'آدرس وب‌هوک کپی شد.', 'success');
    } catch {
      notify(
        'کپی انجام نشد. دسترسی مرورگر به کلیپ‌بورد را بررسی کنید.',
        'error',
      );
    }
  }
  return (
    <section className="table-card prefs-hook">
      <h2>وب‌هوک پاسارگارد</h2>
      <p>
        آدرس و رمز را در وبهوک دوم پاسارگارد وارد کنید. رمز فقط هنگام کپی دریافت
        می‌شود.
      </p>
      <input aria-label="آدرس وب‌هوک" dir="ltr" readOnly value={url} />
      <div className="webhook-copy-actions">
        <button disabled={!url} onClick={() => void copy(false)}>
          <Icon name="copy" /> کپی آدرس
        </button>
        <button onClick={() => void copy(true)} className="secondary">
          <Icon name="key" />
          کپی رمز وب‌هوک
        </button>
      </div>
      <p>
        دسته‌های دریافتی در ۲۴ ساعت اخیر ·{' '}
        {received === undefined
          ? '—'
          : Number(received).toLocaleString('fa-IR')}
      </p>
      <a className="v-link" href="/events">
        <Icon name="events" />
        مشاهدهٔ رویدادهای وبهوک
      </a>
    </section>
  );
}
