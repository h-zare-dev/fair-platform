# Architecture

## Style
Fair Platform starts as a **modular monolith with separate runtime processes**. Microservices are introduced only when a stable boundary and operational need justify extraction.

## Runtime processes

The [production Compose stack](../docker/production/compose.yml) runs Caddy, Web, Owner API and PostgreSQL. Caddy routes the Owner API, the credential-protected PasarGuard webhook and health probes to Fastify, and the UI to Next.js. The webhook path has a separate 256 KB proxy limit. Routing alone cannot enable ingestion.

[Owner bootstrap](../apps/api/src/owner/main.ts) wires the inbox processor, raw cleanup, nightly close, opening baseline, replay, Telegram scheduler and dispatcher. This stack does not run the separate `apps/worker` entry point or require Redis. Process-local pacing assumes one Owner API instance. Adding replicas requires shared coordination.

## Module Direction
`Controller → Application → Domain ← Infrastructure`

Domain packages remain pure TypeScript and must not depend on NestJS, TypeORM, PostgreSQL, Redis, Telegram, or HTTP.

See [roadmap](ROADMAP.md) for phase boundaries and [release policy](SECURITY_POLICY.md) for operational authority.

## Source of Truth
PostgreSQL is authoritative for all critical state: normalized events, accounting transactions, pricing, report state, delivery obligations, settings, and exceptions.

Redis is disposable and may be used only for cache, rate limiting, short-lived coordination, and similar ephemeral concerns. Redis loss must not lose accounting, reports, pricing, or pending delivery obligations.

## Persistence
- PostgreSQL 17.
- TypeORM in infrastructure only.
- `synchronize: false`.
- Migrations mandatory.
- No Active Record, lazy loading, or uncontrolled cascades.
- Explicit transactions.
- Repository/QueryBuilder first; raw SQL only for justified PostgreSQL-specific features/migrations.

## Durable Inbox
Webhook receiver authenticates and minimally validates the HTTP envelope, persists the batch in PostgreSQL, commits, and returns success quickly. Business processing occurs asynchronously.

## Durable Outbox
Any obligation to send a report/notification is persisted in PostgreSQL before delivery. Worker failure or Redis loss cannot remove the obligation.

## Storage and processing boundaries

| Boundary | Authoritative evidence | Failure handling |
| --- | --- | --- |
| Intake | `pasarguard_webhook_batches`, encrypted raw body, source and payload hash | Deduplicate batches, retry normalization and retain per-child issues |
| Normalization | `pasarguard_events` and `pasarguard_ingestion_issues` | Preserve siblings. A normalized batch can contain a rejected child |
| Nightly SHADOW | `fair_shadow_days`, `fair_shadow_items`, `fair_shadow_late_events` | Use a transaction and advisory lock. Preserve original evidence on late receipt |
| Decisions | `fair_shadow_reviews`, `fair_shadow_review_events` and the `fair_shadow_day_reports` view | Link decisions once. The view reflects current reviews |
| Panel preferences | `fair_panel_settings` | Owner-only system name and shared filter calendar. Reject stale revisions. Financial runtime parameters are read-only here |
| Telegram configuration | `fair_telegram_settings` and `fair_telegram_recipients` | Database-backed schedule, delivery options and per-manager destinations. Credentials remain file mounts |
| Delivery | `fair_telegram_reports`, `fair_telegram_deliveries` and attempt history | Persist the message before dispatch. Retry transport separately from accounting |

The durable inbox provides at-least-once processing with separate event and business identities. This is not full event sourcing. The FP-002 ledger, synthetic quotes, primary SHADOW projections and private replay journal have different purposes. The disposable FP-003A test database is not a persistent source. The Owner API uses official PasarGuard interfaces only.

## Owner configuration

The authenticated Web layout reads `GET /api/v1/owner/settings/general` per request.
The matching POST accepts the display name, picker calendar and revision only.
`POST /api/v1/owner/telegram/settings` controls activation, copies, periods and clocks.
`POST /api/v1/owner/telegram/delivery-settings` updates the group and intervals with a previous-group check.
Writes require the Owner session and CSRF checks. Calendar display preferences cannot change accounting boundaries.
The nightly job reads the saved close time independently of automatic Telegram delivery.
See [configuration ownership](ENV-INVENTORY-FA.md) and [migration safeguards](deployment/FP-TELEGRAM-OWNER-SETUP.md).

## Timing and recovery

- The [nightly closer](../apps/api/src/owner/infrastructure/nightly-shadow.ts) runs on minute ticks during a 110-minute window beginning at the configured close, capped at local midnight. Each run processes at most 25 candidates. An existing day routes new evidence to late review. A timezone conflict with recorded days stops processing.
- The [Telegram scheduler](../apps/api/src/owner/infrastructure/telegram-reporting.ts) ticks independently each minute. Dispatch polls every second subject to pacing. A healthy API is insufficient evidence of completed closure, sync or delivery. See [report gates](REPORTING.md).
- Cleanup runs hourly for expired normalized or permanently failed batches. It clears encrypted payload material while retaining receipt and normalized history. See [retention](integrations/PASARGUARD.md#raw-payload-retention).
- Historical replay can model deletion credit and a different correlation window. The [domain rules](DOMAIN_RULES.md) specify the actual primary behavior. Automated upstream reconciliation remains deferred.

## Distribution and observation

[CI](../.github/workflows/ci.yml) verifies changes and publishes eligible protected pushes. [Channel publication](../scripts/release/publish-channel.sh) moves the deployment bundle after the runtime images. Production adoption remains an [Owner operation](deployment/PRODUCTION-SHADOW-INSTALL.md). Staging ADRs describe a separate environment.

Check `/health/live` and `/health/ready` separately from intake errors, closed dates, pending reviews and Telegram history. Keep identifiers and raw payloads out of public diagnostics.

### Independent SHADOW review

Under the authenticated owner operations/accounting routes, GET `ambiguities?grouped=1` pages matching groups and accepts an optional username substring in `search`. The ungrouped default continues to page events. POST `review-batch` accepts 1–100 unique events with independent UUIDs, package or rate references (both null for zero), expected decimal bytes and Toman. The server verifies each result against stored evidence and pricing in one transaction using the existing review lock. A conflict returns 409 and rolls back new writes. Identical retries reuse the recorded choices. Both new POST routes require owner authentication and CSRF validation. No schema, nightly classifier or dispatch changes.
