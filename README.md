# Fair Platform

Fair Platform turns PasarGuard account activity into daily statements for the administrators who own those accounts. The Owner can trace a total back to source events, see why a transaction needs review and check where a report was sent.

**Accounting runs in SHADOW.** A statement can go to a real Telegram chat without posting a live debt. Delivery and financial cutover are separate decisions.

See [تنظیمات پنل و متغیرهای محیطی](docs/ENV-INVENTORY-FA.md) for the production configuration inventory and [Telegram setup](docs/deployment/FP-TELEGRAM-OWNER-SETUP.md) for activation and migration.

## From account activity to a statement

1. **Receive.** An authenticated webhook stores a batch once. Normalization separates usable events from receipt issues and keeps the operator distinct from the billing administrator.
2. **Price.** At local day close, Fair uses historical group membership and applicable direct exceptions. Tariffs can specify an exact package or a rate per GiB. Calculations use integer bytes and Toman.
3. **Review.** The Persian, right-to-left Owner panel shows events, processing errors, late arrivals and accounting ambiguities. A decision links the selected events to one reviewed amount, including an explicit zero when appropriate.
4. **Report.** Daily, weekly and monthly views show volume and money. An administrator active on five days can receive a full weekly statement when the source covers all seven days and the administrator’s records are complete.
5. **Deliver.** The Owner can preview recipients, schedule periods independently, inspect attempts and resend a stored statement. Direct messages and announcements have their own recipient rules.

## Technology and code map

| Area | Implementation |
| --- | --- |
| [Owner panel](apps/web) | Next.js 16, React 19, TypeScript, Persian UI and calendar controls |
| [Owner API](apps/api/src/owner) | Node.js 24, NestJS 12, Fastify, Zod, background processing and Telegram delivery |
| [PasarGuard](packages/pasarguard) | Authenticated ingestion, encrypted temporary payloads and deduplication |
| [Calendar](packages/calendar) | Jalali dates and timezone-aware business boundaries |
| [Accounting](packages/accounting) and [pricing](packages/pricing) | Ledger primitives and quote logic. The active [nightly classifier](apps/api/src/owner/infrastructure/nightly-shadow.ts) uses the atomic catalog |
| Persistence | PostgreSQL 17, TypeORM migrations and transactional SQL |
| Verification | pnpm workspaces, Vitest, Testcontainers, Playwright and GitHub Actions |
| Distribution | Docker images, GHCR, Compose and Caddy |

## Further reading

- [Product scope](docs/PROJECT_BLUEPRINT.md) and [milestones](docs/ROADMAP.md)
- [Accounting rules](docs/DOMAIN_RULES.md) and [pricing examples](docs/fp004-owner-pricing.md)
- [Report eligibility and delivery](docs/REPORTING.md)
- [Architecture](docs/ARCHITECTURE.md) and [PasarGuard contract](docs/integrations/PASARGUARD.md)
- [Security](docs/SECURITY_POLICY.md) and [test strategy](docs/TESTING_POLICY.md)

## License

No license has been selected yet. All rights are reserved unless and until a license is explicitly added.
