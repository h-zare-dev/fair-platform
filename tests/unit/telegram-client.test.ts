/* eslint-disable @typescript-eslint/require-await, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-base-to-string, @typescript-eslint/no-unnecessary-type-assertion */
import { describe, expect, it, vi } from 'vitest';
import {
  TelegramBotClient,
  TelegramTransportError,
} from '../../apps/api/src/owner/infrastructure/telegram-client.js';
import { TelegramAdminSource } from '../../apps/api/src/owner/infrastructure/telegram-admin-sync.js';

const token = '123456:AAAAAAAAAAAAAAAAAAAAAAA';
const read = async () => token;
const makeResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

describe('Telegram Bot API transport', () => {
  it('sends HTML text and returns Telegram message ID', async () => {
    const http = vi.fn(async (_url: unknown, options: RequestInit) => {
      const payload = JSON.parse(String(options.body));
      expect(payload.text).toBe('تست');
      expect(payload.parse_mode).toBe('HTML');
      return makeResponse({ ok: true, result: { message_id: 1234 } });
    });
    const client = new TelegramBotClient(
      '/run/secrets/bot',
      http as unknown as typeof fetch,
      read,
    );
    await expect(client.send('123456', 'تست')).resolves.toBe('1234');
    expect(http).toHaveBeenCalledOnce();
  });

  it('exposes 429 retry_after, and treats blocked chat as permanent', async () => {
    const rate = new TelegramBotClient(
      '/secret',
      (async () =>
        makeResponse(
          { ok: false, error_code: 429, parameters: { retry_after: 9 } },
          429,
        )) as typeof fetch,
      read,
    );
    await expect(rate.send('1', 'تست')).rejects.toMatchObject({
      code: 'TELEGRAM_HTTP_429',
      retryable: true,
      retryAfterSeconds: 9,
    });
    const blocked = new TelegramBotClient(
      '/secret',
      (async () =>
        makeResponse({ ok: false, error_code: 403 }, 403)) as typeof fetch,
      read,
    );
    await expect(blocked.send('1', 'تست')).rejects.toMatchObject({
      code: 'TELEGRAM_HTTP_403',
      retryable: false,
    });
  });

  it('never leaks the private token through an error', async () => {
    const failure = new TelegramBotClient(
      '/secret',
      (async () => {
        throw new Error('network token ' + token);
      }) as typeof fetch,
      read,
    );
    const caught = await failure.send('1', 'تست').catch((e) => e);
    expect(caught).toBeInstanceOf(TelegramTransportError);
    expect(String(caught)).not.toContain(token);
    expect(caught.code).toBe('TELEGRAM_NETWORK_UNCERTAIN');
  });
});

describe('PasarGuard Telegram identity sync', () => {
  it('uses read-only authenticated admins endpoint and handles cleared upstream IDs', async () => {
    const http = vi.fn(async (url: unknown, options: RequestInit) => {
      expect(String(url)).toBe(
        'https://panel.example/api/admins?offset=0&limit=100&sort=username',
      );
      expect(options.method).toBe('GET');
      expect(options.headers).toMatchObject({
        'X-Api-Key': token,
      });
      return makeResponse({
        total: 2,
        admins: [
          { id: 123, username: 'ali', telegram_id: 789 },
          { id: 124, username: 'reza', telegram_id: null, is_disabled: true },
        ],
      });
    });
    const client = new TelegramAdminSource(
      'https://panel.example',
      '/secret',
      http as unknown as typeof fetch,
      read,
    );
    await expect(client.list()).resolves.toEqual([
      { id: '123', username: 'ali', chatId: '789', disabled: false },
      { id: '124', username: 'reza', chatId: null, disabled: true },
    ]);
  });

  it('paginates to include all 200 managers, never silently truncating the directory', async () => {
    const http = vi.fn(async (url: unknown, options: RequestInit) => {
      expect(options.headers).toMatchObject({ 'X-Api-Key': token });
      const offset = Number(new URL(String(url)).searchParams.get('offset'));
      return makeResponse({
        total: 200,
        admins: Array.from({ length: 100 }, (_, i) => ({
          id: offset + i + 1,
          username: `admin_${offset + i + 1}`,
          telegram_id: offset + i + 1001,
          is_disabled: false,
        })),
      });
    });
    const client = new TelegramAdminSource(
      'https://panel.example',
      '/secret',
      http as unknown as typeof fetch,
      read,
    );
    const admins = await client.list();
    expect(admins).toHaveLength(200);
    expect(http).toHaveBeenCalledTimes(2);
    expect(admins[199]?.id).toBe('200');
  });

  it('distinguishes a missing admins:read permission without exposing the API key', async () => {
    const client = new TelegramAdminSource(
      'https://panel.example',
      '/secret',
      (async () => makeResponse({ detail: token }, 403)) as typeof fetch,
      read,
    );
    await expect(client.list()).rejects.toMatchObject({
      code: 'SYNC_PERMISSION_DENIED',
      message: 'SYNC_PERMISSION_DENIED',
    });
  });
});
