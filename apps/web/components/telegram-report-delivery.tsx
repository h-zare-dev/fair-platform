'use client';
import { useEffect, useState } from 'react';
import {
  gregorianToJalali,
  jalaliToGregorian,
  parseJalaliDate,
  formatJalaliDate,
} from '@fair-platform/calendar';
import { reportToday } from '../lib/report-calendar';
import { formatGiB, formatInteger } from '../lib/traffic';

type Period = 'day' | 'week' | 'month';
type Delivery = {
  reportId: string;
  adminId: string;
  username: string;
  amountToman: string;
  soldBytes: string;
  role: string | null;
  status: string | null;
  chatId: string | null;
  messageId: string | null;
  sentAt: string | null;
  error: string | null;
};
type BulkPreview = {
  recipients: number;
  ready: number;
  held: number;
  confirmationToken: string;
};

function yesterday(): string {
  const today = jalaliToGregorian(
    parseJalaliDate(reportToday('jalali', 'Asia/Tehran')),
  );
  const utc = new Date(Date.UTC(today.year, today.month - 1, today.day - 1));
  return formatJalaliDate(
    gregorianToJalali({
      year: utc.getUTCFullYear(),
      month: utc.getUTCMonth() + 1,
      day: utc.getUTCDate(),
    }),
  );
}

