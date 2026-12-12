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

For one verified operation select its related events together. The review requires one account and one SHADOW day. A GiB decision requires one positive common source volume and the matching rate assignment. The review uses the selected source limit, so verify it represents the intended sale before confirming an increase. A package decision stores the selected package amount and bytes. Use an explicit no-effect decision only when the evidence supports it. A linked decision is counted once across its events.

See [catalog persistence](../apps/api/src/owner/infrastructure/catalog-store.ts), [nightly calculation](../apps/api/src/owner/infrastructure/nightly-shadow.ts), [manual review](../apps/api/src/owner/infrastructure/shadow-reader.ts) and [ADR 0018](adr/0018-fp004-atomic-catalog-and-nightly-safety-boundaries.md).
