import { readFile } from 'node:fs/promises';
import { z } from 'zod';

const upstreamAdmin = z.object({
  id: z.number().int().safe().nonnegative(),
  username: z.string().trim().min(1).max(100),
  telegram_id: z.number().int().safe().nullable().optional(),
  is_disabled: z.boolean().optional(),
});

const PAGE_SIZE = 25;
const MAX_ADMINS = 2000;
const MAX_RESPONSE_BYTES = 128_000;

const adminCollection = z.object({
  admins: z.array(upstreamAdmin).max(PAGE_SIZE),
  total: z.number().int().min(0).max(MAX_ADMINS),
});

export type SyncedTelegramAdmin = {
  id: string;
  username: string;
  chatId: string | null;
  disabled: boolean;
};

export class TelegramAdminSyncError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

/** Official PasarGuard GET /api/admins, X-Api-Key and `admins:read` only. */
export class TelegramAdminSource {
  private readonly url: string;
  constructor(
    baseUrl: string,
    private readonly tokenFile: string,
    private readonly http: typeof fetch = fetch,
    private readonly keyReader: (
      path: string,
      encoding: 'utf8',
    ) => Promise<string> = readFile,
  ) {
    const url = new URL(baseUrl);
    if (
      url.protocol !== 'https:' ||
      !url.hostname ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname !== '/' ||
      url.port
    )
      throw new Error('INVALID_PASARGUARD_BASE_URL');
    this.url = new URL('/api/admins', url).toString();
  }

  async list(): Promise<SyncedTelegramAdmin[]> {
    try {
      const token = (await this.keyReader(this.tokenFile, 'utf8')).trim();
      if (!token || token.length > 1024 || /[\r\n\x00-\x1f\x7f]/.test(token))
        throw new TelegramAdminSyncError('SYNC_CREDENTIAL_INVALID');
      const admins: z.infer<typeof upstreamAdmin>[] = [];
      let expectedTotal: number | undefined;
      for (let offset = 0; offset < MAX_ADMINS; offset += PAGE_SIZE) {
        const url = new URL(this.url);
        url.searchParams.set('offset', String(offset));
        url.searchParams.set('limit', String(PAGE_SIZE));
        url.searchParams.set('sort', 'username');
        const response = await this.http(url.toString(), {
          headers: {
            'X-Api-Key': token,
            Accept: 'application/json',
          },
          method: 'GET',
          redirect: 'error',
          cache: 'no-store',
          credentials: 'omit',
          signal: AbortSignal.timeout(10000),
        });
        if (!response.ok)
          throw new TelegramAdminSyncError(
            response.status === 401
              ? 'SYNC_UNAUTHORIZED'
              : response.status === 403
                ? 'SYNC_PERMISSION_DENIED'
                : `SYNC_HTTP_${response.status}`,
          );
        if (!response.body)
          throw new TelegramAdminSyncError('SYNC_INVALID_RESPONSE');
        const body = response.body as ReadableStream<Uint8Array>;
        const reader = body.getReader();
        const chunks: Uint8Array[] = [];
        let bytes = 0;
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            bytes += value.byteLength;
            if (bytes > MAX_RESPONSE_BYTES) {
              await reader.cancel();
              throw new TelegramAdminSyncError('SYNC_RESPONSE_TOO_LARGE');
            }
            chunks.push(value);
          }
        } finally {
          reader.releaseLock();
        }
        const result = adminCollection.safeParse(
          JSON.parse(Buffer.concat(chunks).toString('utf8')),
        );
        if (!result.success)
          throw new TelegramAdminSyncError('SYNC_INVALID_RESPONSE');
        const parsed = result.data;
        expectedTotal ??= parsed.total;
        if (
          parsed.total !== expectedTotal ||
          parsed.admins.length !== Math.min(PAGE_SIZE, expectedTotal - offset)
        )
          throw new TelegramAdminSyncError('SYNC_INCOMPLETE_PAGE');
        admins.push(...parsed.admins);
        if (admins.length === expectedTotal) break;
      }
      if (admins.length !== expectedTotal)
        throw new TelegramAdminSyncError('SYNC_INCOMPLETE_PAGE');
      const result = admins.map((admin) => ({
        id: String(admin.id),
        username: admin.username,
        chatId:
          admin.telegram_id && admin.telegram_id !== 0
            ? String(admin.telegram_id)
            : null,
        disabled: admin.is_disabled ?? false,
      }));
      if (new Set(result.map((admin) => admin.id)).size !== result.length)
        throw new Error('UPSTREAM_DUPLICATE_ADMINS');
      return result;
    } catch (error) {
      // Only our fixed error codes may cross the API boundary.
      if (error instanceof TelegramAdminSyncError) throw error;
      throw new TelegramAdminSyncError('SYNC_UNAVAILABLE');
    }
  }
}
