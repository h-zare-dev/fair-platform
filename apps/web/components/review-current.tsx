'use client';
import { useEffect, useState } from 'react';
import { formatGiB, formatUtc, formatInteger } from '../lib/traffic';
import type { Case } from './review-model';
type Live = {
  externalUserId: string;
  status: string;
  dataLimitBytes: string | null;
  usedTrafficBytes: string;
  onHoldDurationSeconds: number | null;
  expiresAt: string | null;
  sourceEditedAt: string | null;
  fetchedAt: string;
};
const statuses: Record<string, string> = {
  active: 'فعال',
  disabled: 'غیرفعال',
  expired: 'منقضی',
  limited: 'اتمام حجم',
  on_hold: 'معلق',
};
export function useCurrent(rows: Case[], busy: boolean) {
  const [state, set] = useState<{ rows: Case[]; users: Live[] } | null>(null);
  const [revision, refresh] = useState(0);
  const [manual, setManual] = useState<Case[] | null>(null);
  useEffect(() => {
    if (!rows.length || busy) return;
    const abort = new AbortController();
    const eventIds = [
      ...new Map(rows.map((r) => [r.accountId, r.eventId])).values(),
    ];
    async function read() {
      let users: Live[] = [];
      try {
        const res = await fetch(
          '/api/v1/owner/operations/accounting/review-status',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-fair-csrf': '1' },
            cache: 'no-store',
            signal: abort.signal,
            body: JSON.stringify({ eventIds, refresh: manual === rows }),
          },
        );
        if (res.ok) users = (await res.json()) as Live[];
      } catch {
        /* Live status is optional and cannot change a draft. */
      }
      if (!abort.signal.aborted) set({ rows, users });
    }
    void read();
    return () => abort.abort();
  }, [rows, busy, revision, manual]);
  return {
    users: state?.rows === rows ? state.users : null,
    reload: () => {
      set(null);
      setManual(rows);
      refresh((v) => v + 1);
    },
  };
}
export function Current({
  account,
  users,
}: {
  account: string;
  users: Live[] | null;
}) {
  const u = users?.find((x) => x.externalUserId === account);
  return (
    <div className="rq-current">
      <strong>وضعیت فعلی پاسارگارد</strong>
      {!u ? (
        <span>
          {users ? 'در دسترس نیست یا حساب پیدا نشد' : 'در حال دریافت…'}
        </span>
      ) : (
        <>
          <b>{statuses[u.status] ?? 'نامشخص'}</b>
          <span>
            سقف{' '}
            {u.dataLimitBytes && u.dataLimitBytes !== '0'
              ? formatGiB(u.dataLimitBytes)
              : 'نامحدود یا نامشخص'}
          </span>
          <span>مصرف {formatGiB(u.usedTrafficBytes)}</span>
          {u.expiresAt && <span>انقضا {formatUtc(u.expiresAt)}</span>}
          {u.onHoldDurationSeconds != null && u.onHoldDurationSeconds > 0 && (
            <span>
              اعتبار پس از فعال‌سازی{' '}
              {u.onHoldDurationSeconds % 86400 === 0
                ? formatInteger(u.onHoldDurationSeconds / 86400) + ' روز'
                : formatInteger(u.onHoldDurationSeconds) + ' ثانیه'}
            </span>
          )}
          {u.sourceEditedAt && (
            <small>آخرین ویرایش {formatUtc(u.sourceEditedAt)}</small>
          )}
          <small>استعلام {formatUtc(u.fetchedAt)}</small>
        </>
      )}
    </div>
  );
}
