# Telegram reports — Owner-only configuration and activation

**Status:** Draft PR only. Do **not** merge, deploy, execute a migration on a
production database or enable Telegram without separate Owner approval and a
verified restore rehearsal. Live billing and SHADOW classification are unchanged.

## Runtime credentials and ENV

On the Owner host, place the two Telegram **secret files** under the existing
`/etc/fair-production/secrets` directory (`root:root`, `0700`). Each secret
file must be **`1000:1000`, `0600`**, matching the API's unprivileged `node`
user; `root:root` / `0600` is **not readable** by this user through a local
Compose file secret. Do not chmod the secrets `0644` to work around this.

| Root-host file | Purpose / access |
| --- | --- |
| `${SECRETS_DIR}/telegram_bot_token` | Token issued by BotFather; mounted only for `owner-api` |
| `${SECRETS_DIR}/pasarguard_admin_api_key` | Dedicated **read-only** PasarGuard API key; only `admins:read` needed for `GET /api/admins`; mounted only for `owner-api` |

Use the **separate** `docker/production/telegram.env.example` template to create
`/etc/fair-production/telegram.env` (root:root, `0600`). This is a Compose
`--env-file`; it is intentionally **not** `release.env`, whose allowlist and
digest pinning must remain protected. Never put tokens or API keys in the ENV
file or Docker Compose source. Staging's optional `compose.telegram.yml` works
the same way; it is **not** part of the automatic staging release.

| ENV name | Example or default | Meaning |
| --- | --- | --- |
| `PASARGUARD_BASE_URL` | `https://panel.example` | Verified PasarGuard HTTPS host; no path |
| `FAIR_TIME_ZONE` | `Asia/Tehran` | Must match Fair's unchanged SHADOW reporting timezone |
| `FAIR_TELEGRAM_LOG_CHAT_ID` | `-100…` | Numeric management group/supergroup chat ID; never a public invite link |
| `FAIR_TELEGRAM_SYNC_TIME` | `23:50` | Daily local PasarGuard ID synchronization |
| `FAIR_TELEGRAM_SEND_TIME` | `02:40` | Earliest local automatic dispatch; **after** nightly accounting close |
| `FAIR_TELEGRAM_SEND_INTERVAL_MS` | `1500` | Global minimum time between delivery starts; code enforces 1200 ms minimum |
| `FAIR_TELEGRAM_GROUP_INTERVAL_MS` | `4000` | Group/copy minimum interval; code enforces 3200 ms minimum |

**Manual-first rollout (2026-12-01 Owner correction):** The runtime's
`FAIR_SHADOW_CLOSE_TIME` defaults to `02:10`, so the safe Telegram default
remains `02:40`. If the *actual, independently verified* production close is
`00:10 Asia/Tehran`, configure `FAIR_TELEGRAM_SEND_TIME=00:20` in the separate
host `telegram.env` (not in Docker source), with upstream ID sync at `23:50`.
The earliest send clock is not proof of settlement: each statement must have
an independently finalized daily SHADOW record before being dispatched.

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

1. The production upgrader permits only the **exact pinned** source transition
   from the previously approved GiB-review migration to
   `TelegramReports1792800000000`. Every other change to a protected schema or
   PostgreSQL Docker image remains blocked with `SCHEMA_OR_POSTGRES_CHANGED`.
   The production operator must first review and verify the current image,
   existing database/SHADOW volume, backup, off-host recovery evidence, and
   dedicated migration. Do **not** run the generic `migrate` CLI on production.
2. The production updater loads `compose.telegram.yml` **only when** an Owner
   separately provisions `/etc/fair-production/telegram.env` (root:root,
   `0600`) and both secrets, and confirms the interactive prompt. No Telegram
   credentials are copied to `release.env`, the immutable Docker definitions,
   or the repository. The updater verifies secret file ownership and mode,
   then validates the merged Compose configuration. Without `telegram.env`,
   the overlay stays absent and Telegram cannot connect.
   The updater rejects any extra Telegram ENV keys (including `POSTGRES_IMAGE`,
   `DATABASE_URL`, `SECRETS_DIR` or `FAIR_SHADOW_ENABLED`), malformed local
   times, timezone changes, invalid chat IDs, dangerously fast pacing, and a
   PasarGuard URL that disagrees with `directory.env`. Store only the seven
   documented non-secret values in `telegram.env`.
3. Migration **must run before** replacing the Owner API; the upgrader uses
   `migrate-telegram-reports` after an existing-data `pg_dump` and independent
   operator confirmation. It checks the **same running PostgreSQL container ID
   and `fair-production_postgres_data` mount** before and after the migration
   and after application startup, and uses `--no-deps` for application-only
   restarts. It never uses `down -v`, resets the named volume, or recreates
   PostgreSQL. Database migrations are **not rolled back automatically** if an
   API container fails; keep previous application images, and use the documented
   recovery plan if a migration itself fails.
4. **Staging has a separate owner-approved gate.** Its `release-check` includes
   the Telegram migration name and compiled SHA-256 hash. Prior to an automatic
   staging release, the Owner must explicitly review and approve the hash on
   the staging host via the existing `approve-fp004-upgrade.py` operator flow,
   selecting `telegram-reports` (if GiB review already approved) or
   `gib-and-telegram-reports` (if **both** are still unapproved). Both modes
   require unchanged old migration hashes and unchanged Staging Compose, and
   compare database identity before/after. A blocked staging gate is a safe
   failure, **not** permission to delete or replace its database volume.
