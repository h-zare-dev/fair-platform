# FP-TELEGRAM — Owner-requested delivery implementation (2026-12-01)

**Scope:** One Draft PR against `development`. No merge, deployment, LIVE billing,
PasarGuard writes or automatic activation. The Owner expressly requested all six
parts together after three nights of SHADOW observation.

1. Reuse **Fair's existing Jalali calendar and SHADOW accounting day views**;
   never copy legacy Pasarjew's date arithmetic. No CSV or user credentials.
   Render integer Toman, exact-byte-based GiB, and count of each sold package
   volume (e.g. 50 GiB × 5, 100 GiB × 2).
2. Read PasarGuard administrator Telegram IDs from its **authorized read-only
   official `GET /api/admins` API**, paginating all records with a dedicated
   `X-Api-Key` whose only required permission is `admins:read`. Sync at
   23:50 Asia/Tehran each day (not every six hours). Preserve
   a manual Owner override over the synced ID, and expose manual refresh and
   recipient preview. Never query the PasarGuard database.
3. Route like Pasarjew: override → synced ID → management-chat fallback;
   optionally copy each admin report to the management chat, deduplicating equal
   destination IDs. Send separate aggregate management summaries only when the
   constituent accounting periods are complete. Preserve financial totals
   independently of Telegram transport success.
4. Daily reports follow immutable finalized SHADOW day amounts; weekly
   Saturday–Friday and Persian monthly reports sum **complete, unambiguous
   daily closures** for each Billing Admin. An unresolved admin/day cannot be
   delivered, and does not block another admin/day. Never reprice or alter a
   report after materialization. A late review releases only that admin/day.
5. Delivery obligations and attempts live in PostgreSQL. Independent admin and
   management destinations; retries with backoff and Telegram `retry_after`,
   per-chat/group pacing, crash recovery, send receipt message IDs, audit and
   manual resend from the reports screen. Telegram acknowledgements are **not
   proof of reading**, and ambiguous network timeouts cannot guarantee absolute
   exactly-once Telegram delivery.
6. An authenticated, CSRF-protected Owner settings page exposes default-OFF
   automatic sending, connection test, recipient overview, manual sync and a
   deliberate, rate-limited all-admin test campaign. Every test message body
   is exactly `تست`. Reports offer per-admin resend of the selected period and
   bulk queueing of eligible unsent statements. No operation may bypass
   `PENDING_REVIEW` or deliver an incomplete week/month.

**Configuration:** All scheduling, group IDs and pacing are supplied by ENV;
compose may reference `${VARIABLE}` but must not contain deployment-specific
values. Token and PasarGuard authorization are mounted secret files configured
by ENV. Default send time is 02:40 local, after the current 02:10 nightly close.
The separate Owner-supervised opt-in deployment overlays and secret procedure
are described in [the Telegram setup runbook](../deployment/FP-TELEGRAM-OWNER-SETUP.md).
The Owner explicitly enables dispatch in the panel only after testing.

**Acceptance:** 150–200 recipients with paced delivery; missing/changed IDs,
manual override, blocked bot, 429/5xx/network timeout, independent group copy,
crash/restart, repeated UI request, unsent historical report, zero/held days,
month boundaries (Esfand, Shahrivar), timezone, CSRF/authorization, test-body
exclusivity, and immutable report hashes. Never alter financial computation.

**Known prerequisite:** Sparse `fair_shadow_days` includes active source/admin
days. Weekly/monthly sending must fail closed until the existing accounting
source can demonstrate that *every* constituent day is complete, including
legitimate zero-activity days. The delivery layer cannot fabricate zero-charge
SHADOW closures; this is a visible status, not a silent partial statement.

## Owner-approved manual-first correction (2026-12-01)

The legacy reporting bot is still sending operational reports. The Owner
explicitly requires **no automatic Fair Platform Telegram campaign** until
they individually enable it after proving delivery to one selected manager.

- The existing persisted `fair_telegram_settings.enabled` means **automatic
  scheduler ON/OFF only**; its default stays false. No database or financial
  schema migration is necessary. A logged-in Owner can deliberately queue a
  single closed report or its resend while automatic sending stays OFF.
- The single-manager report button targets only that manager's configured
  destination, without an implicit copy or fallback to the management group.
  A separately selected management delivery is still available through the
  report history and the original explicit scope mechanism.
- An Owner-only **single-manager test** sends precisely `تست` to a verified
  private Telegram ID, never a fallback management group. The all-manager
  `تست` campaign remains available only through an unmistakable confirmation.
- The bulk-report button reads a **read-only, period-specific preview** of
  recipient count, ready/held count and current destination identifiers.
  The Owner confirms the actual count. The API rejects a stale preview token
  if any previewed recipient, destination or closure state changes.
