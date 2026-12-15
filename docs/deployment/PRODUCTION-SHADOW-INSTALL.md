# Production SHADOW operations

The Owner controls adoption. [CI](../../.github/workflows/ci.yml) publishes four runtime images and a deployment bundle to GHCR following the verified merge and image checks. No host automatically adopts a release. SHADOW statements and actual Telegram messages can coexist. This does not authorize financial settlement.

For new PostgreSQL builds, the pinned base uses signed Alpine updates with minimum versions for krb5-libs and libxslt. PR checks verify package availability in a disposable container. Protected publication still requires image scans. The approved recipe-only transition retains the installed PostgreSQL image and volume during an app update. It does not patch the running database container or authorize combined schema changes.

| Channel | Publication |
| --- | --- |
| `dev` | Eligible development tip |
| `latest` | Eligible main tip |
| `vX.Y.Z` | Version from VERSION on main. A released tag cannot move to another commit |

The bootstrap accepts the channel as a second argument to install or update. Otherwise it prompts with the stored channel or latest. Check the displayed candidate SHA and pinned digests. A channel name alone does not identify a deployment.

## One installer for first installation, safe updates and hostname changes

Run as root on a dedicated amd64 Ubuntu console/SSH terminal **after the Owner
merges the reviewed PR, production CI is green, and its images are published**.
The same downloaded script supports `install`, `update`, `host` and `directory`.
Without an argument it shows a menu on existing installations. Download and
inspect it before executing:

```bash
curl -fsSLo /root/fair-platform-install.sh https://github.com/h-zare-dev/fair-platform/releases/latest/download/bootstrap.sh
```

For explicit actions (after the script has been downloaded):

```bash
bash /root/fair-platform-install.sh install  # Only a completely new host
bash /root/fair-platform-install.sh update   # Existing installation, confirm channel
bash /root/fair-platform-install.sh host     # Change configured DNS name, IPv4 or localhost
```

The installer asks permission to install missing Ubuntu Docker prerequisites.
On a **new host**, it pulls the deployment image from GHCR and extracts the production Compose files and scripts, asks for the access host (DNS, IPv4 or
`localhost` for tunneling), shows the reviewed SHA, asks for the ACME email,
pins immutable GHCR images, provisions secrets, installs the UI, and
prompts for the one-time Owner password with **hidden terminal input**.
It then offers optional **read-only** PasarGuard admin directory configuration:
HTTPS base URL and a hidden API key prompt. The key is stored exclusively at
`/etc/fair-production/secrets/pasarguard_api_key`, UID 1000, mode 0600; it
never enters Compose YAML, `release.env`, shell history or logs.

On an **already installed host** with `/etc/fair-production/installed`, choose
`update`. The script retrieves only the release metadata, production Compose
and deployment scripts into a versioned directory (no app source checkout on
the host). It pins verified new API/Web/Caddy digests, keeps the **existing
immutable PostgreSQL image and database volume**, automatically creates and
checks a local database dump, then asks for explicit approval before rolling
the application containers. It retains the previous Compose bundle and image
pins and attempts application rollback if the new containers fail health checks.
Owner credentials, optional directory config and all database contents persist;
no Owner re-bootstrap or Shadow activation is performed.

The updater refuses PostgreSQL changes and unknown protected schema, connection or grant changes. [Bundle verification](../../scripts/production/bundle-check.py) and [upgrade](../../scripts/production/upgrade.sh) allow specific predecessor transitions for GiB review, Telegram reports, messages, schedule, issue resolution and panel settings. Each needs its own confirmation after the local dump. An application rollback cannot reverse a migration.

The active bundle pointer is `/etc/fair-production/active-bundle`. Versioned files live under `/opt/fair-production-releases`. Legacy installations may still use `/opt/fair-platform`. Keep active and rollback files intact. Do not edit signed-off Compose files or delete an old checkout based on age. The [panel migration](FP-TELEGRAM-OWNER-SETUP.md) imports missing settings once from the previous release. Existing database clocks win. Keep legacy files intact until activation. On migrated hosts use Settings → Telegram to edit schedules, the management group and pacing. The empty root-only `telegram.enabled` marker selects credential mounts independently of the automatic send switch.

After activation, check the deployed revision, active bundle, SHADOW state, general settings, Telegram destination, periods, clocks, copy flag and pacing. Compare closed-day totals and delivery history with the pre-update snapshot. Earlier private manifests matching their revision move to `history/releases/` under the configuration directory. Conflicts and unverified files can remain in place. Inspect any archive warnings. Never prune images or remove configuration files as part of this check.

An initial update of the old `292cc3d3...` release can set `site.env` via a
single hostname/IP prompt. Subsequent updates reuse it without asking again.
The directory config remains in `/etc/fair-production/directory.env`.

