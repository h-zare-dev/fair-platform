'use client';
import { useState, useRef } from 'react';
import { formatUtc } from '../lib/traffic';
export interface IssueRow {
  id: string;
  code: string;
  batchIndex: number | null;
  createdAt: string;
  receivedAt: string;
  resolved: boolean;
  accountName?: string;
  ownerName?: string;
  actorName?: string;
  action?: string;
  nextPlan?: boolean;
  canResolve?: boolean;
  resolvedAt?: string;
  decision?: string;
  note?: string;
  reviewer?: string;
}
export function IssueReview({
  row,
  title,
  action,
  done,
}: {
  row: IssueRow;
  title: string;
  action: string;
  done: () => void;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const [saving, save] = useState(false);
  const [error, setError] = useState('');
  async function submit(data: FormData) {
    if (saving) return;
    const note = data.get('note');
    if (typeof note !== 'string' || note.trim().length < 3) {
      setError('حداقل سه نویسه برای دلیل بنویسید.');
      return;
    }
    save(true);
    setError('');
    try {
      const r = await fetch('/api/v1/owner/operations/issues/resolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Fair-CSRF': '1' },
        body: JSON.stringify({
          id: row.id,
          decision: data.get('decision'),
          note: note.trim(),
          confirmed: data.has('confirmed'),
        }),
        signal: AbortSignal.timeout(10000),
      });
      if (r.status === 401) {
        location.assign('/login');
        return;
      }
      if (r.status === 409) {
        setError(
          'خطا قبلاً بسته شده یا پردازش دسته تمام نشده است. صفحه را تازه کنید.',
        );
        return;
      }
      if (!r.ok) throw Error();
      modal.current?.close();
      window.dispatchEvent(new Event('fair-review'));
      done();
    } catch {
      setError('ثبت تأیید نشد. پیش از تلاش دوباره وضعیت خطا را بررسی کنید.');
    } finally {
      save(false);
    }
  }
  return (
    <>
      <button
        type="button"
        className="secondary"
        onClick={() => modal.current?.showModal()}
      >
        {row.resolved ? 'جزئیات' : 'بررسی'}
      </button>
      <dialog
        className="issue-review"
        ref={modal}
        aria-label="بررسی خطای وبهوک"
        onCancel={(e) => {
          if (saving) e.preventDefault();
        }}
      >
        <h2>{title}</h2>
        <p>
          {formatUtc(row.receivedAt)} · {action}
        </p>
        <p>
          کاربر {row.accountName || 'نامشخص'} · مالک {row.ownerName || 'نامشخص'}{' '}
          · انجام‌دهنده {row.actorName || 'نامشخص'}
        </p>
        {row.nextPlan && (
          <p>طرح بعدی در وبهوک ارسال شده و نحوهٔ تفسیر آن تأیید نشده است.</p>
        )}
        {row.action && row.accountName && (
          <a
            className="v-link"
            href={
              '/events?' +
              new URLSearchParams({
                account: row.accountName,
                at: row.receivedAt,
                action: row.action,
              }).toString() +
              '#events'
            }
          >
            مشاهدهٔ رویدادهای مرتبط
          </a>
        )}
        {row.resolved ? (
          <>
            <p>
              {row.decision
                ? row.decision === 'CORRECTED'
                  ? 'اصلاح شد'
                  : 'نیازی به اقدام ندارد'
                : 'رفع‌شدهٔ قبلی'}{' '}
              {row.resolvedAt && formatUtc(row.resolvedAt)}
            </p>
            {row.note && <p>مالک پنل · {row.note}</p>}
          </>
        ) : row.canResolve ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void submit(new FormData(e.currentTarget));
            }}
          >
            <label>
              نتیجهٔ بررسی
              <select name="decision" required defaultValue="">
                <option value="" disabled>
                  انتخاب کنید
                </option>
                <option value="CORRECTED">مشکل اصلاح شده</option>
                <option value="VERIFIED_NO_ACTION">
                  پس از بررسی نیاز به اقدام ندارد
                </option>
              </select>
            </label>
            <label>
              دلیل تصمیم
              <textarea
                name="note"
                required
                minLength={3}
                maxLength={500}
                placeholder="بدون اطلاعات حساس یا رمز"
              />
            </label>
            <p>
              بستن خطا دادهٔ ناقص را ترمیم نمی‌کند و ابهام مالی را نمی‌بندد. ممکن
              است مانع ارسال گزارش هفتگی یا ماهانه برداشته شود.
            </p>
            <label>
              <input name="confirmed" type="checkbox" required /> صحت اطلاعات و
              تأثیر بر گزارش را بررسی کردم.
            </label>
            <button disabled={saving}>ثبت رفع خطا</button>
            {error && <p role="alert">{error}</p>}
          </form>
        ) : (
          <p>تا تکمیل پردازش دسته امکان بستن این خطا وجود ندارد.</p>
        )}
        <button
          className="secondary"
          disabled={saving}
          onClick={() => modal.current?.close()}
        >
          بستن
        </button>
      </dialog>
    </>
  );
}
