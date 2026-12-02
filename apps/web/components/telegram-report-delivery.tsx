'use client';
import { useEffect, useState } from 'react';

type Period = 'day' | 'week' | 'month';
type Delivery = {
  adminId: string;
  role: 'ADMIN' | 'LOG' | null;
  status: string | null;
  messageId: string | null;
  error: string | null;
};
type BulkPreview = {
  recipients: number;
  ready: number;
  held: number;
  confirmationToken: string;
};

const root = '/api/v1/owner/telegram/reports/';
const statusLabels: Record<string, string> = {
  PENDING: 'در صف',
  SENDING: 'در حال ارسال',
  RETRY: 'در انتظار تلاش مجدد',
  SENT: 'ارسال شد',
  FAILED: 'ناموفق',
};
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
  const [notice, setNotice] = useState('');
  const [historyError, setHistoryError] = useState(false);
  const [refresh, setRefresh] = useState(0);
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
    setNotice('');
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
      setNotice(status ? (statusLabels[status] ?? status) : 'درخواست ثبت شد.');
      setRefresh((value) => value + 1);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'خطای ارسال');
    } finally {
      setBusy(false);
    }
  }

  async function sendAll() {
    if (disabled || adminId || busy || !valid || partial) return;
    setBusy(true);
    setNotice('');
    try {
      const preview = await request<BulkPreview>('preview?' + params);
      if (!preview.ready) {
        setNotice('هیچ گزارشی آماده نیست.');
        return;
      }
      if (
        !window.confirm(
          `ارسال واقعی گزارش همه مدیران، بازه ${day}؟\n${preview.ready} گزارش آماده از ${preview.recipients} مدیر؛ ${preview.held} گزارش متوقف است.\nاین اقدام حتی با ارسال خودکار خاموش، پیام واقعی ارسال می‌کند.`,
        )
      )
        return;
      const result = await request<{ queued: number; held: number }>(
        'queue-all',
        { period, date, confirmationToken: preview.confirmationToken },
      );
      setNotice(
        `${result.queued} گزارش پردازش شد؛ ${result.held} گزارش متوقف ماند.`,
      );
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'خطای ارسال گروهی');
    } finally {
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
    <div>
      {adminId ? (
        <button
          type="button"
          className="secondary"
          disabled={busy || unavailable || primaryActive}
          onClick={() => void send('ADMIN', resend)}
        >
          {resend ? 'ارسال مجدد تلگرام' : 'ارسال گزارش به تلگرام'}
        </button>
      ) : (
        <button
          type="button"
          className="secondary"
          disabled={busy || unavailable}
          onClick={() => void sendAll()}
        >
          ارسال گزارش همه مدیران
        </button>
      )}
      {partial && <p className="muted">ابتدا کل دوره را انتخاب کنید.</p>}
      {held && <p className="muted">در انتظار رفع ابهام</p>}
      {primary && (
        <p className="muted">
          {statusLabels[primary.status ?? ''] ?? primary.status}
          {primary.error ? ` · ${errorText(primary.error)}` : ''}
          {primary.messageId ? ` · #${primary.messageId}` : ''}
        </p>
      )}
      {log && (
        <p className="muted">
          گروه مدیریت: {statusLabels[log.status ?? ''] ?? log.status}
          {log.error ? ` · ${errorText(log.error)}` : ''}
          {(log.status === 'FAILED' || log.status === 'SENT') && (
            <button
              type="button"
              className="secondary"
              disabled={busy || unavailable}
              onClick={() => void send('LOG', true)}
            >
              ارسال مجدد به گروه
            </button>
          )}
        </p>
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
      {notice && <p role="status">{notice}</p>}
    </div>
  );
}
