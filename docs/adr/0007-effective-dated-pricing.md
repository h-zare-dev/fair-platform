# ADR 0007: Effective-Dated Pricing

> Historical pricing model. [ADR 0018](0018-fp004-atomic-catalog-and-nightly-safety-boundaries.md) and [nightly pricing](../fp004-owner-pricing.md) describe the subsequent assignment model and day-end selection.

## Context
Pricing changes must not rewrite historical financial results.

## Decision
Pricing plans/rules are versioned/effective-dated and transactions record the pricing rule/version applied at event time.

## Consequences
Historical invoices/reports remain auditable after price changes.
