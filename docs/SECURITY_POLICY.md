# Security Policy

## Secrets
No production secret belongs in Git, issues, PRs, logs, screenshots, fixtures, or documentation examples.

## Sensitive Pasarguard Data
Raw webhook payloads may contain subscription URLs and proxy credentials. They are short-lived debugging data encrypted in the ingestion pipeline with authenticated AES-256-GCM **and** protected at rest by deployment/secret-access controls, never indexed wholesale, never copied into normalized business tables, and purged by retention. Encryption does not permit private webhook fixtures to enter public synthetic Staging.

## Logging Redaction
Never log Pasarguard API tokens, Telegram bot tokens, webhook secrets, session secrets, subscription URLs, proxy credentials, passwords, or private keys.

## Authentication
Owner authentication uses strong password hashing (Argon2id direction), server-side sessions, Secure/HttpOnly/SameSite cookies, CSRF protection where relevant, rate limiting, session rotation, and audit logging. Do not store JWTs in localStorage.

Caddy exposes the Owner application over HTTPS. Protect Owner data with server-side sessions and CSRF checks on mutations. The optional [webhook receiver](integrations/PASARGUARD.md) authenticates PasarGuard separately. Do not treat the Owner URL prefix as session authentication for upstream delivery. Keep the standalone FP-001 production guard intact. Directory reads, opening imports and Telegram sync use dedicated official API access. Never connect to the PasarGuard database.

## Bootstrap
Create **exactly one** Owner through an interactive, one-time, **non-public CLI** after migrations; enforce singleton in PostgreSQL atomically. No Registration/Create Account or public password-reset endpoints. Password is Argon2id-hashed; never accept a password in CLI argv, `.env`, GitHub Secrets or logs. Only trusted administrator CLI operations can reset a forgotten password without knowing the current password and revoke sessions. An authenticated Owner may change their own password through the CSRF-protected settings form after verifying the current password; this action is rate-limited, audited, and revokes every session. Password reset revokes all sessions. Store only hashed opaque session tokens in PostgreSQL, with HttpOnly/Secure/SameSite cookies, rotation, inactivity/absolute expiry and server-side logout. Permanent Owner passwords do not live in `.env`.

## Application Secrets
Runtime integration secrets may be stored encrypted with an external master key/environment secret. UI masks secrets and changes are audited.

## Environment
Keep `.env` minimal and deployment-oriented. Do not place runtime/tool versions in `.env`.

## Telegram
Fair uses its own bot. Store the token and read-only API key in restricted files. Synced destinations can be overridden locally. Review disabled recipients, management fallback and optional copies independently. Automation off still permits real Owner-initiated transmissions. See [routing](REPORTING.md).

## Dependency / CI Security
Current CI includes production dependency audit and Trivy source and image checks. Inspect the [workflow](../.github/workflows/ci.yml), [exception files](../.github/security) and workspace audit policy at the candidate SHA. The [November disposition](security/STAGING_IMAGE_AND_ADVISORY_DECISION_2026-11-19.md) is historical. The listed December 2 picomatch deadline has passed. The Owner renewed the [Caddy exception](security/CADDY_CVE_2026_116587_EXCEPTION.md) on December 15, 2026 with expiry March 15, 2027. A dated entry or a green run does not establish that an advisory is fixed. Never extend a waiver implicitly.

## Public Staging SSH, Network and CI/CD
**Original ADR 0015 goal:** SSH TCP/22 key-only, password/keyboard-interactive disabled. **Current explicit exception for existing synthetic Staging (ADR 0016):** a masked **root-password SSH bootstrap secret** in the protected `staging-bootstrap` GitHub Environment, pinned ED25519 host identity, plus a freshly provisioned, forced-command **ephemeral deployment key**. This is **not key-only host authentication** and retains high root privilege; it must never be represented as hardened production SSH. The Owner accepted deferral of further host SSH hardening for this disposable VPS. TCP/443 is the only web ingress; TCP/80 remains closed. Host UFW default deny inbound allows 22 and 443. **UFW does not reliably filter Docker-published ports**: FP-003B publishes **only Caddy TCP/443**; database, API, Web and Docker socket remain un-published. Check external IPv4 and IPv6 listeners.

Current Actions publish gated GHCR images. No SSH rollout job is present. The Staging procedures record prior host operations. ADR 0017 removes automated Staging backup and restore for that disposable environment alone. On production, protect the pre-update local dump and independently verify off-host recovery. Application rollback cannot restore a database. See [production controls](deployment/PRODUCTION-SHADOW-INSTALL.md).

## Agent execution: program cancelled
**Owner cancelled the autonomous development agent/orchestrator program on 2026-11-19.** No new unattended queue, agent session or Lab bootstrap is authorized or required for current PR acceptance. Historical code and documents remain; this policy does not claim to remotely stop laptop-local processes. If the program is expressly restarted later, `danger-full-access` and separate Git worktrees do **not** isolate files, credentials or network; use an isolated least-privileged OS account/VM **before** reactivation. The **current** process is human/interactive review plus CI, with Owner-only Ready/Merge.

## Production Access
AI agents have no autonomous production SSH or deploy authority. The human Owner controls credentials, Ready, merges, infrastructure, production upgrades and financial cutover.

### Maintenance boundaries

Local image retention must verify ownership, exact runtime pins and container references; never globally prune a shared host. PasarGuard credential rotation preserves SHADOW and Telegram settings and refuses upstream changes while either is active. Registry deletion requires a complete external-installation inventory, exact approved plan and paused publication; see the [production guide](deployment/PRODUCTION-SHADOW-INSTALL.md). No automated production or registry deletion authority is granted to agents.
