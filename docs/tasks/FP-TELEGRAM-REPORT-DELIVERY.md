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
This Draft PR must not be approved for full weekly/monthly activation until an
Owner-reviewed, immutable empty-day closure/coverage policy is implemented and
tested. Do not weaken this check in the Telegram adapter to make totals look
complete.
