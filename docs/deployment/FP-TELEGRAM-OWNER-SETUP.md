# Telegram reports — Owner-only configuration and activation

**Status:** Implementation proposal in Draft PR; **do not deploy or enable**
without a separate Owner-reviewed migration/operations approval. Live billing
and SHADOW classification are unchanged.

## Runtime credentials and ENV

On the Owner host, place secrets in files owned by root, with mode `0600`:

| Root-host file | Purpose / access |
| --- | --- |
| `${SECRETS_DIR}/telegram_bot_token` | Token issued by BotFather; mounted only for `owner-api` |
| `${SECRETS_DIR}/pasarguard_admin_api_key` | Dedicated **read-only** PasarGuard API key; only `admins:read` needed for `GET /api/admins`; mounted only for `owner-api` |

Use the **separate** `docker/production/telegram.env.example` template to create
`/etc/fair-production/telegram.env` (root:root, `0600`). This is a Compose
`--env-file`; it is intentionally **not** `release.env`, whose allowlist and
digest pinning must remain protected. Never put tokens or API keys in the ENV
file or Docker Compose source. Staging's optional `compose.telegram.yml` works
the same way; it overrides existing legacy hardcoded staging close/base-URL
settings only when explicitly selected.

| ENV name | Example or default | Meaning |
| --- | --- | --- |
| `PASARGUARD_BASE_URL` | `https://panel.example` | Verified PasarGuard HTTPS host; no path |
| `FAIR_TIME_ZONE` | `Asia/Tehran` | Must match Fair's unchanged SHADOW reporting timezone |
| `FAIR_TELEGRAM_LOG_CHAT_ID` | `-100…` | Numeric management group/supergroup chat ID; never a public invite link |
| `FAIR_TELEGRAM_SYNC_TIME` | `23:50` | Daily local PasarGuard ID synchronization |
| `FAIR_TELEGRAM_SEND_TIME` | `02:40` | Earliest local automatic dispatch; **after** nightly accounting close |
| `FAIR_TELEGRAM_SEND_INTERVAL_MS` | `1500` | Global minimum time between delivery starts; code enforces 1200 ms minimum |
| `FAIR_TELEGRAM_GROUP_INTERVAL_MS` | `4000` | Group/copy minimum interval; code enforces 3200 ms minimum |

The optional overlay itself binds `FAIR_TELEGRAM_BOT_TOKEN_FILE` and
`FAIR_TELEGRAM_PASARGUARD_API_KEY_FILE` to `/run/secrets/…`. Keep them out of
ordinary `.env` values. Choose a Telegram bot with no unrelated webhook
processing; a bot cannot initiate a private conversation until the manager
has sent `/start` to that same bot. For copies, add the bot to the management
group with permission to post. Test with `getMe` first, then manually sync;
review missing and overridden IDs, and finally enqueue the **`تست`-only**
campaign. Each Telegram success means the API accepted the message, not that
the manager read it. A blocked bot or wrong chat ID is visible as `FAILED`.

## Activation gates and important cautions

1. The default production/staging deployment intentionally **does not select**
   `compose.telegram.yml`. A separate Owner-approved operator action must add
   the overlay after files and required PostgreSQL migration exist. PostgreSQL
   reporting tables are additive but the protected generic production upgrader
   currently fails closed on novel schema changes. An explicitly reviewed
   migration/release procedure is therefore a prerequisite; never bypass the
   schema-change guard just to ship a feature.
2. Even with the overlay mounted, the persisted `enabled` switch defaults to
   **OFF**. The Owner turns it ON in `/settings/telegram` after testing.
3. Reports only use Fair's existing Jalali calendar and immutable SHADOW
   day statements. Weekly/monthly periods with missing daily closure evidence
   are held; current SHADOW does **not** create zero-activity closure rows.
   A separately approved zero-day finalization rule is required before
   guaranteeing all weekly/monthly reports. An operator must not bypass this
   by treating absent history as verified zero.
4. The delivery queue persists in PostgreSQL. `429` responses honor Telegram's
   `retry_after`; `5xx` and uncertain network failures retry up to five times,
   then require an explicit resend. A UI resend preserves the original message
   text and history. A lost Telegram success response can still cause a duplicate
   message after timeout/restart; the Bot API has no exactly-once idempotency key.
5. A single running Owner API instance is assumed for process-level pacing;
   horizontal replicas require a PostgreSQL-backed global throttle before
   increasing concurrency. At 200 admins plus 200 management copies, a complete
   campaign may legitimately take **over 15 minutes**. Never remove delays to
   force an immediate mass-send.
6. This feature does not activate LIVE billing, send CSVs or rewrite monetary
   values. It cannot deliver a pending SHADOW day or incomplete period.

**Verification before production:** existing CI, protected staging tests,
dedicated Telegram unit/API tests, production schema migration rehearsal and
backup, plus a controlled one-admin → ten-admin → 200-admin manual campaign.
The Owner must explicitly approve migration, secret mounting and activation.
