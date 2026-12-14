# Fair Platform — Project Blueprint

## Purpose

Fair Platform gives a single Owner an auditable view of PasarGuard activity, pricing and statements. The current service calculates in SHADOW. Telegram dispatch is independently enabled and can reach real recipients. Replacing legacy financial settlement remains a separate decision.

## Current product

| User question | Where to look |
| --- | --- |
| Did the webhook arrive and normalize? | Event History, processing errors and the [wire contract](integrations/PASARGUARD_WEBHOOK_WIRE_CONTRACT.md) |
| Which tariff applies? | Settings, local group history, atomic packages and [direct or group pricing](fp004-owner-pricing.md) |
| What did a manager sell? | Confirmed GiB and integer Toman by day, week or month, with transaction detail |
| Why is a day held? | Accounting ambiguities, late evidence and linked review decisions |
| Can a report go out? | [Period preview and destination history](REPORTING.md), including primary and management delivery |
| What is still planned? | [Canonical roadmap](ROADMAP.md) |

## Scope boundaries

One primary PasarGuard source, official API and webhook only. Keep replay evidence separate. No upstream database access, account provisioning, unlimited-plan pricing, automatic refund on a standalone decrease, live debt posting, CSV delivery or administrator self-service. Never migrate legacy debt by importing a baseline.

## Owner panel navigation

- [Dashboard](../apps/web/components/overview.tsx) shows closed-period sales, volume, manager performance and unresolved counts. [Event History](../apps/web/components/dashboard.tsx) separates event filters from processing errors. Batch counts, distinct events and repeated occurrences measure different things.
- [Settings](../apps/web/components/settings-header.tsx) uses a shared status, picker calendar, time zone and contextual guide. General controls branding and the picker. Packages and Groups control pricing. Webhook provides connection details. Initialization verifies the baseline. Security changes the Owner password.
- [Accounting ambiguities](../apps/web/components/accounting-ambiguities.tsx) groups investigation around the original administrator and business date. Check account identity and related operations before selecting events. Review and delivery are separate actions.
- [Reports](../apps/web/components/webhook-reports.tsx) show totals and transaction detail. Use the [delivery preview](../apps/web/components/telegram-report-delivery.tsx) to distinguish ready, incomplete and already sent statements.
- [Telegram settings](../apps/web/components/telegram-settings.tsx) control sync, schedules, recipient overrides and messages. A successful connection test does not prove that the bot can post to every chat.

## Future directions

### v1.1+
- Pasarguard state reconciliation and integrity tooling.
- Pasarguard-admin login and admin-facing dashboard/report history/preferences.

### v1.2+
- Operational analytics, anomaly detection, deeper monitoring, report UX improvements.

### v2
- Separate Sales/Customer bounded context.

## Roles
### Owner

Manages credentials through controlled host procedures, runs the panel, chooses tariffs, resolves ambiguities and controls schedules and recipients. Only the human Owner authorizes deployment and cutover.

### Billing administrator

Receives statements according to billing ownership. The actor who performed a change can be different. No administrator login is required for delivery.

## Technology and operations

See the [repository overview](../README.md), [runtime architecture](ARCHITECTURE.md), [security policy](SECURITY_POLICY.md) and [release guide](deployment/PRODUCTION-SHADOW-INSTALL.md). Staging exceptions never apply to production recovery.

## Shadow Mode
Fair and Pasarjew run side-by-side for at least 7–14 days and longer if needed. Compare events, accounting totals, traffic, money, admin totals, reports, and exceptions. Historical Pasarjew financial data is not migrated into the Fair ledger.

## Success Criteria
- No silent financial ambiguity.
- Idempotent reprocessing.
- Bounded raw webhook storage.
- SHADOW totals traceable to stored items and linked decisions.
- Explicitly tested financial recovery policy before any future production cutover; **disposable synthetic Staging intentionally has no automatic backup/restore**.
- Critical accounting behavior protected by automated tests.
