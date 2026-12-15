'use client';
import { useRef, useState } from 'react';
import { useToast } from './feedback-toast';
import { actions } from '../lib/views';
import { shadowReasons } from '../lib/shadow-reasons';
import { formatGiB, formatInteger as n, formatUtc } from '../lib/traffic';
import {
  quote,
  decision,
  diagnosticText,
  groupRows,
  type Case,
  type ReviewPackage,
  type Draft,
} from './review-model';
import { Current, useCurrent } from './review-current';
const op = (r: Case) =>
  actions[r.action as keyof typeof actions] ?? 'عملیات دیگر';
type Props = {
  rows: Case[];
  packages: ReviewPackage[];
  busy: boolean;
  failed: boolean;
  offset: number;
  next: number | null;
  navigate: (index: number) => void;
  saved: () => void;
};
function Lines({ items, full = false }: { items: Draft[]; full?: boolean }) {
  return (
    <div className="rq-lines">
      {items
        .filter((d) => full || d.choice !== 'zero')
        .map((d) => (
          <div key={d.id}>
            <span>
              <bdi>{d.row.accountName || 'حساب بی‌نام'}</bdi> · {op(d.row)}
              <small>
                {d.label} · {formatGiB(d.bytes)}
              </small>
              {full && (
                <small>
                  {d.row.ownerName || 'نام مدیر ثبت نشده'} · {d.row.localDay} ·{' '}
                  {formatUtc(d.row.sourceTimestamp)} · حجم رویداد{' '}
                  {formatGiB(d.row.dataLimitBytes)}
                </small>
              )}
            </span>
            <b>{n(d.amountToman)}</b>
          </div>
        ))}
    </div>
  );
}
export function ReviewQueue({
  rows,
  packages,
  busy,
  failed,
  offset,
  next,
  navigate,
  saved,
}: Props) {
  const notify = useToast();
  const [draft, setDraft] = useState<Record<string, Draft>>({});
  const [selection, select] = useState<{
    rows: Case[];
    ids: Set<string>;
  } | null>(null);
  const selected = selection?.rows === rows ? selection.ids : new Set<string>();
  const [reverse, flip] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState('');
  const modal = useRef<HTMLDialogElement>(null);
  const panel = useRef<HTMLElement>(null);
  const { users, reload } = useCurrent(rows, busy);
  const groups = groupRows(rows);
  const items = Object.values(draft);
  const paid = items.filter((d) => d.choice !== 'zero');
  const sum = paid.reduce((s, d) => s + BigInt(d.amountToman), 0n);
  const bytes = paid.reduce((s, d) => s + BigInt(d.bytes), 0n);
  const checked = rows.filter((r) => selected.has(r.eventId));
  const total = (
    <div className="rq-total">
      <span>جمع مبلغ (تومان)</span>
      <strong>{n(sum)}</strong>
      <span>حجم فروش</span>
      <b>{formatGiB(String(bytes))}</b>
    </div>
  );
  function toggle(list: Case[]) {
    const ids = new Set(selected);
    const all = list.every((r) => ids.has(r.eventId));
    for (const r of list) {
      if (all) ids.delete(r.eventId);
      else ids.add(r.eventId);
    }
    select({ rows, ids });
  }
  function choose(list: Case[], choice: string) {
    const update = { ...draft };
    for (const row of list) {
      if (!choice) {
        delete update[row.eventId];
        continue;
      }
      const price = quote(row, choice, packages);
      if (!price) {
        notify(
          'برای یکی از ردیف‌ها تعرفهٔ معتبر وجود ندارد. از انتخاب بسته در همان ردیف استفاده کنید.',
          'error',
        );
        return;
      }
      update[row.eventId] = { row, choice, id: crypto.randomUUID(), ...price };
    }
    if (Object.keys(update).length > 100) {
      notify('در هر نوبت حداکثر ۱۰۰ تصمیم ثبت کنید.', 'error');
      return;
    }
    setDraft(update);
    select(null);
  }
  async function submit() {
    if (!items.length || saving) return;
    setSaving(true);
    setFailure('');
    try {
      const response = await fetch(
        '/api/v1/owner/operations/accounting/review-batch',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-fair-csrf': '1' },
          body: JSON.stringify({ items: items.map(decision) }),
          signal: AbortSignal.timeout(30000),
        },
      );
      if (response.status === 409) {
        setFailure(
          'رویداد قبلاً تعیین تکلیف شده یا تعرفه تغییر کرده است. صفحه را تازه کنید و تصمیم‌ها را دوباره بررسی کنید.',
        );
        return;
      }
      if (response.status === 401) {
        setFailure('نشست منقضی شده است. دوباره وارد شوید.');
        return;
      }
      if (!response.ok) {
        setFailure('درخواست پذیرفته نشد. ورودی‌ها و دسترسی را بررسی کنید.');
        return;
      }
      modal.current?.close();
      setDraft({});
      select(null);
      saved();
      notify('تصمیم‌ها ثبت شدند.', 'success');
    } catch {
      setFailure(
        'نتیجه دریافت نشد. برای جلوگیری از ثبت تکراری، همین درخواست را بدون تغییر دوباره بفرستید.',
      );
    } finally {
      setSaving(false);
    }
  }
  const check = (list: Case[], name: string) => (
    <input
      type="checkbox"
      aria-label={name}
      checked={list.every((r) => selected.has(r.eventId))}
      ref={(el) => {
        if (el)
          el.indeterminate =
            list.some((r) => selected.has(r.eventId)) &&
            !list.every((r) => selected.has(r.eventId));
      }}
      onChange={() => toggle(list)}
    />
  );
  return (
    <section className="rq">
      <div className="rq-tools">
        <h2>موارد نیازمند بررسی</h2>
        <button
          className="secondary"
          disabled={busy || !rows.length || users === null}
          onClick={reload}
        >
          به‌روزرسانی پاسارگارد
        </button>
        <button className="secondary" onClick={() => flip(!reverse)}>
          ⇅ {reverse ? 'جدیدترین اول' : 'قدیمی‌ترین اول'}
        </button>
        <button
          className="secondary"
          disabled={busy || !rows.length}
          onClick={() => toggle(rows)}
        >
          {checked.length && checked.length === rows.length
            ? 'لغو انتخاب صفحه'
            : 'انتخاب کل صفحه'}
        </button>
      </div>
      <div className="rq-grid">
        <div>
          {failed ? null : busy ? (
            <p>در انتظار دریافت فهرست…</p>
          ) : !rows.length ? (
            <p>مورد بازی با این فیلتر پیدا نشد.</p>
          ) : (
            groups.map(([key, list], index) => {
              const first = list[0],
                last = list.filter((r) => r.action === 'user_updated').at(-1);
              const count = list.filter((r) => selected.has(r.eventId)).length;
              const name = first.accountName || 'نام حساب ثبت نشده';
              const span =
                (Date.parse(list.at(-1)!.sourceTimestamp) -
                  Date.parse(first.sourceTimestamp)) /
                1000;
              return (
                <details className="rq-box" key={key} open={index === 0}>
                  <summary>
                    {check(list, 'انتخاب تمام رویدادهای ' + name)}
                    <span>
                      <bdi>{name}</bdi>
                      <small>
                        مدیر <bdi>{first.ownerName || 'ثبت نشده'}</bdi> ·{' '}
                        {first.localDay}
                      </small>
                    </span>
                    <span className="badge">
                      {n(list.length)} رویداد
                      {count ? ' · ' + n(count) + ' انتخاب' : ''}
                    </span>
                    <span className="warning-count">
                      {[
                        ...new Set(
                          list.map((r) => shadowReasons[r.code] ?? r.code),
                        ),
                      ].join('، ')}
                    </span>
                  </summary>
                  <Current users={users} account={first.accountId} />
                  <div className="rq-caption">
                    <span>
                      {list.length > 1
                        ? 'فاصله اولین و آخرین رویداد ' +
                          n(Math.floor(span)) +
                          ' ثانیه · '
                        : ''}
                      استعلام فعلی در مبلغ اثری ندارد.
                    </span>
                    <button className="secondary" onClick={() => toggle(list)}>
                      {count === list.length
                        ? 'لغو انتخاب حساب'
                        : 'انتخاب کل حساب'}
                    </button>
                  </div>
                  <div className="rq-row rq-head">
                    <span />
                    <span>عملیات</span>
                    <span>زمان رویداد</span>
                    <span>بسته</span>
                    <span>تصمیم شما</span>
                    <span>مبلغ (تومان)</span>
                  </div>
                  {(reverse ? [...list].reverse() : list).map((r) => {
                    const d = draft[r.eventId],
                      rate = quote(r, 'rate', packages);
                    return (
                      <div
                        key={r.eventId}
                        className="rq-row"
                        data-picked={selected.has(r.eventId)}
                      >
                        {check(
                          [r],
                          'انتخاب ' +
                            op(r) +
                            ' ' +
                            name +
                            ' ' +
                            formatUtc(r.sourceTimestamp),
                        )}
                        <span>
                          {op(r)}
                          {last === r && (
                            <small className="rq-accent">آخرین ویرایش</small>
                          )}
                          <small>
                            انجام‌دهنده <bdi>{r.actorName || 'ثبت نشده'}</bdi>
                          </small>
                        </span>
                        <span className="rq-clock">
                          {formatUtc(r.sourceTimestamp)}
                        </span>
                        <span>
                          {formatGiB(r.dataLimitBytes)}
                          <small>
                            {r.durationDays === null
                              ? 'مدت نامشخص'
                              : n(r.durationDays) + ' روز'}
                          </small>
                        </span>
                        <span>
                          <select
                            aria-label={
                              'تصمیم برای ' +
                              name +
                              ' ' +
                              op(r) +
                              ' ' +
                              formatUtc(r.sourceTimestamp)
                            }
                            value={d?.choice ?? ''}
                            onChange={(e) => choose([r], e.target.value)}
                          >
                            <option value="">باز بماند</option>
                            {rate && (
                              <option value="rate">
                                اثر مالی · {n(rate.amountToman)} تومان
                              </option>
                            )}
                            <option value="zero">بدون اثر مالی</option>
                            {packages.length > 0 && (
                              <optgroup label="بسته ثابت">
                                {packages.map((p) => (
                                  <option key={p.id} value={'pkg-' + p.id}>
                                    {p.name} · {formatGiB(p.packageBytes)} ·{' '}
                                    {n(p.amountToman)} تومان
                                  </option>
                                ))}
                              </optgroup>
                            )}
                          </select>
                          {rate ? (
                            <small>هر گیگ {n(r.rateTomanPerGib!)} تومان</small>
                          ) : (
                            <small>نرخ گیگی در دسترس نیست</small>
                          )}
                        </span>
                        <b
                          className={
                            d && d.choice !== 'zero' ? 'rq-accent' : ''
                          }
                        >
                          {d ? n(d.amountToman) : '—'}
                        </b>
                      </div>
                    );
                  })}
                  <details className="rq-info">
                    <summary>جزئیات و علت ابهام</summary>
                    <p>ترتیب دقیق رویدادهای هم‌زمان قطعی نیست.</p>
                    {list.map((r) => (
                      <p key={r.eventId}>
                        {op(r)} · {formatUtc(r.sourceTimestamp)} ·{' '}
                        {shadowReasons[r.code] ?? r.code} · ثبت ابهام{' '}
                        {formatUtc(r.detectedAt)} · شناسه رویداد {n(r.eventId)}{' '}
                        {r.diagnostic && diagnosticText[r.diagnostic]}
                      </p>
                    ))}
                  </details>
                </details>
              );
            })
          )}
          <div className="pagination">
            <button
              className="secondary"
              disabled={busy || !offset}
              onClick={() => navigate(Math.max(0, offset - 10))}
            >
              صفحه قبل
            </button>
            <span>صفحه {n(offset / 10 + 1)}</span>
            <button
              className="secondary"
              disabled={busy || next === null}
              onClick={() => navigate(next!)}
            >
              صفحه بعد
            </button>
          </div>
        </div>
        <aside ref={panel}>
          <div className="rq-caption">
            <h2>پیش‌نویس تصمیم‌ها</h2>
            <button
              className="secondary"
              disabled={!items.length}
              onClick={() => setDraft({})}
            >
              پاک کردن
            </button>
          </div>
          <b>تغییر گروهی · {n(checked.length)} انتخاب</b>
          <div className="rq-tools">
            {[
              ['rate', 'اثر مالی'],
              ['zero', 'بدون اثر مالی'],
              ['', 'باز بماند'],
            ].map(([value, label]) => (
              <button
                key={value}
                className="secondary"
                disabled={!checked.length || busy}
                onClick={() => choose(checked, value)}
              >
                {label}
              </button>
            ))}
          </div>
          <small>
            تیک‌ها فقط برای تغییر گروهی‌اند. هر ردیف مالی جداگانه محاسبه می‌شود.
          </small>
          <Lines items={items} />
          {total}
          <p>
            {n(paid.length)} مالی · {n(items.length - paid.length)} بدون اثر ·{' '}
            {n(rows.filter((r) => !draft[r.eventId]).length)} باز در صفحه
          </p>
          {paid.some((d) => d.row.action === 'data_usage_reset') && (
            <p className="warning-count">
              برای ریست هم مبلغ ثبت می‌شود. اگر ریست و ویرایش مربوط به یک
              فروش‌اند، جمع را دوباره بررسی کنید.
            </p>
          )}
          <button
            disabled={!items.length || busy || failed || saving}
            onClick={() => {
              setFailure('');
              modal.current?.showModal();
            }}
          >
            بازبینی {n(items.length)} تصمیم
          </button>
          <small>
            شامل تمام صفحه‌ها و فیلترها. با خروج از صفحه پیش‌نویس پاک می‌شود.
          </small>
        </aside>
      </div>
      <button
        className="rq-mobile"
        onClick={() => panel.current?.scrollIntoView({ block: 'center' })}
      >
        {n(checked.length)} انتخاب · {n(sum)} تومان · بررسی تصمیم‌ها
      </button>
      <dialog
        ref={modal}
        onCancel={(e) => {
          if (saving) e.preventDefault();
        }}
      >
        <h2>تأیید {n(items.length)} تصمیم از تمام صفحه‌ها</h2>
        <Lines items={items} full />
        {total}
        <p>
          فقط ردیف‌های بالا ثبت می‌شوند. تصمیم ثبت‌شده قابل ویرایش نیست و ممکن
          است صورتحساب معلق آمادهٔ ارسال شود.
        </p>
        {failure && <p role="alert">{failure}</p>}
        <div className="rq-tools">
          <button disabled={saving} onClick={() => void submit()}>
            {saving ? 'در حال ثبت…' : 'تأیید و ثبت نهایی'}
          </button>
          <button
            disabled={saving}
            className="secondary"
            onClick={() => modal.current?.close()}
          >
            بازگشت
          </button>
        </div>
      </dialog>
    </section>
  );
}
