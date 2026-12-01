/* eslint-disable @typescript-eslint/require-await */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createOwnerApi, COOKIE } from '../../apps/api/dist/owner/app.js';
import type { OwnerAuth } from '../../apps/api/dist/owner/application/auth.js';
import type { OperationsReader } from '../../apps/api/dist/owner/application/operations.js';
import type { TelegramReporting } from '../../apps/api/dist/owner/infrastructure/telegram-reporting.js';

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
});