export function TelegramReportDelivery({
  adminId,
  selectedDate,
  view,
}: {
  adminId: string;
  selectedDate: string;
  view: string;
}) {
  const [period, setPeriod] = useState<Period>('day');
  const [date, setDate] = useState('');
  const [rows, setRows] = useState<Delivery[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [retry, setRetry] = useState(0);
  const effectiveDate = selectedDate || date;
  useEffect(() => {
    setDate(yesterday());
  }, []);
  useEffect(() => {
    if (view === 'day' || view === 'week' || view === 'month') setPeriod(view);
  }, [view]);
  useEffect(() => {
    if (!effectiveDate) return;
    const ctrl = new AbortController();
    const params = new URLSearchParams({ period, date: effectiveDate });
    void fetch('/api/v1/owner/telegram/reports/history?' + params.toString(), {
      cache: 'no-store',
      signal: ctrl.signal,
    })
      .then(async (r) => {
        if (r.status === 401) {
          location.assign('/login');
          return [];
        }
        if (!r.ok) throw new Error('LOAD_FAILED');
        return (await r.json()) as Delivery[];
      })
      .then((v) => {
        if (!ctrl.signal.aborted) setRows(v);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setNotice('خواندن سابقهٔ ارسال ناموفق بود.');
      });
    return () => ctrl.abort();
  }, [period, effectiveDate, retry]);

  async function send(path: string, body: object) {
    setBusy(true);
    setNotice('');
    try {
      const response = await fetch('/api/v1/owner/telegram/reports/' + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Fair-CSRF': '1' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(60000),
      });
      if (response.status === 401) {
        location.assign('/login');
        return;
      }
      const value = (await response.json()) as Record<string, unknown>;
      if (!response.ok)
        throw new Error(
          typeof value.message === 'string'
            ? value.message
            : 'ارسال ممکن نیست.',
        );
      setNotice(
        path === 'queue-all'
          ? `${Number(value.queued ?? 0)} گزارش بررسی شد؛ ${Number(value.held ?? 0)} گزارش هنوز آماده نیست.`
          : 'درخواست در صف ارسال ثبت شد. نتیجه و شناسه پیام پس از پاسخ تلگرام مشخص می‌شود.',
      );
      setRetry((v) => v + 1);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'خطای ارسال');
    } finally {
      setBusy(false);
    }
  }

  async function confirmBulkSend() {
    setBusy(true);
    setNotice('');
    try {
      const params = new URLSearchParams({ period, date: effectiveDate });
      const response = await fetch(
        '/api/v1/owner/telegram/reports/preview?' + params.toString(),
        { cache: 'no-store', signal: AbortSignal.timeout(30000) },
      );
      if (response.status === 401) {
        location.assign('/login');
        return;
      }
      if (!response.ok) throw new Error('پیش‌نمایش ارسال در دسترس نیست.');
      const preview = (await response.json()) as BulkPreview;
      if (!preview.ready) {
        setNotice(
          `هیچ گزارشی آماده نیست؛ ${preview.held} مدیر نیاز به بررسی دارند.`,
        );
        return;
      }
      if (
        !window.confirm(
          `تأیید نهایی ارسال گروهی\n\n${preview.ready} گزارش آماده از ${preview.recipients} مدیر؛ ${preview.held} مدیر آماده نیستند.\n\nاین پیام‌ها واقعاً در صف ارسال تلگرام قرار می‌گیرند، حتی اگر ارسال خودکار خاموش باشد. آیا ادامه می‌دهید؟`,
        )
      )
        return;
      await send('queue-all', {
        period,
        date: effectiveDate,
        confirmationToken: preview.confirmationToken,
      });
    } catch (error) {
      setNotice(
        error instanceof Error ? error.message : 'خطای پیش‌نمایش ارسال',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className="table-card"
      aria-label="ارسال و ارسال مجدد صورت حساب"
      dir="rtl"
    >
      <div className="section-heading">
        <h2>ارسال و پیگیری تلگرام</h2>
        <a href="/settings/telegram">تنظیمات اتصال و مقصد</a>
      </div>
      <p className="muted">
        بدون فایل CSV؛ حجم، مبلغ و تعداد هر بسته داخل پیام است. گزارش مبهم یا
        دورهٔ ناقص ارسال نمی‌شود. ارسال مجدد همان متن ذخیره‌شده را استفاده
        می‌کند. ارسال دستی یک مدیر مستقل از کلید ارسال خودکار است و کپی به گروه
        مدیریت را به‌صورت پیش‌فرض ارسال نمی‌کند.
      </p>
      <div className="filters">
        <label>
          نوع دوره
          <select
            value={period}
            onChange={(e) => setPeriod(e.target.value as Period)}
          >
            <option value="day">روزانه</option>
            <option value="week">هفتگی</option>
            <option value="month">ماهانه</option>
          </select>
        </label>
        {!selectedDate && (
          <label>
            روز مبنا (شمسی)
            <input
              aria-label="روز مبنای ارسال"
              dir="ltr"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              placeholder="۱۴۰۵-۰۹-۱۰"
            />
          </label>
        )}
        {selectedDate && (
          <p>
            روز مبنا: <b dir="ltr">{selectedDate}</b>
          </p>
        )}
      </div>
      <div className="webhook-copy-actions">
        <button
          disabled={busy || !effectiveDate}
          onClick={() => void confirmBulkSend()}
        >
          پیش‌نمایش و ارسال گزارش همه مدیران
        </button>
        <button
          className="secondary"
          disabled={busy || !effectiveDate || !adminId}
          onClick={() => {
            if (
              window.confirm(
                'فقط گزارش مدیر انتخاب‌شده به مقصد تلگرام خودش ارسال شود؟',
              )
            )
              void send('queue', {
                adminId,
                period,
                date: effectiveDate,
                scope: 'admin',
                resend: false,
              });
          }}
        >
          ارسال گزارش مدیر انتخاب‌شده
        </button>
        <button className="secondary" onClick={() => setRetry((v) => v + 1)}>
          به‌روزرسانی وضعیت
        </button>
      </div>
      {notice && <p role="status">{notice}</p>}
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>مدیر</th>
              <th>حجم</th>
              <th>مبلغ (تومان)</th>
              <th>مقصد</th>
              <th>وضعیت</th>
              <th>دلیوری</th>
              <th>عملیات</th>
            </tr>
          </thead>
          <tbody>
            {rows
              .filter((r) => !adminId || r.adminId === adminId)
              .map((r, index) => (
                <tr key={`${r.reportId}-${r.role}-${index}`}>
                  <td>
                    {r.username}
                    {r.adminId === '0' ? ' (جمع مدیریت)' : ''}
                  </td>
                  <td>{formatGiB(r.soldBytes)}</td>
                  <td>{formatInteger(r.amountToman)}</td>
                  <td>
                    {r.role === 'ADMIN'
                      ? 'مدیر'
                      : r.role === 'LOG'
                        ? 'گروه مدیریت'
                        : '—'}
                  </td>
                  <td>
                    {r.status ?? 'هنوز ارسال نشده'}
                    {r.error ? ` · ${r.error}` : ''}
                  </td>
                  <td dir="ltr">{r.messageId ?? '—'}</td>
                  <td>
                    {r.role && (
                      <button
                        className="secondary"
                        disabled={busy}
                        onClick={() => {
                          if (
                            window.confirm(
                              `ارسال مجدد گزارش ${r.username} به همین مقصد؟`,
                            )
                          )
                            void send('queue', {
                              adminId: r.adminId,
                              period,
                              date: effectiveDate,
                              scope: r.role === 'ADMIN' ? 'admin' : 'log',
                              resend: true,
                            });
                        }}
                      >
                        ارسال مجدد
                      </button>
                    )}
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      {rows.length === 0 && (
        <p className="empty">
          در این دوره هنوز گزارشی برای ارسال ثبت نشده است.
        </p>
      )}
    </section>
  );
}
