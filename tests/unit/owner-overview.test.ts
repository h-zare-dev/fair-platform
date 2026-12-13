import { it, expect } from 'vitest';
import { dashboardStart } from '../../apps/api/src/owner/application/dashboard-range.js';
import { sales } from '../../apps/web/lib/sales.js';
it('includes the last closed day and crosses Jalali year boundaries', () => {
  expect(dashboardStart('1405-01-03', '7')).toBe('1404-12-26');
  expect(dashboardStart('1405-07-30', '6m')).toBe('1405-01-30');
  expect(dashboardStart('1405-06-31', '6m')).toBe('1404-12-29');
});
it('ranks managers across the full period without rounding amounts or losing unmatched charges', () => {
  const row = {
    admin: null,
    name: 'A',
    day: '1405-01-01',
    amount: '9007199254740993',
    bytes: '123',
    created: '9007199254740993',
    renewed: '0',
    pending: 1,
  };
  const result = sales([
    { ...row, day: null, admin: '1', amount: '9007199254740998', pending: 2 },
    { ...row, day: null, admin: '2', amount: '9007199254740994' },
    row,
    {
      ...row,
      day: '1405-01-02',

      amount: '9007199254740994',
      created: '0',
      renewed: '9007199254740992',
    },
    { ...row, day: '1405-01-03', amount: '5', created: '5' },
  ]);
  expect(result.managers.map((m) => m.id)).toEqual(['1', '2']);
  expect(result.amount).toBe(18014398509481992n);
  expect(result.bytes).toBe(369n);
  expect(result.other).toBe(2n);
  expect(result.days).toHaveLength(3);
  expect(result.managers[0]?.pending).toBe(2);
});
