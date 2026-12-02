'use client';
import { useCallback, useEffect, useState } from 'react';

type Status = {
  enabled: boolean;
  copyToManagement: boolean;
  botConfigured: boolean;
  connection: {
    state: 'UNTESTED' | 'CONNECTED' | 'FAILED';
    testedAt: string | null;
    username: string | null;
  };
  sourceConfigured: boolean;
  managementConfigured: boolean;
  recipients: number;
  lastSync: string | null;
  lastSyncError: string | null;
  sendTime: string;
  syncTime: string;
  lastTestDelivery: Record<string, number>;
};
type Recipient = {
  adminId: string;
  username: string;
  syncedChatId: string | null;
  manualChatId: string | null;
  effectiveChatId: string | null;
  disabled: boolean;
};

const syncErrors: Record<string, string> = {
  SYNC_PERMISSION_DENIED:
    'کلید پاسارگارد مجوز خواندن جزئیات مدیران (admins:read) ندارد.',
  SYNC_UNAUTHORIZED: 'کلید API پاسارگارد معتبر نیست.',
  SYNC_INVALID_RESPONSE: 'ساختار پاسخ فهرست مدیران پاسارگارد نامعتبر است.',
  SYNC_CREDENTIAL_INVALID: 'فایل کلید API خالی یا نامعتبر است.',
};

function explainSyncError(code: string): string {
  return syncErrors[code] ? `${syncErrors[code]} (${code})` : code;
}