Prerequisites: SSH key/console, SSH and TCP/443 firewall allowance, free port
443 on fresh installs, and, for a DNS hostname, a DNS-only A record resolving
to this server with no unexpected AAAA record. Caddy uses 443 (no 80).
Preserve Test-Bot, its private archive and identity imports. If GHCR requires
authentication, perform private `docker login ghcr.io` with a read-only token.
`resolve-release.sh` checks image source/revision and immutable digests;
`install.sh` refuses existing volumes, occupied port 443 or partial installs.
SHADOW defaults off on new installs. Never infer the persisted Telegram switch from an upgrade prompt.

### Hostnames and IP addresses are configuration, not code

The production Owner API is **not bound to `panel.fairisfair.ir`**. The
interactive installer writes one root-owned `0600` endpoint setting:

```ini
# /etc/fair-production/site.env (example only)
OWNER_HOST=panel.example.com
```

The same setting configures both Caddy's TLS site name and the Owner API's
**strict** `https://...` browser origin. It is **not** an open-origin mode:
arbitrary `Origin`/`Host` headers remain untrusted. The immutable four image
digests stay in the separate `release.env` and do not change with the host.
To change an already-supported installation later, run only:

```bash
bash /root/fair-platform-install.sh host
```

The command validates the new hostname/IPv4, asks for confirmation and
recreates only `owner-api` and Caddy. If the restart fails, it restores the
previous host configuration and retries the previous services. No code edit,
image pull, DB migration, volume reset, secret rotation or PR is involved.

**Important for previously installed hosts:** the original pinned
`292cc3d3...` Owner API image still hardcodes `panel.fairisfair.ir`.
Use `update` first, then `host` for future address changes. The update
does not destroy the installed database, change Shadow or require source edits.
Merely fetching newer scripts or changing DNS does not update running images.

For regular browser access, a public DNS hostname pointing at the server is
recommended: Caddy obtains/renews trusted HTTPS certificates automatically.
`https://203.0.113.10` (documentation-only IP) and `https://localhost` are
also valid configured origins, but Caddy normally gives IP/localhost an
**internal-CA certificate**;
remote browsers do not trust that CA unless the operator explicitly installs
its trust root. `localhost` from your laptop means your **laptop**, not the
remote server; use an SSH tunnel for local access. Never submit Owner passwords
over untrusted plaintext HTTP. TCP/443 still needs to be reachable.

Health and service check (read-only):

```sh
ACTIVE=$(cat /etc/fair-production/active-bundle)
docker compose --env-file /etc/fair-production/release.env --env-file /etc/fair-production/site.env -f "$ACTIVE/docker/production/compose.yml" ps
curl --fail --show-error https://panel.example.com/health/ready
```

## Optional second webhook during guided setup

After configuring the PasarGuard directory, answer the SHADOW prompt. Enter
accepts the default (off). Answering yes enables shadow calculations using the
same directory URL and private API key. An update asks for confirmation to
preserve an active pilot, including during application rollback.

In Settings → Webhook, copy the URL and secret into a second PasarGuard
webhook entry alongside the legacy destination. Start the opening account
import under Settings → Initialization on a fresh setup. Verify the completed import and the arrival of new
events in Event History before comparing statements. Existing accounts incur
no opening debt. Follow the [pilot checks](WEBHOOK-PILOT.md).

## Backups, release updates and blockers

`backup.sh` writes a `0600` custom-format PostgreSQL dump under
`/var/backups/fair-production/` and validates the dump catalog. **A local dump
is not disaster recovery.** Before any real ongoing data intake, the Owner must
configure encrypted **off-host** copies on a recurring schedule, test an
isolated restore, monitor failures and protect credentials; this PR cannot
choose their storage destination or certify a restore drill. Retention and restore are Owner-controlled as described below. Do not run `down -v`, wipe
volumes, reuse Staging secrets or import the old database automatically.

Use the public installer with `update` for schema-stable application releases.
It obtains new immutable API/Web/Caddy digests while preserving the existing
PostgreSQL digest; it must not substitute a database image or silently migrate
the schema. Owner reviews the release SHA and approves the update in an
interactive session. The local pre-update dump is not a substitute for a
verified off-host copy/restore. DB-changing releases require separate Owner
approval and an explicit forward-only migration plan. Never borrow Staging's
no-backup/privileged-password SSH and auto-deploy exceptions.

## Post-update verification

Verify the active SHA, service health, unchanged PostgreSQL container and volume, and expected migration history. Compare the same closed dates, totals, reviews and delivery history. Check effective clocks, period switches, sync and preview before any manual send. Do not reinitialize an existing baseline. Historical imports require separate provenance and identity continuity checks. Never assume a fresh installation includes an archive.

A successful update does not establish financial cutover readiness. Require parallel comparison, reconciliation, independent restore evidence and explicit Owner authorization before changing that boundary.

## Maintenance commands

