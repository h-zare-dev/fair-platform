/* eslint-disable @typescript-eslint/require-await */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createOwnerApi, COOKIE } from '../../apps/api/dist/owner/app.js';
import type { OwnerAuth } from '../../apps/api/dist/owner/application/auth.js';
import type { OperationsReader } from '../../apps/api/dist/owner/application/operations.js';
import {
  TelegramReportBlocked,
  type TelegramReporting,
} from '../../apps/api/dist/owner/infrastructure/telegram-reporting.js';

const origin = 'https://panel.example';
const auth = {
  authenticated: async (s: string | null) => s === 'owner-session',
} as OwnerAuth;
const reader = { ready: async () => undefined } as OperationsReader;
const headers = {
  cookie: `${COOKIE}=owner-session`,
  origin,
  'x-fair-csrf': '1',
  'content-type': 'application/json',
};

describe('Telegram Owner-only routes', () => {
  let app: Awaited<ReturnType<typeof createOwnerApi>>;
  afterEach(async () => {
    if (app) await app.close();
  });

  it('rejects anonymous, cross-origin, invalid dates and missing test confirmation', async () => {
    const testAll = vi.fn(async () => ({ queued: 200, missing: 0 }));
    const service = {
      testAll,
      status: async () => ({ enabled: false }),
      queueOne: vi.fn(async () => ({ reportId: '1', deliveries: [] })),
    } as unknown as TelegramReporting;
    app = await createOwnerApi(
      auth,
      reader,
      origin,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      service,
    );
    const test = '/api/v1/owner/telegram/test-all';
    expect(
      (
        await app.inject({
          method: 'POST',
          url: test,
          headers: { ...headers, cookie: '' },
          payload: { confirm: 'تست' },
        })
      ).statusCode,
    ).toBe(401);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: test,
          headers: { ...headers, origin: 'https://evil.example' },
          payload: { confirm: 'تست' },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: test,
          headers,
          payload: { confirm: 'anything else' },
        })
      ).statusCode,
    ).toBe(400);
    expect(testAll).not.toHaveBeenCalled();
    expect(
      (
        await app.inject({
          method: 'POST',
          url: test,
          headers,
          payload: { confirm: 'تست' },
        })
      ).json(),
    ).toEqual({ queued: 200, missing: 0 });
    expect(testAll).toHaveBeenCalledOnce();
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/v1/owner/telegram/reports/queue',
          headers,
          payload: { adminId: '17', period: 'month', date: '1404-12-30' },
        })
      ).statusCode,
    ).toBe(400);
  });

  it('keeps global Telegram disabled when no service was provided', async () => {
    app = await createOwnerApi(auth, reader, origin);
    expect(
      (await app.inject({ url: '/api/v1/owner/telegram/status', headers }))
        .statusCode,
    ).toBe(503);
  });

  it('requires Owner confirmation for bulk sends and allows one-manager testing with automation OFF', async () => {
    const testOne = vi.fn(() => Promise.resolve({ queued: 1 }));
    const bulkPreview = vi.fn(async () => ({
      recipients: 200,
      ready: 195,
      held: 5,
      confirmationToken: 'a'.repeat(64),
    }));
    const queueAll = vi.fn(async () => ({ queued: 195, held: 5 }));
    const service = {
      status: async () => ({ enabled: false }),
      testOne,
      bulkPreview,
      queueAll,
    } as unknown as TelegramReporting;
    app = await createOwnerApi(
      auth,
      reader,
      origin,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      service,
    );
    const url = '/api/v1/owner/telegram/test-one';
    expect(
      (
        await app.inject({
          method: 'POST',
          url,
          headers: { ...headers, cookie: '' },
          payload: { adminId: '17' },
        })
      ).statusCode,
    ).toBe(401);
    expect(
      (
        await app.inject({
          method: 'POST',
          url,
          headers,
          payload: { adminId: '17', fallbackToManagement: true },
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await app.inject({
          method: 'POST',
          url,
          headers,
          payload: { adminId: '17' },
        })
      ).json(),
    ).toEqual({ queued: 1 });
    expect(testOne).toHaveBeenCalledWith('17');

    expect(
      (
        await app.inject({
          url: '/api/v1/owner/telegram/reports/preview?period=day&date=1405-09-10',
          headers,
        })
      ).json(),
    ).toMatchObject({ recipients: 200, ready: 195 });
    expect(bulkPreview).toHaveBeenCalledWith('day', '1405-09-10');
    const bulkUrl = '/api/v1/owner/telegram/reports/queue-all';
    for (const payload of [
      { period: 'day', date: '1405-09-10' },
      { period: 'day', date: '1405-09-10', confirmationToken: 'invalid' },
    ])
      expect(
        (
          await app.inject({
            method: 'POST',
            url: bulkUrl,
            headers,
            payload,
          })
        ).statusCode,
      ).toBe(400);
    expect(queueAll).not.toHaveBeenCalled();
    expect(
      (
        await app.inject({
          method: 'POST',
          url: bulkUrl,
          headers,
          payload: {
            period: 'day',
            date: '1405-09-10',
            confirmationToken: 'a'.repeat(64),
          },
        })
      ).json(),
    ).toEqual({ queued: 195, held: 5 });
    expect(queueAll).toHaveBeenCalledWith('day', '1405-09-10', 'a'.repeat(64));
  });

  it('uses the exact selected row date and private scope with automation OFF', async () => {
    const queueOne = vi.fn(async () => ({
      reportId: '9',
      deliveries: [{ role: 'ADMIN', status: 'PENDING' }],
    }));
    const deliveryHistory = vi.fn(async () => []);
    const service = {
      status: async () => ({ enabled: false }),
      queueOne,
      deliveryHistory,
    } as unknown as TelegramReporting;
    app = await createOwnerApi(
      auth,
      reader,
      origin,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      service,
    );
    for (const [period, date] of [
      ['day', '1405-09-10'],
      ['week', '1405-09-07'],
      ['month', '1405-08-01'],
    ]) {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/owner/telegram/reports/queue',
        headers,
        payload: { adminId: '17', period, date, scope: 'admin', resend: true },
      });
      expect(response.statusCode).toBe(201);
      expect(queueOne).toHaveBeenLastCalledWith(
        '17',
        period,
        date,
        'admin',
        true,
      );
    }
    const response = await app.inject({
      url: '/api/v1/owner/telegram/reports/history?period=day&date=1405-09-10&adminId=17',
      headers,
    });
    expect(response.statusCode).toBe(200);
    expect(deliveryHistory).toHaveBeenCalledWith('day', '1405-09-10', '17');

    for (const code of [
      'PERIOD_NOT_CLOSED',
      'PERIOD_MISSING_DAILY_CLOSURES',
      'PERIOD_PENDING_REVIEW',
    ]) {
      queueOne.mockRejectedValueOnce(new TelegramReportBlocked(code));
      const blocked = await app.inject({
        method: 'POST',
        url: '/api/v1/owner/telegram/reports/queue',
        headers,
        payload: { adminId: '17', period: 'week', date: '1405-09-07' },
      });
      expect(blocked.statusCode).toBe(409);
      expect(blocked.json()).toMatchObject({ message: code });
    }
    queueOne.mockRejectedValueOnce(new Error('private upstream details'));
    const unknown = await app.inject({
      method: 'POST',
      url: '/api/v1/owner/telegram/reports/queue',
      headers,
      payload: { adminId: '17', period: 'week', date: '1405-09-07' },
    });
    expect(unknown.statusCode).toBe(503);
    expect(unknown.json()).toMatchObject({ message: 'Request failed' });
  });

  it('requires explicit Owner confirmation for a custom broadcast', async () => {
    const broadcastPreview = vi.fn(async () => ({
      recipients: 134,
      missing: 2,
      confirmationToken: 'a'.repeat(64),
    }));
    const broadcast = vi.fn(async () => ({ queued: 134, missing: 2 }));
    const service = {
      broadcastPreview,
      broadcast,
    } as unknown as TelegramReporting;
    app = await createOwnerApi(
      auth,
      reader,
      origin,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      service,
    );
    const url = '/api/v1/owner/telegram/broadcast';
    const message = 'سلام مدیران 🌷\n<متن> & اطلاعیه';
    const confirmationToken = 'a'.repeat(64);
    const payload = { message, confirmationToken };
    for (const [invalidHeaders, status] of [
      [{ ...headers, cookie: '' }, 401],
      [{ ...headers, origin: 'https://evil.example' }, 403],
    ] as const) {
      expect(
        (
          await app.inject({
            method: 'POST',
            url,
            headers: invalidHeaders,
            payload,
          })
        ).statusCode,
      ).toBe(status);
    }
    for (const invalid of [
      { message },
      { ...payload, message: '  ' },
      { ...payload, message: 'x'.repeat(3901) },
      { ...payload, confirmationToken: 'invalid' },
      { ...payload, chatId: '170001' },
    ]) {
      expect(
        (
          await app.inject({
            method: 'POST',
            url,
            headers,
            payload: invalid,
          })
        ).statusCode,
      ).toBe(400);
    }
    expect(broadcast).not.toHaveBeenCalled();
    const preview = await app.inject({
      method: 'POST',
      url: url + '/preview',
      headers,
      payload: { message },
    });
    expect(preview.statusCode).toBe(201);
    expect(broadcastPreview).toHaveBeenCalledWith(message);
    expect(broadcast).not.toHaveBeenCalled();
    const result = await app.inject({
      method: 'POST',
      url,
      headers,
      payload,
    });
    expect(result.json()).toEqual({ queued: 134, missing: 2 });
    expect(broadcast).toHaveBeenCalledWith(message, confirmationToken);
    broadcast.mockRejectedValueOnce(
      new TelegramReportBlocked('TEST_RATE_LIMITED'),
    );
    const limited = await app.inject({
      method: 'POST',
      url,
      headers,
      payload,
    });
    expect(limited.statusCode).toBe(409);
    expect(limited.json()).toMatchObject({ message: 'TEST_RATE_LIMITED' });
  });
});
