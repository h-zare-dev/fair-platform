'use client';
import { useToast } from './feedback-toast';
import { useEffect, useState, useRef } from 'react';
import { telegramDeliveryLabels as statusLabels } from '../lib/telegram-delivery-labels';

type Period = 'day' | 'week' | 'month';
type Delivery = {
  adminId: string;
  role: 'ADMIN' | 'LOG' | null;
  status: string | null;
  messageId: string | null;
  error: string | null;
};
const states: Record<string, string> = {
  READY: 'آماده ارسال',
  SENT: 'ارسال شده',
  QUEUED: 'در صف',
  FAILED: 'ناموفق',
  REVIEW: 'ابهام باز',
  INCOMPLETE: 'پردازش ناقص',
  DISABLED: 'مدیر غیرفعال',
  NO_TARGET: 'بدون مقصد',
};
type BulkPreview = {
  details: {
    admin: string;
    name: string;
    state: string;
    days: string;
    reason?: string | null;
    manager?: string;
    group?: string;
    role?: string;
  }[];
  recipients: number;
  ready: number;
  held: number;
  confirmationToken: string;
};

const root = '/api/v1/owner/telegram/reports/';
const errors: Record<string, string> = {
  BOT_NOT_CONFIGURED: 'توکن ربات تنظیم نشده است.',
  TELEGRAM_UNAVAILABLE: 'سرویس تلگرام در دسترس نیست.',
  NO_PRIVATE_DESTINATION:
    'مقصد خصوصی مدیر مشخص نیست؛ تنظیمات تلگرام را بررسی کنید.',
  ADMIN_DISABLED: 'مدیر غیرفعال است.',
  PERIOD_NOT_CLOSED: 'این دوره هنوز پایان نیافته است.',
  PERIOD_PENDING_REVIEW: 'حسابداری دوره هنوز نهایی نشده یا ابهام دارد.',
  PERIOD_MISSING_DAILY_CLOSURES: 'تمام روزهای این دوره بسته نشده‌اند.',
  RECIPIENT_PREVIEW_CHANGED: 'فهرست مقصدها تغییر کرده؛ دوباره تأیید کنید.',
  REPORT_NOT_READY: 'گزارش آمادهٔ ارسال نیست.',
  NO_ELIGIBLE_REPORTS: 'هیچ گزارشی آمادهٔ ارسال نیست.',
};

function errorText(code: string): string {
  return errors[code] ? `${errors[code]} (${code})` : code;
}

async function request<T>(
  path: string,
  body?: object,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(root + path, {
    cache: 'no-store',
    signal: signal ?? AbortSignal.timeout(60000),
    ...(body
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Fair-CSRF': '1' },
          body: JSON.stringify(body),
        }
      : {}),
  });
  if (response.status === 401) {
    location.assign('/login');
    throw new Error('نشست منقضی شده است.');
  }
  if (!response.ok) {
    const value = (await response.json().catch(() => null)) as {
      message?: unknown;
    } | null;
    throw new Error(
      typeof value?.message === 'string'
        ? errorText(value.message)
        : `خطای درخواست ارسال (HTTP ${response.status})`,
    );
  }
  return (await response.json()) as T;
}

