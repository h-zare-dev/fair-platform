# Domain and Accounting Rules

These are the business rules and their current SHADOW implementation boundaries on `development` at `adac331`. A target marked as pending remains a requirement for future financial cutover. Documenting a runtime limitation does not approve it as live policy. See [roadmap](ROADMAP.md) and [original nightly design](tasks/FP-ACCOUNTING-NIGHTLY-SETTLEMENT-DRAFT.md).

## Terminology
- **CHARGE**: increases the amount owed by a Pasarguard admin.
- **CREDIT/REFUND**: decreases the amount owed.
- **Billing Admin**: financial owner of the user/event.
- **Actor Admin**: admin/person who performed the operation.

## Money
- Canonical unit: **Toman**.
- Store integer Toman amounts as `BIGINT`-compatible values.
- Never use floating point for money.
- No Rial or multi-currency in v1.0.
- Use exact integer/rational arithmetic. **FP-004 Owner-approved decision (2026-11-18): round the final positive fractional Toman outcome upward (CEIL) once**, never round billable byte quantities or use floating-point money.

## Traffic
- Canonical normalized unit: bytes (`BIGINT`).
- Preserve Pasarguard raw values without rounding in integration data.
- UI/report presentation must use **GiB (گیگابایت) only**, never TB; persist exact source bytes without premature rounding.
- FP-002's currently approved billing/display basis is **1 GiB = 1,073,741,824 bytes**. Quantities may be fractional GiB; preserve integer bytes without whole-GiB rounding. This supersedes an earlier decimal-GB proposal.

## Nightly pricing and business dates

- Use the event’s source time in `FAIR_TIME_ZONE` (default `Asia/Tehran`). Compute the Jalali day between successive local midnights as UTC instants in a half-open interval. Do not assume 24 hours.
- Group membership is local to Fair. At most one group applies at a time. Use membership immediately before the closing midnight for the whole day, preserving historical transfers. The actor does not select the tariff.
- Select assignments created and effective before closing midnight that last through that boundary. A selected end date includes that date. Prefer eligible direct billing-admin assignments over eligible group assignments. Missing rules require review. Multiple matches in the winning tier produce `PRICING_CONFIG_CONFLICT`.
- Fixed pricing requires exact bytes and duration. Positive on-hold seconds must represent whole days, at most 36,500 for a fixed match. Missing absolute expiry alone does not mean missing duration. A narrow active-create exception recognizes 536,870,912 bytes with no on-hold duration, enqueue within zero to one second of creation and expiry 172,799–172,801 seconds from creation as two days. Never generalize this to arbitrary expiry dates.
- Per-GiB pricing uses `ceil(bytes × rate / 1073741824)` even when duration is unknown. A review flag or ambiguous operation still needs evidence. No nightly mixed fallback or system default applies. See [worked examples](fp004-owner-pricing.md).
- Receipt and normalization do not post charges. The nightly close waits until at least ten minutes after the next local midnight. A late event for an already closed day is recorded separately. An opening baseline creates no debt. The first primary SHADOW day or a recorded financial cutover locks baseline restart/reseed.

## Missing Pricing
Never assume zero and never guess. Create `PRICING_MISSING` and route it to Accounting Exceptions.

## Unlimited
Unsupported in v1.0. Unexpected unlimited state creates `UNEXPECTED_UNLIMITED`; no automatic 100 GiB fallback exists.

## Create
### Active
Create a full-package **billable operation**; calculate its SHADOW amount **at nightly settlement**, not immediately at webhook receipt. Conflicting same-day create/delete evidence requires review. Never silently waive a genuine additional sale.

### On Hold
Create a full-package **billable operation**; calculate its SHADOW amount **at nightly settlement**. On-hold versus active does not by itself change what is billable.

## Update-Only Increase
Charge only the positive data-limit increase.

Example: `50 GiB → 100 GiB` means a billable increase of 50 GiB.

For fixed pricing the increase itself must match an exact package. Missing required duration produces `MISSING_DURATION`. Missing pricing with known duration produces `PRICING_MISSING`.

## Update-Only Decrease
No refund in v1.0.

Example: `100 GiB → 50 GiB` without reset has financial effect `0`.

## Manual Usage Reset
A usage reset with no package change charges the full current package again.

## Reset + Update
Correlate into **one renewal transaction** whose billable traffic is the final package.

Examples:
- `100 GiB + RESET + UPDATE→50 GiB` → one renewal, billable 50 GiB.
- `50 GiB + RESET + UPDATE→100 GiB` → one renewal, billable 100 GiB.

Do not represent these as separate charge/refund transactions.

## Automatic Reset Strategy
Configuring `data_limit_reset_strategy` does not itself create a charge. When the automatic reset actually occurs, charge the full resulting/current package.

