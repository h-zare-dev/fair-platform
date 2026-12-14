#!/usr/bin/env bash
# Owner-operated restore; trial first, explicit maintenance cutover only.
set -euo pipefail
umask 077
die() { echo "RESTORE_REFUSED: $*" >&2; exit 1; }
[[ $(id -u) == 0 && -t 0 && -t 1 ]] || die 'Private root terminal required.'
settings=/etc/fair-production
root=/var/backups/fair-production
repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
[[ -f "$settings/installed" && "$(cat "$settings/active-bundle")" == "$repo" ]] || die 'Active bundle required.'
exec 8>"$settings/setup.lock"
flock -n 8 || die 'Production operation running.'
python3 "$repo/scripts/production/preflight.py" "$settings/release.env" >/dev/null
sha=$(sed -n 's/^RELEASE_SHA=//p' "$settings/release.env")
[[ "$(cat "$repo/REVISION")" == "$sha" ]] || die 'Revision mismatch.'
printf 'Local dumps (only verified same-release metadata-bearing dumps are eligible):\n'
find "$root" -maxdepth 1 -type f -name 'fair-*.dump' -printf '%f %s bytes\n' | sort -r
read -r -p 'Exact backup filename: ' filename
[[ "$filename" =~ ^fair-[0-9]{8}T[0-9]{6}Z\.dump$ ]] || die 'Invalid filename.'
file="$root/$filename"
exec 9>"$root/.backup.lock"
flock -n 9 || die 'Backup operation running.'
for path in "$file" "$file.meta"; do
  [[ -f "$path" && ! -L "$path" && "$(stat -c '%u:%a' "$path")" == 0:600 ]] || die 'Unsafe or missing backup metadata.'
done
mapfile -t meta < "$file.meta"
[[ ${#meta[@]} == 3 && "${meta[0]}" == "$sha" && "${meta[2]}" =~ ^[0-9a-f]{64}$ ]] || die 'Backup must match the installed release.'
[[ "$(sha256sum "$file" | cut -d' ' -f1)" == "${meta[2]}" ]] || die 'Checksum mismatch.'
pg=fair-production-postgres-1
pgid=$(docker inspect --format '{{.Id}}' "$pg")
[[ "$(docker inspect --format '{{.State.Health.Status}}' "$pgid")" == healthy ]] || die 'PostgreSQL not healthy.'
[[ "$(docker inspect --format '{{.Image}}' "$pgid")" == "$(docker image inspect --format '{{.Id}}' "$(sed -n 's/^POSTGRES_IMAGE=//p' "$settings/release.env")")" ]] || die 'PostgreSQL pin mismatch.'
stage="fair_restore_$(date -u +%Y%m%d%H%M%S)"
read -r -p "Type REHEARSE to create a separate recovery database ($stage): " answer
[[ "$answer" == REHEARSE ]] || die 'Cancelled.'
sql() { docker exec -i "$pgid" psql -X -q -v ON_ERROR_STOP=1 -U fair_migrator -d postgres "$@"; }
sql -c "CREATE DATABASE $stage OWNER fair_migrator TEMPLATE template0"
sql -c "REVOKE ALL ON DATABASE $stage FROM PUBLIC, fair_owner_runtime, fair_backup"
docker exec -i "$pgid" pg_restore --exit-on-error --single-transaction -U fair_migrator -d "$stage" < "$file" || die 'Trial restore failed; inspect restricted recovery database.'
echo "RESTORE_REHEARSAL_COMPLETE: $stage"
echo 'Production database unchanged. A cutover loses changes after the selected dump.'
echo 'Before cutover: stop upstream webhook delivery, verify independent recovery, reconcile all later financial and Telegram events.'
read -r -p "Type RESTORE $filename to switch databases (or Enter to leave production unchanged): " confirm
[[ "$confirm" == "RESTORE $filename" ]] || exit 0
# No automatic resume: restored Telegram/outbox and webhook state may be stale.
for name in caddy web owner-api; do
  docker stop "fair-production-$name-1" >/dev/null
done
# Hold setup lock, release backup lock for the mandatory rescue dump.
flock -u 9
FAIR_BACKUP_KIND=rescue bash "$repo/scripts/production/backup.sh" || die 'Rescue backup failed; live DB unchanged, app remains stopped.'
flock -n 9 || die 'Backup lock busy; live DB unchanged, app remains stopped.'
rescue="fair_rescue_$(date -u +%Y%m%d%H%M%S)"
# The database-level ACL is deliberately restored to the known production roles.
# Object ACLs/owners were restored from the archive itself.
sql -c "BEGIN; REVOKE ALL ON DATABASE $stage FROM PUBLIC; GRANT CONNECT ON DATABASE $stage TO fair_owner_runtime, fair_backup; ALTER DATABASE fair_platform RENAME TO $rescue; ALTER DATABASE $stage RENAME TO fair_platform; COMMIT;" || die 'Database switch failed; app remains stopped. Reconcile manually.'
echo "RESTORE_SWITCH_COMPLETE: original database retained as $rescue"
echo 'Application remains stopped. Verify permissions, totals, event and Telegram reconciliation before manually starting it.'

