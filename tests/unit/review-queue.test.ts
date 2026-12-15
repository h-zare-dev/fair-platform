import { expect, it, vi } from 'vitest';
import {
  quote,
  groupRows,
  decision,
  type Case,
} from '../../apps/web/components/review-model.js';
import { ReviewSnapshots } from '../../apps/api/dist/owner/infrastructure/review-snapshots.js';
const row: Case = {
  eventId: '1',
  accountId: '4',
  billingAdminId: '5',
  sourceInstanceId: 'primary',
  ownerName: null,
  actorName: null,
  accountName: 'example',
  code: 'AMBIGUOUS_CORRELATION',
  action: 'user_updated',
  dataLimitBytes: '53687091200',
  durationDays: 30,
  sourceTimestamp: '2026-11-20T10:00:00Z',
  detectedAt: '2026-11-21T00:00:00Z',
  localDay: '2026-11-20',
  rateTomanPerGib: '2000',
  rateAssignmentId: '3',
};
it('defaults to open, orders evidence and prices each explicit choice independently', () => {
  const second = {
    ...row,
    eventId: '2',
    action: 'data_usage_reset',
    dataLimitBytes: '107374182400',
  };
  const groups = groupRows([
    second,
    row,
    { ...row, eventId: '3', billingAdminId: '6' },
    { ...row, eventId: '4', localDay: '2026-11-22' },
  ]);
  expect(groups).toHaveLength(3);
  expect(groups[0]![1]).toEqual([row, second]);
  expect(quote(row, '', [])).toBeNull();
  expect(quote({ ...row, rateAssignmentId: null }, 'rate', [])).toBeNull();
  expect(quote({ ...row, dataLimitBytes: '1' }, 'rate', [])?.amountToman).toBe(
    '1',
  );
  expect(
    [row, second].reduce(
      (sum, r) => sum + BigInt(quote(r, 'rate', [])!.amountToman),
      0n,
    ),
  ).toBe(300000n);
  expect(
    decision({ row, choice: 'zero', id: 'k', ...quote(row, 'zero', [])! }),
  ).toEqual({
    id: 'k',
    eventId: '1',
    amountToman: '0',
    bytes: '0',
    rateAssignmentId: null,
    packageId: null,
  });
});
it('reads unique users once, limits fields, honors refresh and expires after a minute', async () => {
  const details = vi.fn((ids: string[]) =>
    Promise.resolve(
      ids.map((externalUserId) => ({
        externalUserId,
        billingAdminId: '5',
        status: 'active',
        dataLimitBytes: null,
        usedTrafficBytes: '0',
        expiresAt: null,
        onHoldDurationSeconds: null,
        resetStrategy: null,
        sourceCreatedAt: '2026-11-19T00:00:00Z',
        sourceEditedAt: null,
        fingerprint: 'internal',
      })),
    ),
  );
  const snapshots = new ReviewSnapshots({ details });
  vi.useFakeTimers();
  try {
    expect((await snapshots.read(['4', '4']))[0]).not.toHaveProperty(
      'fingerprint',
    );
    expect(details).toHaveBeenCalledWith(['4']);
    await snapshots.read(['4']);
    expect(details).toHaveBeenCalledTimes(1);
    await snapshots.read(['4'], true);
    vi.advanceTimersByTime(60000);
    await snapshots.read(['4']);
    expect(details).toHaveBeenCalledTimes(3);
  } finally {
    vi.useRealTimers();
  }
});
