# Telegram reports — Owner-only configuration and activation

The Owner panel supports manual and automatic Telegram delivery while accounting remains in SHADOW. For eligibility, previously held days, sparse weeks and manual recovery see [statement delivery](../REPORTING.md). Treat every confirmed message as a real external send.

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

Production uses the existing verified PasarGuard base URL from `directory.env`.
For a new opt-in installation, provision both secrets first. Create an empty, root-owned
`/etc/fair-production/telegram.enabled` (0600) before the approved setup or upgrade.
The marker only selects secret mounts. Automatic reporting remains an Owner choice.
Configure the numeric management group ID and pacing under Telegram → گروه و سرعت ارسال.
The global and group defaults are 1500 and 4000 ms. Minimums are 1200 and 3200 ms.
Confirm the destination before saving. Already queued messages keep their original destination.
Use the schedule tab for close, sync, send and period selection. Save general display
preferences under General. Financial parameters here are informational only.

The optional overlay itself binds `FAIR_TELEGRAM_BOT_TOKEN_FILE` and
`FAIR_TELEGRAM_PASARGUARD_API_KEY_FILE` to `/run/secrets/…`. Keep them out of
ordinary `.env` values. Choose a Telegram bot with no unrelated webhook
processing; a bot cannot initiate a private conversation until the manager
has sent `/start` to that same bot. For copies, add the bot to the management
group with permission to post. Test with `getMe` first, then manually sync;
review missing and overridden IDs, then verify the exact destination before sending any message. Connection tests and destination sync alone do not send statements.

## Activation gates and important cautions

1. Check the [production upgrade guide](PRODUCTION-SHADOW-INSTALL.md). Telegram report, message and schedule migrations are distinct reviewed transitions. Verify the installed predecessor, recovery evidence and exact candidate. Never run a generic migration against production.

2. Upgrading from `f51046d686cdb881731ab886f23ce09bcf41c4ea` requires the supervised
   panel-settings transition. Keep the existing root-only telegram.env and shadow-schedule.env
   in place. The updater validates both before importing preferences over stdin. Existing
   database schedule keys win, including enabled periods and custom times. The import is
   retry-safe. It does not requeue reports, change automatic activation or recalculate days.
   After healthy activation the old files move to `history/*.env.pre-panel` and previous
   release manifests to `history/releases/` under /etc/fair-production. Current local retention preserves the active and two previous installed bundles and their pins.
   Verify the group, clocks, intervals, report periods and activation state in the panel.
   For manual recovery of the prior bundle, restore the matching release manifest and original
   root-only configuration files from history before starting the old application.
   Retain the additive table. Reconcile any settings edits made since cutover before rollback.
3. Migration **must run before** replacing the Owner API; the upgrader uses the applicable dedicated migration command after an existing-data `pg_dump` and independent
   operator confirmation. It checks the **same running PostgreSQL container ID
   and `fair-production_postgres_data` mount** before and after the migration
   and after application startup, and uses `--no-deps` for application-only
   restarts. It never uses `down -v`, resets the named volume, or recreates
   PostgreSQL. Database migrations are **not rolled back automatically** if an
   API container fails; keep previous application images, and use the documented
   recovery plan if a migration itself fails.
4. Current publication does not operate a Staging host. Historical hash-approval procedures must not be used to bypass a production compatibility check.
5. The master switch defaults off. Unspecified period flags individually default on. Set all three explicitly before enabling. Activation needs a configured bot and directory plus a successful recent sync. Changing the master switch invalidates outstanding automatic obligations. Period deactivation affects that period’s outstanding automatic work. An in-flight network request cannot be recalled.
6. Use **ارسال پیام** for a chosen active destination, including numeric groups and channels. The older private-only test endpoint is separate. **ارسال پیام به همه مدیران** previews a custom announcement to distinct active destinations. Neither composer adds an implicit management recipient. Statements use different [routing and fallback rules](../REPORTING.md).

7. The delivery queue persists in PostgreSQL. `429` responses honor Telegram's
   `retry_after`; `5xx` and uncertain network failures allow up to five attempts in total,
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

1. Review the [synthetic schema upgrade test](../../tests/integration/telegram-schema-upgrade.test.ts). It creates the entire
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
4. Authorize the interactive upgrade only after compatibility and recovery checks. Confirm the original SHADOW state, PostgreSQL container identity and volume.
5. During the initial handover verify connectivity and sync with automation off. Confirm a known destination, then check delivery history and actual receipt. A bulk preview does not send anything. Its confirmation sends real reports. Avoid overlap with a legacy sender for the same period.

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

Historical prerequisite for the earlier schedule migration only. The Telegram messages migration must already be applied. The reviewed updater preserves the existing PostgreSQL container and
volume, takes its existing pre-upgrade dump, and prompts separately for the
additive Telegram schedule migration. The migration adds only the
`fair_telegram_settings.schedule` column and its runtime write permission.
Keep the verified off-host backup before updating.

In Telegram settings, choose the daily, weekly and monthly periods, enter the
Tehran nightly close, sync and send times, then save the schedule. The running
services pick up the settings on their next scheduler tick. The two checkboxes for
automatic delivery and management copies save immediately. Period switches and
times need Save schedule. Closing affects nightly accounting even when automatic
delivery is off. Send time is the earliest eligible start, not a delivery guarantee.

Use the management and pacing tab for the negative group chat ID and both
intervals. Each accepts up to 300000 ms. Save this form separately. A concurrent
group change requires reloading the current destination before retrying.
A group can receive statements for managers without destinations even with
copies disabled. The recipients tab shows per-manager overrides. Test connection
and sync in the status tab without sending a report. See the [configuration
inventory](../ENV-INVENTORY-FA.md) for the separation between database settings
and mounted secrets.

For a staged handover where the old bot still sends the monthly statement,
save daily and weekly on and monthly off before enabling the master automatic
switch. Disabling an individual period cancels only outstanding automatic
deliveries for that period. Manual sends remain available. Automatic sends
require a finalized accounting day or a complete week/month within the
activation window. Keep `FAIR_SHADOW_ENABLED=true` to collect and close days.

For subsequent credential rotation use menu option 6 as described in the [production maintenance guide](PRODUCTION-SHADOW-INSTALL.md#pasarguard-settings-menu-6). It preserves the mounted Telegram overlay and does not change saved delivery switches or destinations. Verify read-only sync before revoking the old key.
