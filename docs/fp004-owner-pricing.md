# Owner pricing and review

The nightly path uses the atomic catalog. The older plan/version quote engine in `packages/pricing` can model defaults and mixed pricing for synthetic quotes. Its output does not select a nightly tariff.

## Selecting a tariff

1. Choose the **billing administrator** and the source business day. The actor can be someone else.
2. Recover the Fair group at day end. A membership correction before midnight can change the whole day. A change after midnight must not move yesterday’s activity.
3. Look for an eligible direct assignment, then eligible group assignments. An unrelated direct fixed package does not hide a matching group package. Multiple eligible rules in the chosen tier require review. There is no system default.
4. A fixed price needs exact bytes and proven duration in days. An explicit per-GiB rate needs verified volume. Missing duration alone does not prevent volume pricing.

## Examples

| Evidence | Decision |
| --- | --- |
| 50 GiB at 2,000 Toman/GiB, duration unknown | 100,000 Toman |
| 50 GiB, only a 30-day fixed tariff, duration unknown | Review. Never assume 30 days |
| Verified standalone increase from 50 to 100 GiB at the same rate | Price the 50 GiB delta once |
| Verified renewal to 100 GiB at that rate | 200,000 Toman once. The reset is supporting evidence |
| A positive fractional Toman result | Round up once after multiplying exact bytes by the rate and dividing by 1,073,741,824 |

## Catalog changes and exceptions

Packages carry price and shape. Assignments carry effective dates. The selected final day is inclusive. Internally the next local midnight is exclusive. Copy an assigned package for a new price. Keep the original assignment start and protect closed dates. A direct exception and a local group are different scopes.

The Open queue prices each chosen event separately. For a single sale shown by both an edit and a reset, mark one as financial and the supporting evidence as no effect. If the owner explicitly bills both, both add sold bytes and revenue. For example, 50 and 100 GiB at 2,000 Toman/GiB total 150 GiB and 300,000 Toman. Each rate uses the full event limit and rounds up independently. Check the limit before approving an increase. A fixed package supplies its own volume and amount. Leaving a row open preserves the hold.

The original single-review endpoint still requires one account and day and a common positive volume for a rate decision. Count such a linked decision once even when it covers multiple events.

See [catalog persistence](../apps/api/src/owner/infrastructure/catalog-store.ts), [nightly calculation](../apps/api/src/owner/infrastructure/nightly-shadow.ts), [manual review](../apps/api/src/owner/infrastructure/shadow-reader.ts) and [ADR 0018](adr/0018-fp004-atomic-catalog-and-nightly-safety-boundaries.md).