- Pending/retrying/claimed **automatic** delivery obligations become auditable
  `FAILED/AUTO_DISABLED` on each scheduler toggle, not silently sent on
  re-activation. Manual requests and historical report snapshots are preserved;
  the Owner can explicitly retry. Disabling the scheduler does not erase
  already accepted Telegram messages or claim to retract an in-flight call.
- Automatic sending starts at the configured `FAIR_TELEGRAM_SEND_TIME` only
  for finalized periods after the new enable-day watermark. Keep
  `FAIR_TELEGRAM_SYNC_TIME=23:50`. For production with verified SHADOW close
  at **00:10 Asia/Tehran**, the Owner's proposed start is **00:20**; retain
  **02:40** when the SHADOW close remains at the repo's **02:10** default.
  Read both values from ENV. Never move the send time earlier than financial
  finality or bypass a pending SHADOW day.

This correction is an additive **application-only** PR; there are no new
migrations, Docker service changes, production secrets or accounting rules.
This Draft PR must not be approved for full weekly/monthly activation until an
Owner-reviewed, immutable empty-day closure/coverage policy is implemented and
tested. Do not weaken this check in the Telegram adapter to make totals look
complete.


## Persian presentation and runtime branding (2026-12-03)

Set the optional `FAIR_SYSTEM_NAME=اینترنت عادلانه` in
`/etc/fair-production/telegram.env` (root:root, mode 0600). Existing files
without that key remain valid. API and Web read the same Compose-injected
runtime variable; recreation of both app containers is required after editing
it. The default display name is اینترنت عادلانه. Repository names, service
identifiers, admin usernames, credentials and database identities are not
renamed. The report renderer uses Persian digits, explicit day/month/year
direction, package emoji instead of bullets, and integer/decimal number words.
GiB words describe the displayed value truncated to two decimal places, not a
separate calculation of accounting totals. Existing materialized reports and
delivery attempts remain immutable; a resend reuses their original body.

Open or incomplete weeks/months remain blocked. Owner Telegram routes expose
only allowlisted rejection codes, including PERIOD_NOT_CLOSED,
PERIOD_MISSING_DAILY_CLOSURES and PERIOD_PENDING_REVIEW; unexpected internal
errors remain generic. No missing daily closure is fabricated.


## Owner-directed announcement composer

The mass test UI is replaced by **ارسال پیام به همه مدیران**. The Owner
enters plain text (1–3900 UTF-16 code units, including line breaks and emoji),
previews the number of unique active destinations, and explicitly confirms.
Preview never queues a message. The confirmation token binds the exact text
and sorted destinations; changed text or destinations require a fresh preview.
Manual override takes precedence over synced IDs, including group chat IDs;
disabled admins and those with no explicit destination are skipped. There is
no implicit management fallback or extra management copy. The manual
announcement is independent of the automatic statement scheduler.

The separately reviewed TelegramMessages migration extends the existing
outbox CHECK constraints to accept MESSAGE rows, without deleting or
modifying existing rows or financial schema. The original TEST constraint
remains intact. Messages are stored and dispatched using the existing
persistent delivery queue, intervals and retry policy, but without Telegram
HTML parsing. The latest broadcast counts are tied to its exact recorded
delivery IDs. A 15-minute shared campaign cooldown and the existing 500-admin
ceiling remain; another announcement cannot be queued while one is pending.
The legacy test-all audit read uses the advisory transaction lock without
FOR UPDATE because the runtime audit role has SELECT/INSERT only.

Production app updates require separate approval of this exact outbox-only
migration after the prior TelegramReports migration is installed. No
PostgreSQL container replacement or SHADOW accounting changes are required.
Staging can explicitly review the new migration using the telegram-messages
approval mode. Existing message and report history is retained; reverting
the schema after announcements exist is intentionally rejected rather than
deleting them.

## Owner correction for sparse periods (2026-12-11)

For weeks and months sum the existing closed days per participating manager.
A manager can be inactive on any subset of days. Require a primary closure
somewhere on every calendar day, check known batch failures, unresolved
ingestion issues and unaccounted events, and retain per-manager review checks.
This is evidence from the local inbox only. An upstream omission that leaves
no local trace cannot be detected. Do not invent zero rows or amend the ledger.
A day held earlier still requires manual daily release. A resolved hold no
longer vetoes a weekly or monthly statement.

The first enabled scheduler tick records PERIOD_CUTOVER in the existing audit
log. A window already due at installation stays manual. Future scheduled
periods include activity before mid-period activation, provided the period
ended on or after activation. Preview status follows the primary destination.
Group copies have independent history. Bulk confirmation skips previously
sent, in-flight and failed primary deliveries. Retry failures individually.

Before production upgrade verify an independent restorable snapshot and save
day counts, totals, review and delivery history. After upgrade compare the same
closed dates, verify the schedule and preview the missed week before manual
confirmation. No schema, volume, runtime grant or migration changes.
