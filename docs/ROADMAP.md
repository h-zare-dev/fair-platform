# Fair Platform — Canonical Feature Roadmap

**Reviewed 2026-12-11 against development at adac331 (PR 180).** This index tracks shipped capabilities and remaining work. It does not certify a running host, approve a financial cutover or grant implementation authority. The [November snapshot](CURRENT_STATE_AND_POLICY_2026-11-19.md) preserves historical evidence and Staging exceptions.

## Milestones in sequence

| Milestone | Available in this revision | Boundary or remaining work |
| --- | --- | --- |
| FP-001 / 001B | Durable PasarGuard intake, normalized events, nullable actor and child-level issues | Verify the upstream contract for each deployment. Unverified Next Plan objects still need review |
| FP-002 | SHADOW ledger and idempotent exception foundations | No automatic live financial posting |
| FP-003A | Disposable offline replay and historical verification | Distinct from persistent archive import and primary statements |
| FP-003B | Persian Owner panel, sessions, operational dashboard and settings | Original synthetic Staging constraints are historical. See [policy](SECURITY_POLICY.md) |
| FP-003C | Protected CI, image verification, GHCR channels and release bundles | Publication does not install a server |
| FP-004 | Atomic packages, volume rates, groups, assignments, direct exceptions and read-only directory | [Nightly pricing](fp004-owner-pricing.md) differs from legacy synthetic quotes |
| FP-005 | Authenticated secondary webhook, nightly SHADOW creates, reviews and late evidence | Require verified local input and review unresolved cases |
| FP-006 | Opening import with cutover lock, prior-state lookup and update deltas | No guessed previous limit or automatic historical adjustment |
| FP-007 | Standalone reset and bounded update/reset pairing | Partial. Multiple changes and unverified Next Plan remain review cases |
| Reporting and delivery | Daily, weekly and monthly reporting, manual decisions, scheduled Telegram statements, custom messages and preview | [Coverage rules](REPORTING.md) apply. No automatic replay of missed historical periods or Telegram CSV |

## Recent changes and remaining checks

- [PR 146](https://github.com/h-zare-dev/fair-platform/pull/146) introduced release channels and Git-free production bundles. [PR 148](https://github.com/h-zare-dev/fair-platform/pull/148) preserves the installed close time.
- [PR 169](https://github.com/h-zare-dev/fair-platform/pull/169) added independent period controls and saved schedules. [PR 171](https://github.com/h-zare-dev/fair-platform/pull/171) covered the opening lock and Owner interface changes.
- [PR 180](https://github.com/h-zare-dev/fair-platform/pull/180) separates source coverage from administrator activity. Recheck manual and scheduled delivery independently. A financial review does not resolve an intake issue.
- Still open for separate decisions are verified Next Plan mapping, upstream reconciliation, fully idle source dates, cross-day correlation, live adjustments and financial cutover. Retain the parallel comparison in [ADR 0013](adr/0013-shadow-mode-cutover.md). No task here authorizes changing accounting behavior.
- Historical task specs, reviews and ADRs retain their original scope. Later amendments and the current [domain](DOMAIN_RULES.md), [architecture](ARCHITECTURE.md) and [delivery](REPORTING.md) references distinguish implemented behavior from design goals.

## Mandatory work / PR gates

1. **Read this roadmap first**, then `AGENTS.md` and authoritative contracts. Do not start coding until the Owner has approved a detailed task spec for the **current milestone**. A design discussion alone does not authorize a feature.
2. Feature work occurs only on a dedicated feature branch based on current `development` with a Draft PR. Never modify `development`/`main` directly. PR creation on the Owner's instructions **does not** authorize merge.
3. Require independent code/security review, relevant QA, applicable CI on the exact head, the [definition of done](DEFINITION_OF_DONE.md) and any separately authorized private verification. The autonomous queue remains retired.
4. Only the human Owner marks Ready and merges. Promotion to main is a separate Owner-controlled PR. Never infer the deployed revision from either branch.
5. The [workflow](../.github/workflows/ci.yml) runs quality, security and container checks on PRs. Protected pushes additionally require verified Owner merge for image-release and publication. Check post-merge results before promotion. Development publishes dev and main publishes latest and a versioned release. Neither deploys the host.

## Maintenance rule

Update milestone status only in an Owner-reviewed documentation PR referencing verified GitHub outcomes. Record financial decisions in `DOMAIN_RULES.md` and any relevant ADR rather than in informal prompts alone. Historical approved specifications are not rewritten as if they were current-state trackers. Agents may recommend roadmap changes but may **never** reorder milestones or authorize their own work.

## Operational references

Use the [pilot procedure](deployment/WEBHOOK-PILOT.md) for controlled comparison, the [production guide](deployment/PRODUCTION-SHADOW-INSTALL.md) for approved updates and the [Telegram guide](deployment/FP-TELEGRAM-OWNER-SETUP.md) for opt-in delivery. Offline success cannot establish host health, upstream completeness or safe recovery.

## Production maintenance follow-up (2026-12-14)

The Owner-operated [production installer](deployment/PRODUCTION-SHADOW-INSTALL.md#maintenance-commands) includes local retention, explicit cleanup confirmation, credential maintenance and verified dump metadata. Registry cleanup is separate and requires an Owner-approved inventory and exact plan; never run it during publication. Restore rehearsal and financial reconciliation remain independent verification tasks. These maintenance changes do not authorize a live cutover or a host deployment.