A real monthly/automatic reset may have missing/null human Actor identity. Actor absence alone must not discard a valid event or force individual manual approval; the Billing Admin remains the debtor. Actual operation, final package, correlation, pricing and financial idempotency still must be verified.

## Next Plan

Configuration alone creates no charge. The target is to price a proven activation once at its resulting package. **Automatic activation pricing is not implemented.** A non-null unverified object can produce `INVALID_EVENT` and `NEEDS_REVIEW`. The nightly classifier holds `data_reset_by_next` as `NEXT_PLAN_NEEDS_VERIFICATION`. Do not infer price or activation from an action name. An accounting decision does not close an intake issue.

## Delete
No refund merely because an account was deleted; preserve the audit event. **Before nightly finality**, a Create/Delete/Recreate sequence may be treated as a correction **only when verified stable identity and source semantics prove it**, otherwise raise `AMBIGUOUS_CORRECTION` for review. Deletion alone cannot silently cancel a genuine charge. Once finalized, never mutate historical ledger/report amounts.

## Auto Delete
Pasarguard may delete expired/limited users automatically. Classify/audit the event but financial effect remains `0`.

## Admin Transfer
Historical accounting transactions remain with the **Pasarguard Billing Admin** that owned the user/event at verified source time. Actual user transfer between Billing Admins changes ownership for future operations, with no retroactive refund/recharge. **This is distinct from changing a Billing Admin's Fair-local pricing group**, for which the Owner approved the whole-day end-of-day group selection above.

## Actor vs Billing Admin
Store both concepts separately when available. The actor may be Owner/operator while the financial debtor is the user's Billing Admin.

## Correlation and previous state

Group by source, billing administrator, business date and stable external user ID. Within that scope order by source timestamp and event ID. The [nightly path](../apps/api/src/owner/infrastructure/nightly-shadow.ts) and historical replay have different limits.

| Nightly evidence | Current SHADOW result |
| --- | --- |
| One ready usage reset | Price the current full volume |
| One ready update, reliable previous limit from prior evidence or eligible opening baseline | Price only a positive delta. Record no charge for unchanged or decreased limits |
| Missing prior state or unsafe update | Hold for review, typically `AMBIGUOUS_CORRELATION`. Never use zero as the previous limit |
| Exactly one update and one reset, adjacent in the selected event sequence, both ready, at most 300 seconds apart in either order | Use the update’s final volume once and mark the reset `RENEWAL_EVIDENCE` on successful classification |
| More changes, same action twice, intervening evidence or gap over 300 seconds | Do not automatically pair. Review affected changes |
| Same-day create with another create or delete for that identity | Check for `AMBIGUOUS_CORRECTION` |

For a pair, prefer the update duration. Use reset duration as fallback only for equal limits. Conflicting known durations require review unless both resolve to the same per-GiB assignment. The reset evidence and `UNCHANGED_OR_DECREASED` are nonblocking. Multiple independently proven increases remain billable in principle, but the current nightly classifier holds multiple changes rather than charging them blindly.

The configurable 1–600 second window (default 600) and optional deletion credit belong to historical replay in the Owner runtime. They do not change nightly pairing or refund deletions on the primary path. The ten-minute receipt grace is separate. Cross-day pairs and unsupported operations must not be silently treated as verified renewals.

## Decisions and historical integrity

- SHADOW stores the original close and item evidence. Blocking items and late arrivals can be resolved by linked review records. The original linked decision for one account and day can cover multiple events and counts once. In the Open queue, each explicit row decision is independent. A batch can span accounts and days. No pairing or paid choice is implied. Each paid event (including an explicitly selected ambiguous reset) contributes its own amount and sold bytes. An explicit no-effect row resolves with zero for both. Omitted events remain pending. Fixed package, eligible volume rate and explicit no-effect decisions are distinct.
- Current pending and amounts come from `fair_shadow_day_reports`. A zero-Toman review may coexist with original `PENDING_REVIEW` or `NEEDS_REVIEW` evidence. Neither a financial review nor a successful delivery certifies raw webhook completeness.
- Financial transactions and finalized snapshots must remain immutable. A future live posting flow requires atomic linkage, pricing provenance and an audited adjustment path. Reviewing SHADOW evidence does not authorize rewriting the ledger, repricing history, or activating settlement.

## Reporting source

Use daily SHADOW projections and linked decisions. Sum recorded days for each participating administrator without rerating. One unresolved accounting day holds the affected administrator’s aggregates. Source-wide missing dates, unfinished batches and unresolved intake issues have a wider effect. A historical hold alone cannot block a resolved period. An already held daily statement requires manual release.

[Statement eligibility and delivery](REPORTING.md) defines the precise weekly/monthly gates, automatic activation boundary, routing and resend behavior. Telegram statements contain Toman, GiB and volume counts without CSV. Stored message bodies are reused for resend.