/** The action belongs to a visible statement, never the date-range start. */
export function TelegramReportRowAction({
  adminId,
  adminName,
  period,
  day,
  from,
  to,
  pending,
  disabled = false,
}: {
  adminId: string;
  adminName: string;
  period: Period;
  day: string;
  from: string;
  to: string;
  pending: number;
  disabled?: boolean;
}) {
  const [start, end = start] = day.split(' — ');
  const date = start ?? '';
  const params = new URLSearchParams({ period, date }).toString();
  const historyParams = new URLSearchParams({
    period,
    date,
    adminId,
  }).toString();
  const partial = (!!from && from > date) || (!!to && !!end && to < end);
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(date);
  const [history, setHistory] = useState<Delivery[]>([]);
  const [busy, setBusy] = useState(false);
  const notify = useToast();
  const [historyError, setHistoryError] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [summary, setSummary] = useState<BulkPreview>();
  const [confirmation, setConfirmation] = useState<BulkPreview>();
  const modal = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (confirmation) modal.current?.showModal();
  }, [confirmation]);
  const queued = summary?.details.some((row) => row.state === 'QUEUED');
  useEffect(() => {
    if (adminId || !valid || partial) return;
    const controller = new AbortController();
    const load = () =>
      void request<BulkPreview>(
        'preview?' + params,
        undefined,
        controller.signal,
      )
        .then((result) => {
          if (!controller.signal.aborted) {
            setSummary(result);
            setHistoryError(false);
          }
        })
        .catch((error) => {
          if (
            !controller.signal.aborted &&
            !(
              error instanceof Error &&
              error.message === errors.PERIOD_NOT_CLOSED
            )
          )
            setHistoryError(true);
        });
    load();
    const timer = queued ? window.setInterval(load, 10000) : undefined;
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [params, adminId, valid, partial, refresh, queued]);
  const active = history.some((row) =>
    ['PENDING', 'SENDING', 'RETRY'].includes(row.status ?? ''),
  );

  useEffect(() => {
    if (!valid || !adminId) return;
    const controller = new AbortController();
    const load = () => {
      void request<Delivery[]>(
        'history?' + historyParams,
        undefined,
        controller.signal,
      )
        .then((rows) => {
          if (controller.signal.aborted) return;
          const latest = new Map<string, Delivery>();
          for (const row of rows)
            if (row.adminId === adminId && row.role && !latest.has(row.role))
              latest.set(row.role, row);
          setHistory([...latest.values()]);
          setHistoryError(false);
        })
        .catch(() => {
          if (!controller.signal.aborted) setHistoryError(true);
        });
    };
    load();
    const timer = active ? window.setInterval(load, 5000) : undefined;
    return () => {
      controller.abort();
      if (timer !== undefined) window.clearInterval(timer);
    };
  }, [adminId, historyParams, valid, refresh, active]);

  async function send(role: 'ADMIN' | 'LOG', resend: boolean) {
    if (disabled || !adminId || busy || !valid || partial || pending > 0)
      return;
    const target = role === 'ADMIN' ? adminName : 'گروه مدیریت';
    if (
      !window.confirm(
        `${resend ? 'ارسال مجدد' : 'ارسال'} گزارش ${adminName}، بازه ${day}، فقط به ${target}؟`,
      )
    )
      return;
    setBusy(true);
    try {
      const result = await request<{ deliveries: { status: string }[] }>(
        'queue',
        {
          adminId,
          period,
          date,
          scope: role === 'ADMIN' ? 'admin' : 'log',
          resend,
        },
      );
      const status = result.deliveries[0]?.status;
      notify(
        status ? (statusLabels[status] ?? status) : 'درخواست ثبت شد.',
        status === 'FAILED' ? 'error' : 'success',
      );
      setRefresh((value) => value + 1);
    } catch (error) {
      notify(error instanceof Error ? error.message : 'خطای ارسال', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function sendAll(confirmed?: BulkPreview) {
    if (disabled || adminId || busy || !valid || partial) return;
    setBusy(true);
    try {
      if (!confirmed) {
        const fresh = await request<BulkPreview>('preview?' + params);
        setSummary(fresh);
        setConfirmation(fresh);
        return;
      }
      modal.current?.close();
      const result = await request<{ queued: number; held: number }>(
        'queue-all',
        { period, date, confirmationToken: confirmed.confirmationToken },
      );
      notify(
        `${result.queued} گزارش پردازش شد؛ ${result.held} گزارش متوقف ماند.`,
        'success',
      );
    } catch (error) {
      notify(
        error instanceof Error ? error.message : 'خطای ارسال گروهی',
        'error',
      );
    } finally {
      if (confirmed) setRefresh((value) => value + 1);
      setBusy(false);
    }
  }

  const primary = history.find((row) => row.role === 'ADMIN');
  const log = history.find((row) => row.role === 'LOG');
  const resend = primary?.status === 'SENT' || primary?.status === 'FAILED';
  const primaryActive = ['PENDING', 'SENDING', 'RETRY'].includes(
    primary?.status ?? '',
  );
  const held = !!adminId && pending > 0;
  const unavailable = disabled || !valid || partial || held;
  return (
    <>
      <td className="telegram-action-cell">
        {!adminId ? (
          <button
            type="button"
            className="secondary"
            disabled={busy || unavailable}
            onClick={() => void sendAll()}
          >
            ارسال گزارش همه مدیران
          </button>
        ) : log?.status === 'FAILED' || log?.status === 'SENT' ? (
          <details className="telegram-action-menu">
            <summary>{resend ? 'ارسال مجدد' : 'ارسال'}</summary>
            <div className="telegram-action-options">
              <button
                type="button"
                className="secondary"
                disabled={busy || unavailable || primaryActive}
                onClick={(event) => {
                  event.currentTarget
                    .closest('details')
                    ?.removeAttribute('open');
                  void send('ADMIN', resend);
                }}
              >
                {resend ? 'ارسال مجدد به مدیر' : 'ارسال به مدیر'}
              </button>
              <button
                type="button"
                className="secondary"
                disabled={busy || unavailable}
                onClick={(event) => {
                  event.currentTarget
                    .closest('details')
                    ?.removeAttribute('open');
                  void send('LOG', true);
                }}
              >
                ارسال مجدد به گروه مدیریت
              </button>
            </div>
          </details>
        ) : (
          <button
            type="button"
            className="secondary"
            disabled={busy || unavailable || primaryActive}
            aria-label={resend ? 'ارسال مجدد به مدیر' : 'ارسال به مدیر'}
            onClick={() => void send('ADMIN', resend)}
          >
            {resend ? 'ارسال مجدد' : 'ارسال'}
          </button>
        )}
        {confirmation && (
          <dialog
            className="manager-message-dialog period-preview"
            ref={modal}
            aria-label="پیش‌نمایش گزارش مدیران"
            onClose={() => setConfirmation(undefined)}
          >
            <h2>
              گزارش مدیران · <bdi>{day}</bdi>
            </h2>
            <p>
              از {confirmation.recipients} مدیر، {confirmation.ready} آماده
              ارسال و {confirmation.held} متوقف هستند.
            </p>
            <div className="period-counts">
              {Object.entries(states).map(([key, label]) => (
                <span key={key}>
                  {label}{' '}
                  {confirmation.details.filter((d) => d.state === key).length}
                </span>
              ))}
            </div>
            <div className="period-list">
              <table>
                <thead>
                  <tr>
                    <th>مدیر</th>
                    <th>روز ثبت‌شده</th>
                    <th>وضعیت</th>
                    <th>ارسال به مدیر</th>
                    <th>گروه مدیریت</th>
                  </tr>
                </thead>
                <tbody>
                  {confirmation.details.map((d) => (
                    <tr key={d.admin}>
                      <td>
                        <bdi>{d.name}</bdi>
                      </td>
                      <td>{d.days}</td>
                      <td>
                        {states[d.state]}
                        {d.reason === 'SOURCE'
                          ? ' · روز بدون ثبت سراسری یا خطای دریافت'
                          : d.reason === 'EVENTS'
                            ? ' · رویداد محاسبه‌نشده'
                            : d.reason === 'CLOSURE'
                              ? ' · حساب روز نهایی نشده'
                              : ''}
                        {d.role === 'LOG' ? ' · فقط گروه مدیریت' : ''}
                      </td>
                      <td>{statusLabels[d.manager ?? ''] ?? '—'}</td>
                      <td>{statusLabels[d.group ?? ''] ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p>
              فقط موارد آماده ارسال می‌شوند. حتی با ارسال خودکار خاموش، پیام
              واقعی فرستاده می‌شود.
            </p>
            <div className="period-counts">
              <button
                type="button"
                className="secondary"
                onClick={() => modal.current?.close()}
              >
                انصراف
              </button>
              <button
                type="button"
                disabled={busy || !confirmation.ready || unavailable}
                onClick={() => void sendAll(confirmation)}
              >
                تأیید ارسال {confirmation.ready} گزارش
              </button>
            </div>
          </dialog>
        )}
      </td>
      <td className="telegram-row-status">
        {!partial && !adminId && summary && (
          <button
            type="button"
            disabled={busy || unavailable}
            className="secondary period-summary"
            onClick={() => void sendAll()}
          >
            {Object.entries(states).map(([key, label]) => {
              const count = summary.details.filter(
                (d) => d.state === key,
              ).length;
              return count ? (
                <span key={key}>
                  {label} {count}
                </span>
              ) : null;
            })}
          </button>
        )}
        {partial && <span>ابتدا کل دوره را انتخاب کنید.</span>}
        {held && <span>در انتظار رفع ابهام</span>}
        {!partial &&
          !held &&
          !historyError &&
          !primary &&
          !log &&
          !summary &&
          '—'}
        {([primary, log] as const).map(
          (delivery) =>
            delivery && (
              <div key={delivery.role}>
                {delivery.role === 'LOG' ? 'گروه مدیریت · ' : 'مدیر · '}
                {statusLabels[delivery.status ?? ''] ?? delivery.status}
                {delivery.error ? ` · ${errorText(delivery.error)}` : ''}
                {delivery.messageId ? ` · #${delivery.messageId}` : ''}
              </div>
            ),
        )}
        {historyError && (
          <p role="alert">
            دریافت وضعیت ارسال ناموفق بود.{' '}
            <button
              type="button"
              onClick={() => setRefresh((value) => value + 1)}
            >
              تلاش دوباره
            </button>
          </p>
        )}
      </td>
    </>
  );
}
