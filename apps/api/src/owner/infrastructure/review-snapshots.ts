import type {
  OpeningBaselineDirectory,
  OpeningUser,
} from './opening-baseline-directory.js';

type Snapshot = Pick<
  OpeningUser,
  | 'externalUserId'
  | 'status'
  | 'dataLimitBytes'
  | 'usedTrafficBytes'
  | 'expiresAt'
  | 'onHoldDurationSeconds'
  | 'sourceEditedAt'
> & { fetchedAt: string };

// Display-only. Neither closing nor manual pricing reads this cache.
export class ReviewSnapshots {
  private readonly cache = new Map<string, Snapshot>();
  constructor(
    private readonly source: Pick<OpeningBaselineDirectory, 'details'>,
  ) {}
  async read(accounts: string[], refresh = false) {
    const ids = [...new Set(accounts)];
    const now = Date.now();
    for (const [id, s] of this.cache)
      if (now - Date.parse(s.fetchedAt) >= 60000) this.cache.delete(id);
    const missing = ids.filter((id) => refresh || !this.cache.has(id));
    if (missing.length) {
      const users = await this.source.details(missing);
      for (const id of missing) this.cache.delete(id);
      for (const {
        externalUserId,
        status,
        dataLimitBytes,
        usedTrafficBytes,
        expiresAt,
        onHoldDurationSeconds,
        sourceEditedAt,
      } of users) {
        if (!missing.includes(externalUserId)) continue;
        this.cache.set(externalUserId, {
          externalUserId,
          status,
          dataLimitBytes,
          usedTrafficBytes,
          expiresAt,
          onHoldDurationSeconds,
          sourceEditedAt,
          fetchedAt: new Date().toISOString(),
        });
      }
    }
    const result = ids.flatMap((id) => this.cache.get(id) ?? []);
    for (const id of this.cache.keys()) {
      if (this.cache.size <= 500) break;
      this.cache.delete(id);
    }
    return result;
  }
}
