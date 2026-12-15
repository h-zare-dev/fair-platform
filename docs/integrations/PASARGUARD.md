# Pasarguard Integration Contract

## Scope
v1.0 integrates with one Pasarguard instance through official Webhooks and API. Fair never depends on or modifies Pasarguard database schema.

The Owner runtime accepts the authorized second webhook at `POST /api/v1/owner/webhook/pasarguard`. A separate source secret protects this endpoint. Successful receipt returns HTTP 202. A missing receiver returns 503. Acknowledgement establishes intake only. The standalone FP-001 guard remains separate.

The official read-only API supplies the administrator directory, opening scan and Telegram sync when configured. Never use upstream SQL. Keep replay isolated from `primary`. See [runtime wiring](../../apps/api/src/owner/main.ts) and [routes](../../apps/api/src/owner/app.ts).

## Source Identity
Fair assigns its own `source_instance_id`. External identity is `(source_instance_id, pasarguard_user_id)` and similarly for admins. v1.0 exposes only one source, but schema remains future-ready.

`PASARGUARD_BASE_URL` is deployment configuration.

## Webhooks
FP-001 field-level wire mapping and synthetic fixtures: [`PASARGUARD_WEBHOOK_WIRE_CONTRACT.md`](PASARGUARD_WEBHOOK_WIRE_CONTRACT.md). It distinguishes legacy stored-payload evidence from compatibility decisions and unverified current upstream HTTP behavior. Read it before implementing the FP-001 parser/normalizer.

Webhooks are the primary realtime input in v1.0. Receiver requirements:
1. Authenticate request.
2. Accept supported Pasarguard batch/singleton envelope variants where required.
3. Persist the HTTP batch once in PostgreSQL.
4. Commit before acknowledging success.
5. Split/process events asynchronously.

## Batch Behavior
Production forensics observed batches up to 50 events. Legacy Pasarjew stored the full batch repeatedly for each logical event; Fair must never repeat this pattern.

Store one raw batch. Child validation, duplicate occurrences and unknown actions mean the count of distinct event rows can differ from the child count. Inspect issues even when processing status is `NORMALIZED`.

## Observed Event Actions
Production history contained:
- `user_created`
- `user_updated`
- `user_deleted`
- `user_limited`
- `user_expired`
- `user_enabled`
- `user_disabled`
- `data_usage_reset`
- `subscription_revoked`

Pasarguard source also defines `data_reset_by_next`. Current upstream behavior has shown a quirk where Next Plan reset can surface as `data_usage_reset`; financial semantics must therefore never depend on action string alone.

## Required Billing-Relevant Projection
Normalize only required fields, such as:
- source/external user ID
- username for display/reference
- billing admin ID
- actor admin ID when present
- action
- source timestamp / `enqueued_at`
- status
- data limit
- used/lifetime traffic when relevant
- created/edit/expire timestamps when relevant
- reset strategy
- explicit on-hold duration in seconds when available
- unverified Next Plan presence as a review condition, with normalized plan fields left null

Do not persist proxy credentials or subscription secrets in normalized business tables.

## Timestamps
Persist application timestamps in UTC `TIMESTAMPTZ`. Correlation uses source event time, not HTTP receive time. Production observations showed delivery latency can be materially larger than the reset/update semantic gap.

## Batch Deduplication
Store a deterministic batch payload hash for detecting repeat deliveries/storage duplication. Raw batch deduplication is not a substitute for event/financial idempotency.

## Financial Idempotency
Processing is designed for at-least-once delivery. Reprocessing the same logical financial event must not create duplicate accounting effects. Exact key implementation is chosen from stable source fields and canonical fingerprints and is covered by contract tests.

## Ordering and Correlation
Webhook arrival order is unreliable. Use source chronology and stable user identity. The primary nightly classifier pairs eligible adjacent changes within 300 seconds. Historical replay accepts 1–600 seconds with a 600-second default. Neither represents receipt latency. See [classification](../DOMAIN_RULES.md#correlation-and-previous-state).

## Actor vs Billing Admin
`by`/actor may differ from `user.admin`. Use Billing Admin for financial ownership and Actor Admin for audit. Actor may be missing, null, or an object with an explicit null ID and valid username; preserve null identity and independent username attribution. Missing Actor alone does not require human approval for otherwise valid actual resets. Automatic accounting still requires separately verified reset occurrence, final package, correlation, pricing and financial idempotency; ingestion does not post money.

## Automatic Reset
Actual reset events are billable according to Domain Rules; merely configuring reset strategy is not.

## Next Plan
Configuration alone is nonbillable. Unverified non-null plans create a review event and an intake issue. Automatic activation pricing remains unsupported. A reset action alone cannot prove application of a specific next plan. See [period blocking](../REPORTING.md).

## Delete / Auto Delete
Deletion has no refund in v1.0. System auto-delete is audit-only for finance.

## Raw Payload Retention
The [runtime configuration](../../packages/pasarguard/src/infrastructure/config.ts) defaults `RAW_WEBHOOK_RETENTION_DAYS` to 14. The Owner inbox does not select 30 merely because SHADOW is enabled. The historical ADR describes a different target. Expiry is calculated at receipt. Hourly cleanup clears expired encrypted material for `NORMALIZED` and `FAILED_PERMANENT` batches and retains metadata, normalized events and issues. Do not rely on raw availability for later decisions.

## Sensitive Fields
Never log or normalize sensitive fields such as subscription URLs, VLESS/VMess identifiers when secret-bearing, Trojan/Shadowsocks passwords, Hysteria auth, WireGuard private keys, API tokens, webhook secrets, or equivalent credentials.

## Unknown Events
An unknown action produces an `UNKNOWN_ACTION` issue without a normalized event. An invalid child can produce `MISSING_REQUIRED_FIELD` or `INVALID_EVENT`. Preserve the other children. Do not silently drop authenticated data because Pasarguard added a field/action.

## Reconciliation
Automated Pasarguard API reconciliation is **not part of v1.0**. It is planned for v1.1+ as an additional correctness safety net. v1.0 reliability relies on durable webhook ingestion, idempotent processing, observability, exceptions, and shadow-mode validation.

## Multi-Webhook Shadow Mode Quirk
Pasarguard can have multiple webhook endpoints and current behavior may consider a batch delivered if any endpoint succeeds. During shadow mode, compare Fair and Pasarjew event/accounting outputs and treat delivery discrepancies as rollout findings. NATS is not required for Fair v1.0.

## Historical Production Findings
Legacy Pasarjew analysis showed:
- large permanent raw payload storage dominated DB size;
- raw JSON GIN indexing added substantial storage;
- full batch payloads were duplicated across logical event rows;
- most reset/update plan changes occurred very close in source time;
- actor and billing admin can differ;
- silent previous-state ambiguity existed in legacy processing.

These findings motivate, but do not override, the explicit rules in `DOMAIN_RULES.md`.

### Open review status

The owner panel posts up to ten open primary event IDs to `operations/accounting/review-status`. The API resolves account IDs locally and reuses the configured read-only directory for a batched GET `/api/users` with repeated `ids`. The process caches projected status, traffic, expiry and timestamps for 60 seconds (maximum 500 accounts). Manual refresh bypasses the cache. Missing users or upstream failure leave status unavailable. The snapshot is informational only and never feeds pricing, closing or Telegram.
