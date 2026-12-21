import { expect, it } from 'vitest';
import { dashboardPeriods } from '../../apps/api/dist/owner/application/dashboard-range.js';
import {
  growth,
  summarizePeriod,
} from '../../apps/web/lib/dashboard-period.js';
import type { SalesRow } from '../../apps/web/lib/sales.js';

it('matches only elapsed accounting days and never borrows a previous close for today', () => {
  expect(dashboardPeriods('1405-09-30', 'day', 0, 'SATURDAY')).toMatchObject({
    days: [],
    comparisonDays: [],
    waiting: true,
  });
  expect(dashboardPeriods('1405-09-30', 'day', 1, 'SATURDAY')).toMatchObject({
    days: ['1405-09-29'],
    comparisonDays: ['1405-09-28'],
    waiting: false,
  });
  expect(dashboardPeriods('1405-09-30', 'week', 0, 'SATURDAY')).toMatchObject({
    days: ['1405-09-28', '1405-09-29'],
    comparisonDays: ['1405-09-21', '1405-09-22'],
  });
  expect(dashboardPeriods('1405-09-30', 'week', 0, 'MONDAY').days).toEqual([]);
  expect(dashboardPeriods('1405-09-30', 'week', 2, 'SATURDAY')).toMatchObject({
    from: '1405-09-14',
    to: '1405-09-20',
  });
});
it('moves by calendar months and handles leap Esfand and a shorter prior month', () => {
  const leap = dashboardPeriods('1404-01-05', 'month', 1, 'SATURDAY');
  expect(leap.days).toHaveLength(30);
  expect(leap.to).toBe('1403-12-30');
  const farvardin = dashboardPeriods('1405-01-31', 'month', 0, 'SATURDAY');
  expect(farvardin.days).toHaveLength(30);
  expect(farvardin.comparisonDays).toHaveLength(29);
  expect(dashboardPeriods('1405-01-10', 'month', 2, 'SATURDAY')).toMatchObject({
    from: '1404-11-01',
    to: '1404-11-30',
  });
});
it('preserves gaps and aggregates only daily rows, even with unresolved evidence', () => {
  const day: SalesRow = {
    day: '1405-09-28',
    admin: null,
    name: null,
    amount: '300',
    bytes: '128',
    created: '200',
    renewed: '100',
    pending: 1,
  };
  const data = {
    ...dashboardPeriods('1405-09-30', 'week', 0, 'SATURDAY'),
    rows: [day, { ...day, day: null, admin: '15' }],
    comparison: [
      { ...day, day: '1405-09-21' },
      { ...day, day: '1405-09-22' },
    ],
  };
  expect(summarizePeriod(data)).toMatchObject({
    complete: false,
    comparable: false,
    average: 300n,
    pending: 1,
    current: { amount: 300n },
  });
  expect(
    summarizePeriod({
      ...data,
      rows: [...data.rows, { ...day, day: '1405-09-29', amount: '100' }],
    }),
  ).toMatchObject({ complete: true, comparable: true, average: 200n });
  expect(growth(4n, 0n)).toBeNull();
  expect(growth(4n, undefined)).toBeNull();
  expect(growth(90n, 120n)).toEqual({ direction: 'down', percent: 25 });
  expect(growth(4n, 3n)).toEqual({ direction: 'up', percent: 33.3 });
});