5. Even with the overlay mounted, the persisted `enabled` switch defaults to
   **OFF** and now controls **automatic scheduling only**. Connection test and
   admin-ID sync do not send reports. The Owner can use **تست یک مدیر** for one
   verified positive/private chat ID or send an explicitly selected historical
   report while auto scheduling remains OFF; the single-admin send does **not**
   copy to the management group or silently fall back there. The all-manager
   test is **real transmission of `تست` even while automatic is OFF** and
   requires the typed phrase **تست همه**. Do not select it during single-recipient
   trials. The Owner turns automatic ON only after disabling the legacy bot.
   A pending old `AUTO` row becomes auditable FAILED when the auto flag toggles,
   so reopening the switch cannot flush old automatic backlogs; manual rows
   and immutable report snapshots are untouched. A network call already in
   flight cannot be recalled.
6. Reports only use Fair's existing Jalali calendar and immutable SHADOW
   day statements. Weekly/monthly periods with missing daily closure evidence
   are held; current SHADOW does **not** create zero-activity closure rows.
   A separately approved zero-day finalization rule is required before
   guaranteeing all weekly/monthly reports. An operator must not bypass this
   by treating absent history as verified zero.
7. The delivery queue persists in PostgreSQL. `429` responses honor Telegram's
   `retry_after`; `5xx` and uncertain network failures retry up to five times,
   then require an explicit resend. A UI resend preserves the original message
   text and history. A lost Telegram success response can still cause a duplicate
   message after timeout/restart; the Bot API has no exactly-once idempotency key.
8. A single running Owner API instance is assumed for process-level pacing;
   horizontal replicas require a PostgreSQL-backed global throttle before
   increasing concurrency. At 200 admins plus 200 management copies, a complete
   campaign may legitimately take **over 15 minutes**. Never remove delays to
   force an immediate mass-send.
9. This feature does not activate LIVE billing, send CSVs or rewrite monetary
   values. It cannot deliver a pending SHADOW day or incomplete period.

**Safe Owner rollout sequence:**

1. Keep PR **Draft** until all code checks pass and unresolved business blockers
   (including zero-activity closure evidence for weekly/monthly reporting) are
   explicitly accepted. Merging this PR is **not** an authorization to deploy.
   CI now includes a disposable PostgreSQL 17 rehearsal that creates the entire
   **pre-Telegram** migration history, seeds synthetic completed and pending
   SHADOW days plus source and replay evidence, snapshots hashes and row counts
   for **every existing table**, migrates to Telegram, and asserts all old
   logical row contents and daily financial views remain unchanged. No private
   production dump is fetched by PR workflows or committed as a fixture.
2. Verify an **off-server, recoverable backup** and a restore rehearsal to an
   isolated throwaway PostgreSQL instance; record database name, row counts for
   SHADOW accounting/day reports, and immutable day totals **before** migration.
   The updater's automatic local dump is an additional guard, not a substitute.
3. Test the pinned migration on a copy of the active database; compare SHADOW
   row counts, day totals, migration history, and source identity after the
   migration. The additive Telegram tables may appear, but existing financial
   rows and calculations must remain unchanged. Reject any discrepancy.
4. Separately authorize the Staging compatibility hash update, inspect its
   result, then authorize the interactive production upgrade if appropriate.
   Ensure the running SHADOW mode remains `true`, and the PostgreSQL container
   identity/volume are unchanged.
5. While **automatic remains OFF**, verify `getMe`, exact private and group
   chat IDs and manual sync. Run `تست یک مدیر`, then manually send one fully
   closed report to that manager from Reports, and verify `SENT`/failed/retry
   plus Telegram receipt. The bulk report action shows ready/held counts and
   checks a snapshot confirmation token before queueing; it may send real
   reports even with automation OFF. Only after deliberately transitioning
   away from the legacy bot should the Owner enable automatic reports for
   *future* finalized days. Start with one admin, then ten, then a supervised
   bulk batch; the `SENT` state does not prove a human read the message.

**What code-only tests cannot guarantee:** no CI or static review can prove
that the live production database will be safe without inspecting the real
installation, its already-applied migrations, storage mounts and a successful
restore on a disposable copy. The Owner must still explicitly approve each
live operation. Never `docker compose down -v`, rename the Compose project,
invoke a fresh installer on an existing volume, or run `typeorm migration:revert`
on production.

**Private database rehearsal:** A real-data restore test, if authorized, must
run against an **isolated disposable copy** in an Owner-controlled private
environment. Never upload an unredacted PostgreSQL dump (owner logins,
password hashes, webhook payloads, subscription URLs, customer identifiers)
to a public repository, PR, Actions artifact, workflow log or ChatGPT chat.
An anonymized test fixture is suitable for a regular GitHub PR/CI job; keep any
original encrypted backup and decryption key out of the workflow entirely.

## Schedule settings in the Owner panel

Upgrade from a deployment with the Telegram messages migration already
applied. The reviewed updater preserves the existing PostgreSQL container and
volume, takes its existing pre-upgrade dump, and prompts separately for the
additive Telegram schedule migration. The migration adds only the
`fair_telegram_settings.schedule` column and its runtime write permission.
Keep the verified off-host backup before updating.

In Telegram settings, choose the daily, weekly and monthly periods, enter the
Tehran nightly close, sync and send times, then save the schedule. The running
services pick up the settings on their next scheduler tick. Existing ENV times
are the defaults until the Owner saves overrides. Bot credentials, upstream
configuration, management destination and rate limits remain host settings.

For a staged handover where the old bot still sends the monthly statement,
save daily and weekly on and monthly off before enabling the master automatic
switch. Disabling an individual period cancels only outstanding automatic
deliveries for that period. Manual sends remain available. Automatic sends
require a finalized accounting day or a complete week/month within the
activation window. Keep `FAIR_SHADOW_ENABLED=true` to collect and close days.