export function TelegramSettings() {
  const [settings, setSettings] = useState<Status | null>(null);
  const [recipients, setRecipients] = useState<Recipient[]>([]);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  const refresh = useCallback(async () => {
    const [a, b] = await Promise.all([
      fetch('/api/v1/owner/telegram/status', { cache: 'no-store' }),
      fetch('/api/v1/owner/telegram/recipients', { cache: 'no-store' }),
    ]);
    if (a.status === 401 || b.status === 401) {
      location.assign('/login');
      return;
    }
    if (!a.ok || !b.ok) throw new Error('خواندن تنظیمات تلگرام ناموفق بود.');
    const status = (await a.json()) as Status;
    const rows = (await b.json()) as Recipient[];
    setSettings(status);
    setRecipients(rows);
    setEdits(
      Object.fromEntries(rows.map((r) => [r.adminId, r.manualChatId ?? ''])),
    );
  }, []);
  useEffect(() => {
    void refresh().catch(() => setNotice('بارگذاری تنظیمات ناموفق بود.'));
  }, [refresh]);

  async function send(
    path: string,
    body: object,
    ok: (v: Record<string, unknown>) => string,
  ) {
    setBusy(true);
    setNotice('');
    try {
      const r = await fetch('/api/v1/owner/telegram/' + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Fair-CSRF': '1' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30000),
      });
      if (r.status === 401) {
        location.assign('/login');
        return;
      }
      const value = (await r.json()) as Record<string, unknown>;
      if (!r.ok)
        throw new Error(
          typeof value.message === 'string'
            ? explainSyncError(value.message)
            : 'خطای تلگرام',
        );
      setNotice(ok(value));
      await refresh();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'خطای ارتباط با سرور');
      if (path === 'sync') await refresh().catch(() => undefined);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="table-card" dir="rtl" aria-label="تنظیمات تلگرام">
      <h2>مدیریت ارسال تلگرام</h2>
      <p className="muted">
        همه تنظیمات زمان و سرعت از ENV خوانده می‌شوند. گزارش‌ها به‌صورت پیش‌فرض
        خودکار ارسال نمی‌شوند. حتی وقتی ارسال خودکار خاموش است، فقط با دکمهٔ مشخص
        می‌توانید به یک مدیر گزارش یا پیام «تست» بفرستید. تست همگانی فقط متن
        «تست» ارسال می‌کند و نیاز به تأیید جداگانه دارد.
      </p>
      {settings && (
        <>
          <div className="filters">
            <label>
              <input
                type="checkbox"
                checked={settings.enabled}
                disabled={busy}
                onChange={(e) => {
                  const enabled = e.target.checked;
                  if (
                    enabled &&
                    !window.confirm(
                      `ارسال خودکار از دوره‌های بعد از امروز، ساعت ${settings.sendTime} به وقت تهران فعال می‌شود.\n\nربات قبلی باید قبل از این کار متوقف شده باشد. ادامه می‌دهید؟`,
                    )
                  )
                    return;
                  void send(
                    'settings',
                    {
                      enabled,
                      copyToManagement: settings.copyToManagement,
                    },
                    () =>
                      enabled
                        ? 'ارسال خودکار برای دوره‌های آینده فعال شد.'
                        : 'ارسال خودکار خاموش شد؛ گزارش‌های معوق خودکار لغو شدند، ارسال دستی همچنان ممکن است.',
                  );
                }}
              />
              ارسال خودکار روزانه، هفتگی و ماهانه (پیش‌فرض خاموش)
            </label>
            <label>
              <input
                type="checkbox"
                checked={settings.copyToManagement}
                disabled={busy}
                onChange={(e) =>
                  void send(
                    'settings',
                    {
                      enabled: settings.enabled,
                      copyToManagement: e.target.checked,
                    },
                    () => 'تنظیم کپی مدیریتی ذخیره شد.',
                  )
                }
              />
              کپی صورت‌حساب مدیران به گروه مدیریت
            </label>
          </div>
          <p>
            ربات: {settings.botConfigured ? 'توکن تنظیم‌شده' : 'بدون توکن'} ·
            وضعیت اتصال:{' '}
            {settings.connection.state === 'CONNECTED'
              ? `متصل (@${settings.connection.username ?? ''})`
              : settings.connection.state === 'FAILED'
                ? 'ناموفق؛ تست اتصال را تکرار کنید'
                : 'هنوز تست نشده'}{' '}
            · گروه مدیریت:{' '}
            {settings.managementConfigured ? 'تنظیم‌شده' : 'تنظیم‌نشده'} · تعداد
            مدیر: {settings.recipients.toLocaleString('fa-IR')}
          </p>
          <p>
            زمان همگام‌سازی: <b dir="ltr">{settings.syncTime}</b> · ارسال:{' '}
            <b dir="ltr">{settings.sendTime}</b> · آخرین همگام‌سازی:{' '}
            {settings.lastSync
              ? new Date(settings.lastSync).toLocaleString('fa-IR')
              : 'هرگز'}
          </p>
          {!settings.enabled && (
            <p role="status" className="muted">
              حالت آزمایشی: ارسال خودکار غیرفعال است. تست اتصال و همگام‌سازی هیچ
              پیام تلگرامی به مدیران نمی‌فرستند. ارسال دستی یا تست یک مدیر فقط
              پس از کلیک روی دکمهٔ همان عملیات انجام می‌شود.
            </p>
          )}
          {Object.keys(settings.lastTestDelivery).length > 0 && (
            <p role="status">
              آخرین تست همگانی: موفق {settings.lastTestDelivery.SENT ?? 0} · در
              صف{' '}
              {(settings.lastTestDelivery.PENDING ?? 0) +
                (settings.lastTestDelivery.RETRY ?? 0) +
                (settings.lastTestDelivery.SENDING ?? 0)}{' '}
              · ناموفق {settings.lastTestDelivery.FAILED ?? 0}
            </p>
          )}
          {settings.lastSyncError && (
            <p role="alert">
              خطای همگام‌سازی: {explainSyncError(settings.lastSyncError)}
            </p>
          )}
          <div className="webhook-copy-actions">
            <button
              className="secondary"
              disabled={busy}
              onClick={() =>
                void refresh().catch(() => setNotice('به‌روزرسانی ناموفق بود.'))
              }
            >
              به‌روزرسانی وضعیت
            </button>
            <button
              disabled={busy || !settings.botConfigured}
              onClick={() =>
                void send(
                  'connection-test',
                  {},
                  (d) =>
                    `اتصال موفق به @${typeof d.username === 'string' ? d.username : 'unknown'}`,
                )
              }
            >
              تست اتصال ربات
            </button>
            <button
              disabled={busy || !settings.sourceConfigured}
              onClick={() =>
                void send(
                  'sync',
                  {},
                  (d) => `آیدی ${Number(d.count ?? 0)} مدیر بررسی شد.`,
                )
              }
            >
              همگام‌سازی دستی
            </button>
            <button
              disabled={busy || !settings.botConfigured || !recipients.length}
              onClick={() => {
                const confirmation = window.prompt(
                  `این عملیات برای حداکثر ${settings.recipients.toLocaleString('fa-IR')} مدیر پیام «تست» می‌فرستد؛ حتی وقتی ارسال خودکار خاموش است.\nبرای تأیید آگاهانه، عبارت «تست همه» را وارد کنید:`,
                );
                if (confirmation === 'تست همه')
                  void send(
                    'test-all',
                    { confirm: 'تست' },
                    (d) =>
                      `«تست» برای ${Number(d.queued ?? 0)} مقصد در صف قرار گرفت.`,
                  );
              }}
            >
              ارسال «تست» به همه مدیران
            </button>
          </div>
        </>
      )}
      {notice && <p role="status">{notice}</p>}
      <h3>مقصد تلگرام مدیران</h3>
      <p className="muted">
        مقصد دستی بر آیدی پاسارگارد اولویت دارد؛ مقصد نهایی پیش از ارسال قابل
        بررسی است.
      </p>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>مدیر</th>
              <th>آیدی پاسارگارد</th>
              <th>مقصد نهایی</th>
              <th>مقصد دستی</th>
              <th>عملیات</th>
            </tr>
          </thead>
          <tbody>
            {recipients.map((a) => (
              <tr key={a.adminId}>
                <td>
                  {a.username}
                  {a.disabled ? ' (غیرفعال)' : ''}
                </td>
                <td dir="ltr">{a.syncedChatId ?? '—'}</td>
                <td dir="ltr">{a.effectiveChatId ?? '—'}</td>
                <td>
                  <input
                    aria-label={`مقصد دستی ${a.username}`}
                    dir="ltr"
                    value={edits[a.adminId] ?? ''}
                    onChange={(e) =>
                      setEdits((s) => ({ ...s, [a.adminId]: e.target.value }))
                    }
                    disabled={busy}
                    placeholder="پیش‌فرض پاسارگارد"
                  />
                </td>
                <td>
                  <button
                    className="secondary"
                    disabled={
                      busy ||
                      !settings?.botConfigured ||
                      a.disabled ||
                      !(a.manualChatId || a.syncedChatId)?.match(
                        /^[1-9][0-9]+$/,
                      )
                    }
                    onClick={() => {
                      if (
                        window.confirm(
                          `فقط کلمهٔ «تست» به چت خصوصی ${a.username} ارسال شود؟`,
                        )
                      )
                        void send(
                          'test-one',
                          { adminId: a.adminId },
                          () =>
                            `پیام «تست» برای ${a.username} در صف قرار گرفت.`,
                        );
                    }}
                  >
                    تست یک مدیر
                  </button>{' '}
                  <button
                    className="secondary"
                    disabled={busy}
                    onClick={() =>
                      void send(
                        'override',
                        {
                          adminId: a.adminId,
                          chatId: edits[a.adminId]?.trim() || null,
                        },
                        () => `آیدی ${a.username} ذخیره شد.`,
                      )
                    }
                  >
                    ذخیره
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!recipients.length && (
        <p className="empty">فعلاً مدیری همگام‌سازی نشده است.</p>
      )}
    </section>
  );
}