Refresh the local installer from the reviewed active bundle after the update:
`install -m 0700 "$(cat /etc/fair-production/active-bundle)/scripts/production/bootstrap.sh" /root/fair-platform-install.sh`.
Use `backup` for a manual local dump, `restore` for a same-release recovery
rehearsal and explicitly approved maintenance cutover, `cleanup` for a preview, and `cleanup --apply` to apply retention.
Menu option 4 previews the exact locked cleanup plan and requires typing
`DELETE` before applying it. An empty plan exits without prompting. The
standalone `cleanup` command remains a read-only preview. Explicit
`cleanup --apply` retains its existing behavior.
A successful update attempts retention; failure is a warning, not rollback.
Local retention also removes unused untagged deployment images with an exact
Fair Platform source/revision and explicit deployment-role label (or a legacy
deployment repository digest). It excludes the active revision, tagged
images, runtime pins and every running or stopped container reference. No
global prune or forced removal is used. Unidentifiable old images stay for
Owner review. The installer disables Python bytecode writes for all modes;
existing cache files are harmless and can be removed separately.
Retain the active and two most recently archived installed releases and any
referenced bundle/image. Retain seven ordinary dumps; migration, rescue and
pre-metadata dumps are never pruned automatically. Their migration origin
cannot be established from a filename or archive checksum. An Owner may
manually retire them only after making and verifying a new backup and
accepting the loss of historical recovery points; do not fabricate metadata.
History, secrets, volumes, networks, legacy checkout, PostgreSQL and GHCR
are not pruned. Cleanup explicitly reports whether the legacy directory is
absent, unsafe, referenced by a container (including stopped containers and
Compose metadata), or unreferenced and awaiting Owner review. Do not
recreate PostgreSQL just to change its Compose labels or reclaim a tiny
directory. An unreferenced status does not establish that external scripts,
timers or operators no longer depend on the directory; manually audit them
before retiring it. Never delete registry
images without an inventory of every installation and rollback dependency.

New backups retain object ACL and ownership information, record the release,
kind and SHA-256, and read every archive block before publication. This does
not replace an off-host restore drill. Restore rehearses a locally generated,
metadata-bearing, exact-active-release dump in a separate database on the
existing PostgreSQL instance. The rehearsal DB is restricted to the
administrator. A second exact confirmation stops application services,
requires a rescue dump and atomically renames the databases without dropping
the original. Applications remain stopped for Owner verification and
upstream/Telegram reconciliation before resuming. Never treat a successful
restore as proof that later deliveries or financial events were reconciled.
Older dumps need a separate recovery procedure. No automatic database
rollback is performed during an application update.

### PasarGuard settings (menu 6)

On an existing configured installation, `directory` opens maintenance rather
than initial setup. It displays the upstream URL and mounted SHADOW/Telegram
state without showing secrets. The default Enter exits in read-only mode,
without resolving Compose, reading key contents, rewriting ENV or restarting
services. Type `ROTATE` when SHADOW/Telegram is active (or `EDIT` when both
are inactive) to enter maintenance explicitly. The URL is locked while
SHADOW or Telegram is active: a different upstream requires a separate identity/continuity
review. When both are inactive the existing URL can be edited. The Owner
may rotate the directory API key and, when Telegram is mounted, its separate
PasarGuard admin key. Enter/no changes requires no restart. Changes require
explicit `APPLY` approval and recreate only Owner API on the same immutable image
and overlays; choose a quiet maintenance window, since webhooks and delivery
may be briefly interrupted. No financial or delivery switch is changed.
Confirm key permissions and upstream identity before rotating. Health does
not prove the new upstream key works; verify read-only directory/sync
afterward before retiring the old key. On failure original files are restored
and the old API restarted. An interrupted or failed rollback leaves a
root-only `.directory-change` journal with original settings; stop maintenance
and reconcile privately before removing it. Never print its contents.
Initial opt-in on an installation without directory settings requires typing
`SETUP` before entering guided setup. Legacy Telegram ENV needs separate reconciliation.

### Registry cleanup (Owner inventory first)

Run in a trusted checkout with authorized `gh` and authenticated Docker
Buildx registry reads. Inventory must contain nonempty arrays of protected
sha256 digests for owner-api, web, caddy, deploy and postgres, covering all
hosts, staging, active/rollback pins, installers and any retained historical
release dependencies. Do not copy secret-bearing ENV files into the inventory.

```bash
python3 scripts/release/registry-cleanup.py protected-digests.json > candidates.json
# Review candidates.json and save only the expressly approved subset as approved.json.
python3 scripts/release/registry-cleanup.py protected-digests.json --apply-plan approved.json
```

Preview is read-only. Keep all five keys in approved.json, using empty arrays
for excluded packages. Release tags, channels, untagged manifests, referenced
manifest children/subjects and every PostgreSQL version are excluded.
Unreadable or unknown manifest structures block the plan. Apply requires an
interactive Owner, registry package deletion permission, a complete inventory,
and an exclusive maintenance window with publishing and deployments paused.
Type `DELETE GHCR VERSIONS` only after review. The script rechecks the exact
version ID, digest, tags and manifest dependencies before each deletion.
There is no atomic registry-wide transaction; stop and reconcile any partial
failure. No CI or server update automatically deletes GHCR versions.
Do not apply if any external installation, OCI reference or rollback
dependency is uncertain. No live registry deletion is needed to test this code.
