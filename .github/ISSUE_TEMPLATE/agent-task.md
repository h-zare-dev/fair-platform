---
name: Implementation task
about: Track Owner-approved scope, implementation, review and QA
title: "[Agent Task] "
---

## Planning and authority

Owner-approved implementation-grade spec: `docs/tasks/<TASK-ID>-<slug>.md`

Pinned spec commit SHA: `<sha>`

Owner approval evidence: `<owner-authenticated approval reference>`

Base: `development`

> An Issue alone does not authorize execution. ChatGPT and Owner set the scope; verify the spec SHA and Owner approval manually. The autonomous queue is retired.

## Scope and acceptance criteria

- [ ] Describe deliverables and invariants with explicit measurable acceptance tests.
- [ ] Identify migrations/rollback and synthetic Lab E2E scenarios.
- [ ] Declare areas explicitly out of scope.
- [ ] Identify undecided accounting/financial rules; block if unresolved.

## Verification evidence

- [ ] Implementation: committed SHA / unit and integration results
- [ ] Independent Review: same SHA / findings and verdict
- [ ] Independent QA: same SHA / regression and adversarial results
- [ ] Merge candidate: latest development SHA / CI
- [ ] When authorized, isolated acceptance evidence for the tested SHA without private data
- [ ] Rework loops: defect→fix→all rechecks recorded
- [ ] Owner final review: only Owner may mark PR Ready and merge
- [ ] Post-merge: actual development SHA and checks pass

## Restrictions

No production SSH, real customer data, live billing, unknown financial interpretation, raw secrets in GitHub, direct protected-branch pushes or agent merge.
