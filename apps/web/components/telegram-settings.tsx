'use client';
import { Icon } from './icon';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useToast } from './feedback-toast';
import { telegramDeliveryLabels } from '../lib/telegram-delivery-labels';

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
  delivery?: {
    managementChatId: string | null;
    intervalMs: number;
    groupIntervalMs: number;
  };
  recipients: number;
  lastSync: string | null;
  lastSyncError: string | null;
  sendTime: string;
  syncTime: string;
  closeTime: string;
  periods: Record<'day' | 'week' | 'month', boolean>;
  lastTestDelivery: Record<string, number>;
  lastBroadcastDelivery?: Record<string, number>;
};
type Recipient = {
  adminId: string;
  username: string;
  syncedChatId: string | null;
  manualChatId: string | null;
  effectiveChatId: string | null;
  disabled: boolean;
  messageStatus: string | null;
  messageError: string | null;
};

const syncErrors: Record<string, string> = {
  STALE_DESTINATION: 'مقصد تغییر کرده است. وضعیت را به‌روز کنید.',
  SEND_BEFORE_CLOSE:
    'زمان ارسال باید پس از زمان بستن حساب یا هم‌زمان با آن باشد.',
  ADMIN_MESSAGE_RATE_LIMITED: 'برای ارسال مجدد به این مقصد، ۳۰ ثانیه صبر کنید.',
  ADMIN_NOT_AVAILABLE: 'مدیر فعال نیست یا در فهرست مقصدها پیدا نشد.',
  TEST_RATE_LIMITED: 'بین دو ارسال همگانی باید حداقل ۱۵ دقیقه فاصله باشد.',
  BROADCAST_IN_PROGRESS: 'ارسال همگانی قبلی هنوز در جریان است.',
  NO_DELIVERY_DESTINATION: 'هیچ مقصد فعالی برای ارسال پیدا نشد.',
  TOO_MANY_ADMINS: 'تعداد مدیران از سقف مجاز ارسال بیشتر است.',
  INVALID_MESSAGE: 'متن پیام خالی یا نامعتبر است.',
  RECIPIENT_PREVIEW_CHANGED: 'مقصدها تغییر کرده‌اند؛ پیش‌نمایش را تکرار کنید.',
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
  const [tab, setTab] = useState(0);
  const [settings, setSettings] = useState<Status | null>(null);
  const [schedule, setSchedule] = useState<Pick<
    Status,
    'closeTime' | 'sendTime' | 'syncTime' | 'periods'
  > | null>(null);
  const [recipients, setRecipients] = useState<Recipient[]>([]);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const notify = useToast();
  const dialog = useRef<HTMLDialogElement>(null);
  const [target, setTarget] = useState<{
    adminId: string;
    username: string;
    chatId: string;
  } | null>(null);
  const [directMessage, setDirectMessage] = useState('');
  const [composer, setComposer] = useState(false);
  const [message, setMessage] = useState('');
  const [preview, setPreview] = useState<{
    recipients: number;
    missing: number;
    confirmationToken: string;
  } | null>(null);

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
    setSchedule({
      closeTime: status.closeTime,
      sendTime: status.sendTime,
      syncTime: status.syncTime,
      periods: status.periods,
    });
    setRecipients(rows);
    setEdits(
      Object.fromEntries(rows.map((r) => [r.adminId, r.manualChatId ?? ''])),
    );
  }, []);
  useEffect(() => {
    void refresh().catch(() => notify('بارگذاری تنظیمات ناموفق بود.', 'error'));
  }, [notify, refresh]);
  const hasPendingMessages = recipients.some((recipient) =>
    ['PENDING', 'SENDING', 'RETRY'].includes(recipient.messageStatus ?? ''),
  );
  useEffect(() => {
    if (!hasPendingMessages) return;
    const controller = new AbortController();
    const timer = window.setInterval(() => {
      void fetch('/api/v1/owner/telegram/recipients', {
        cache: 'no-store',
        signal: controller.signal,
      })
        .then(async (response) => {
          if (response.ok && !controller.signal.aborted)
            setRecipients((await response.json()) as Recipient[]);
        })
        .catch(() => undefined);
    }, 3500);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [hasPendingMessages]);

  async function send(
    path: string,
    body: object,
    ok: (v: Record<string, unknown>) => string,
    refreshAfter = true,
  ) {
    setBusy(true);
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
      notify(ok(value), path.endsWith('/preview') ? 'info' : 'success');
      if (refreshAfter) {
        await refresh().catch(() => {
          notify('دریافت وضعیت ناموفق بود.', 'error');
        });
      }
    } catch (error) {
      notify(
        error instanceof Error ? error.message : 'خطای ارتباط با سرور',
        'error',
      );
      if (path === 'sync' || path === 'connection-test')
        await refresh().catch(() => undefined);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="table-card" dir="rtl" aria-label="تنظیمات تلگرام">
      <nav className="v-tabs" aria-label="بخش‌های تلگرام">
        {['زمان‌بندی', 'وضعیت و ارسال', 'مقصد مدیران', 'گروه و سرعت ارسال'].map(
          (title, i) => (
            <button
              type="button"
              key={title}
              aria-pressed={tab === i}
              className={tab === i ? '' : 'secondary'}
              onClick={() => setTab(i)}
            >
              {title}
            </button>
          ),
        )}
      </nav>
      <p className="muted prefs-note">
        {
          [
            'فعال‌سازی و کپی مدیریتی بلافاصله ذخیره می‌شوند. کپی خودکار فقط همراه اولین ارسال صورت‌حساب‌های جدید از امروز است. خاموش کردن کپی، کپی‌های خودکار در صف را لغو می‌کند. برای تغییر دوره‌ها و ساعت‌ها، «ذخیرهٔ زمان‌بندی» را بزنید.',
            'تست اتصال و همگام‌سازی پیامی نمی‌فرستند. ارسال همگانی یک پیام واقعی به مقصدهای یکتا است و تأیید جداگانه می‌خواهد.',
            'شناسهٔ پاسارگارد از آخرین همگام‌سازی می‌آید. مقصد دستی اولویت دارد. پیش از ارسال، ستون مقصد نهایی را بررسی کنید.',
            'شناسهٔ عددی گروه مدیریت را وارد کنید. فاصله‌ها حداقل زمان انتظار بین ارسال‌ها هستند و زمان تحویل را تضمین نمی‌کنند.',
          ][tab]
        }
      </p>
      {settings && (
        <>
          <div hidden={tab !== 0}>
            <div className="filters prefs-switches">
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
                        `ارسال خودکار از دوره‌های بعد از امروز، ساعت ${settings.sendTime} به وقت تهران فعال می‌شود.\n\nارسال همان دوره‌ها در ربات قبلی باید متوقف شده باشد. ادامه می‌دهید؟`,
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
                فعال‌سازی ارسال خودکار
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
                ارسال کپی صورت‌حساب مدیران به گروه مدیریت
              </label>
            </div>
            {schedule && (
              <form
                className="filters prefs-schedule"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (
                    settings.enabled &&
                    (['day', 'week', 'month'] as const).some(
                      (period) =>
                        schedule.periods[period] && !settings.periods[period],
                    ) &&
                    !window.confirm(
                      'ارسال زمان‌بندی‌شدهٔ دوره‌های تازه در ربات قبلی متوقف شده است؟',
                    )
                  )
                    return;
                  void send(
                    'settings',
                    {
                      enabled: settings.enabled,
                      copyToManagement: settings.copyToManagement,
                      ...schedule,
                    },
                    () => 'زمان‌بندی ذخیره شد.',
                  );
                }}
              >
                <fieldset className="prefs-periods">
                  <legend>دوره‌های ارسال خودکار</legend>{' '}
                  {(
                    [
                      ['day', 'روزانه'],
                      ['week', 'هفتگی'],
                      ['month', 'ماهانه'],
                    ] as const
                  ).map(([period, label]) => (
                    <label key={period}>
                      <input
                        type="checkbox"
                        checked={schedule.periods[period]}
                        disabled={busy}
                        onChange={(event) =>
                          setSchedule({
                            ...schedule,
                            periods: {
                              ...schedule.periods,
                              [period]: event.target.checked,
                            },
                          })
                        }
                      />
                      ارسال {label}
                    </label>
                  ))}
                </fieldset>
                <fieldset className="prefs-times">
                  <legend>ساعت‌ها به وقت تهران</legend>{' '}
                  {(
                    [
                      [
                        'syncTime',
                        'ساعت همگام‌سازی مدیران',
                        'دریافت شناسه‌های تلگرام از پاسارگارد',
                      ],
                      [
                        'closeTime',
                        'ساعت بستن حساب',
                        'شروع بررسی و بستن حساب روز قبل',
                      ],
                      [
                        'sendTime',
                        'ساعت ارسال گزارش',
                        'اولین زمان مجاز ارسال پس از تکمیل حسابداری',
                      ],
                    ] as const
                  ).map(([field, label, hint]) => (
                    <label key={field}>
                      {label}
                      <input
                        aria-label={label}
                        type="time"
                        required
                        dir="ltr"
                        value={schedule[field]}
                        disabled={busy}
                        onChange={(event) =>
                          setSchedule({
                            ...schedule,
                            [field]: event.target.value,
                          })
                        }
                      />
                      <small>{hint}</small>
                    </label>
                  ))}
                </fieldset>
                <button type="submit" disabled={busy}>
                  ذخیرهٔ زمان‌بندی
                </button>
              </form>
            )}
          </div>
          <div hidden={tab !== 3}>
            {settings.delivery && (
              <form
                key={JSON.stringify(settings.delivery)}
                className="filters prefs-routing"
                onSubmit={(event) => {
                  event.preventDefault();
                  const form = new FormData(event.currentTarget);
                  const previousGroup =
                    settings.delivery?.managementChatId ?? null;
                  const group = form.get('group');
                  if (typeof group !== 'string') return;
                  const managementChatId = group.trim();
                  if (
                    previousGroup !== managementChatId &&
                    !window.confirm(
                      'گزارش‌های جدید مدیریت به گروه ' +
                        managementChatId +
                        ' ارسال شوند؟ پیام‌های در صف مقصد قبلی را حفظ می‌کنند.',
                    )
                  )
                    return;
                  void send(
                    'delivery-settings',
                    {
                      previousGroup,
                      delivery: {
                        managementChatId,
                        intervalMs: Number(form.get('interval')),
                        groupIntervalMs: Number(form.get('groupInterval')),
                      },
                    },
                    () => 'تنظیمات ارسال ذخیره شد.',
                  );
                }}
              >
                <label>
                  شناسه گروه مدیریت
                  <input
                    name="group"
                    required
                    dir="ltr"
                    pattern="-[1-9][0-9]{1,18}"
                    maxLength={20}
                    defaultValue={settings.delivery.managementChatId ?? ''}
                  />
                </label>
                <label>
                  فاصله ارسال پیام (میلی‌ثانیه)
                  <input
                    name="interval"
                    type="number"
                    min={1200}
                    max={300000}
                    required
                    defaultValue={settings.delivery.intervalMs}
                  />
                </label>
                <label>
                  فاصله ارسال گروه (میلی‌ثانیه)
                  <input
                    name="groupInterval"
                    type="number"
                    min={3200}
                    max={300000}
                    required
                    defaultValue={settings.delivery.groupIntervalMs}
                  />
                </label>
                <button disabled={busy}>ذخیره تنظیمات ارسال</button>
              </form>
            )}
            <p className="muted">
              تغییر گروه، مقصد پیام‌های در صف را عوض نمی‌کند. حداقل فاصلهٔ
              پیام‌ها ۱٫۲ ثانیه و گروه‌ها ۳٫۲ ثانیه است.
              {settings.delivery && (
                <>
                  {' '}
                  فاصلهٔ ذخیره‌شده برای پیام‌ها{' '}
                  {(settings.delivery.intervalMs / 1000).toLocaleString(
                    'fa-IR',
                  )}{' '}
                  ثانیه و برای گروه‌ها{' '}
                  {(settings.delivery.groupIntervalMs / 1000).toLocaleString(
                    'fa-IR',
                  )}{' '}
                  ثانیه است.
                </>
              )}
            </p>
          </div>
          <div hidden={tab !== 1}>
            <dl className="finance-facts prefs-stats">
              <div>
                <dt>توکن ربات</dt>
                <dd>{settings.botConfigured ? 'تنظیم‌شده' : 'بدون توکن'}</dd>
              </div>
              <div>
                <dt>وضعیت اتصال</dt>
                <dd>
                  {settings.connection.state === 'CONNECTED' ? (
                    <>
                      متصل <bdi>@{settings.connection.username}</bdi>
                    </>
                  ) : settings.connection.state === 'FAILED' ? (
                    'ناموفق، تست را تکرار کنید'
                  ) : (
                    'هنوز تست نشده'
                  )}
                </dd>
              </div>
              <div>
                <dt>گروه مدیریت</dt>
                <dd>
                  {settings.managementConfigured ? 'تنظیم‌شده' : 'تنظیم‌نشده'}
                </dd>
              </div>
              <div>
                <dt>تعداد مدیران</dt>
                <dd>{settings.recipients.toLocaleString('fa-IR')}</dd>
              </div>
              <div>
                <dt>همگام‌سازی روزانه</dt>
                <dd dir="ltr">{settings.syncTime}</dd>
              </div>
              <div>
                <dt>شروع ارسال</dt>
                <dd dir="ltr">{settings.sendTime}</dd>
              </div>
              <div>
                <dt>آخرین همگام‌سازی به وقت تهران</dt>
                <dd>
                  {settings.lastSync
                    ? new Date(settings.lastSync).toLocaleString('fa-IR', {
                        timeZone: 'Asia/Tehran',
                      })
                    : 'هرگز'}
                </dd>
              </div>
            </dl>
            {!settings.enabled && (
              <p role="status" className="muted">
                ارسال خودکار غیرفعال است. تست اتصال و همگام‌سازی هیچ پیام
                تلگرامی به مدیران نمی‌فرستند. ارسال دستی و پیام همگانی فقط پس از
                اقدام صریح شما انجام می‌شوند.
              </p>
            )}
            {Object.keys(settings.lastTestDelivery).length > 0 && (
              <p role="status">
                آخرین تست همگانی: موفق {settings.lastTestDelivery.SENT ?? 0} ·
                در صف{' '}
                {(settings.lastTestDelivery.PENDING ?? 0) +
                  (settings.lastTestDelivery.RETRY ?? 0) +
                  (settings.lastTestDelivery.SENDING ?? 0)}{' '}
                · ناموفق {settings.lastTestDelivery.FAILED ?? 0}
              </p>
            )}
            {settings.lastBroadcastDelivery &&
              Object.keys(settings.lastBroadcastDelivery).length > 0 && (
                <p role="status">
                  آخرین پیام همگانی: موفق{' '}
                  {settings.lastBroadcastDelivery.SENT ?? 0} · در صف{' '}
                  {(settings.lastBroadcastDelivery.PENDING ?? 0) +
                    (settings.lastBroadcastDelivery.RETRY ?? 0) +
                    (settings.lastBroadcastDelivery.SENDING ?? 0)}{' '}
                  · ناموفق {settings.lastBroadcastDelivery.FAILED ?? 0}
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
                  void refresh().catch(() =>
                    notify('به‌روزرسانی ناموفق بود.', 'error'),
                  )
                }
              >
                <Icon name="refresh" /> به‌روزرسانی وضعیت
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
                <Icon name="webhook" /> تست اتصال ربات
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
                <Icon name="groups" /> همگام‌سازی دستی
              </button>
              <button
                disabled={busy || !settings.botConfigured || !recipients.length}
                onClick={() => {
                  setComposer(true);
                  setPreview(null);
                }}
              >
                <Icon name="telegram" /> ارسال پیام به همه مدیران
              </button>
            </div>
            {composer && (
              <section aria-label="ارسال پیام همگانی" className="table-card">
                <h3>ارسال پیام همگانی</h3>
                <p className="muted">
                  پیام به مقصدهای یکتای مدیران فعال (شخصی یا گروه) ارسال می‌شود.
                  مقصد مدیریتی جایگزین مدیر بدون آیدی نمی‌شود.
                </p>
                <label htmlFor="broadcast-message">متن پیام</label>
                <textarea
                  id="broadcast-message"
                  dir="auto"
                  rows={7}
                  maxLength={3900}
                  value={message}
                  disabled={busy}
                  onChange={(e) => {
                    setMessage(e.target.value);
                    setPreview(null);
                  }}
                  placeholder="متن اطلاعیه را وارد کنید…"
                  style={{ width: '100%', resize: 'vertical' }}
                />
                <p className="muted">
                  {message.length.toLocaleString('fa-IR')} / ۳۹۰۰
                </p>
                {preview && (
                  <div role="status">
                    <p>
                      {preview.recipients.toLocaleString('fa-IR')} مقصد ·{' '}
                      {preview.missing.toLocaleString('fa-IR')} مدیر بدون مقصد
                    </p>
                    <p style={{ whiteSpace: 'pre-wrap' }} dir="auto">
                      {message}
                    </p>
                  </div>
                )}
                <div className="webhook-copy-actions">
                  <button
                    disabled={busy || !message.trim()}
                    onClick={() => {
                      setPreview(null);
                      void send(
                        'broadcast/preview',
                        { message },
                        (d) => {
                          if (
                            typeof d.confirmationToken !== 'string' ||
                            typeof d.recipients !== 'number' ||
                            typeof d.missing !== 'number'
                          )
                            throw new Error('پیش‌نمایش نامعتبر است.');
                          setPreview({
                            confirmationToken: d.confirmationToken,
                            recipients: d.recipients,
                            missing: d.missing,
                          });
                          return 'پیش‌نمایش آماده است؛ پیامی ارسال نشده است.';
                        },
                        false,
                      );
                    }}
                  >
                    بررسی مقصدها و پیش‌نمایش
                  </button>
                  <button
                    disabled={busy || !preview?.recipients}
                    onClick={() => {
                      if (
                        !preview ||
                        !window.confirm(
                          `ارسال واقعی این پیام به ${preview.recipients.toLocaleString('fa-IR')} مقصد تأیید شود؟`,
                        )
                      )
                        return;
                      void send(
                        'broadcast',
                        {
                          message,
                          confirmationToken: preview.confirmationToken,
                        },
                        (d) => {
                          setComposer(false);
                          setMessage('');
                          setPreview(null);
                          return `پیام برای ${Number(d.queued ?? 0)} مقصد در صف قرار گرفت؛ ${Number(d.missing ?? 0)} مدیر بدون مقصد.`;
                        },
                      );
                    }}
                  >
                    تأیید و ارسال پیام
                  </button>
                  <button
                    className="secondary"
                    disabled={busy}
                    onClick={() => {
                      setComposer(false);
                      setPreview(null);
                    }}
                  >
                    انصراف
                  </button>
                </div>
              </section>
            )}
          </div>
        </>
      )}
      <div hidden={tab !== 2}>
        <h3>مقصد تلگرام مدیران</h3>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>مدیر</th>
                <th>آیدی پاسارگارد</th>
                <th>مقصد نهایی</th>
                <th>مقصد دستی</th>
                <th>وضعیت آخرین پیام</th>
                <th>ارسال</th>
              </tr>
            </thead>
            <tbody>
              {recipients.map((a) => {
                const chatId = a.manualChatId || a.syncedChatId;
                return (
                  <tr key={a.adminId}>
                    <td>
                      {a.username}
                      {a.disabled ? ' (غیرفعال)' : ''}
                    </td>
                    <td dir="ltr">{a.syncedChatId ?? '—'}</td>
                    <td dir="ltr">{a.effectiveChatId ?? '—'}</td>
                    <td>
                      <div className="manager-destination-edit">
                        <input
                          aria-label={`مقصد دستی ${a.username}`}
                          dir="ltr"
                          value={edits[a.adminId] ?? ''}
                          onChange={(e) =>
                            setEdits((values) => ({
                              ...values,
                              [a.adminId]: e.target.value,
                            }))
                          }
                          disabled={busy}
                          placeholder="پیش‌فرض پاسارگارد"
                        />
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
                      </div>
                    </td>
                    <td className="telegram-row-status">
                      {telegramDeliveryLabels[a.messageStatus ?? ''] ??
                        a.messageStatus ??
                        '—'}
                      {a.messageError ? ` · ${a.messageError}` : ''}
                    </td>
                    <td>
                      <button
                        className="secondary"
                        disabled={
                          busy ||
                          !settings?.botConfigured ||
                          a.disabled ||
                          !chatId
                        }
                        onClick={() => {
                          if (!chatId) return;
                          setTarget({
                            adminId: a.adminId,
                            username: a.username,
                            chatId,
                          });
                          setDirectMessage('');
                          dialog.current?.showModal();
                        }}
                      >
                        ارسال پیام
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <dialog
          ref={dialog}
          className="manager-message-dialog"
          aria-labelledby="manager-message-title"
          onClose={() => setTarget(null)}
          onCancel={(event) => {
            if (busy) event.preventDefault();
          }}
        >
          {target && (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                if (busy || !directMessage.trim()) return;
                void send(
                  'message-one',
                  {
                    adminId: target.adminId,
                    chatId: target.chatId,
                    message: directMessage,
                  },
                  () => {
                    dialog.current?.close();
                    return `پیام برای ${target.username} در صف قرار گرفت.`;
                  },
                );
              }}
            >
              <h3 id="manager-message-title">
                ارسال پیام به {target.username}
              </h3>
              <p className="muted">
                مقصد تلگرام <bdi>{target.chatId}</bdi>
              </p>
              <label htmlFor="manager-message">متن پیام اختصاصی</label>
              <textarea
                id="manager-message"
                rows={6}
                maxLength={3900}
                required
                disabled={busy}
                value={directMessage}
                onChange={(event) => setDirectMessage(event.target.value)}
              />
              <div className="webhook-copy-actions">
                <button type="submit" disabled={busy || !directMessage.trim()}>
                  تأیید و ارسال پیام
                </button>
                <button
                  type="button"
                  className="secondary"
                  disabled={busy}
                  onClick={() => dialog.current?.close()}
                >
                  انصراف
                </button>
              </div>
            </form>
          )}
        </dialog>
        {!recipients.length && (
          <p className="empty">فعلاً مدیری همگام‌سازی نشده است.</p>
        )}{' '}
      </div>
    </section>
  );
}
