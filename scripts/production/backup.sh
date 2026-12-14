#!/usr/bin/env bash
# Output-only backup with full archive read and immutable release metadata.
set -euo pipefail
umask 077
[[ $(id -u) == 0 ]] || { echo PRODUCTION_ROOT_ONLY >&2; exit 1; }
repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
repo=${FAIR_BACKUP_BUNDLE:-$repo}
settings=/etc/fair-production
kind=${FAIR_BACKUP_KIND:-ordinary}
[[ "$kind" =~ ^(ordinary|migration|rescue)$ ]] || exit 1
[[ -f "$settings/installed" ]] || { echo PRODUCTION_NOT_INSTALLED >&2; exit 1; }
python3 "$repo/scripts/production/preflight.py" "$settings/release.env" >/dev/null
destination=/var/backups/fair-production
install -d -m 0700 -o root -g root "$destination"
exec 8>"$destination/.backup.lock"
flock -n 8 || { echo PRODUCTION_BACKUP_BUSY >&2; exit 1; }
output="$destination/fair-$(date -u +%Y%m%dT%H%M%SZ).dump"
[[ ! -e "$output" && ! -e "$output.meta" ]] || { echo PRODUCTION_BACKUP_ALREADY_EXISTS >&2; exit 1; }
temp=$(mktemp "$destination/.incomplete.XXXXXXXX")
meta=$(mktemp "$destination/.metadata.XXXXXXXX")
trap 'rm -f -- "$temp" "$meta"' EXIT
compose=(docker compose --env-file "$settings/release.env")
[[ ! -f "$settings/site.env" ]] || compose+=(--env-file "$settings/site.env")
compose+=(-f "$repo/docker/production/compose.yml")
# Keep object ACLs and owners; the existing backup role remains read-only.
"${compose[@]}" run --rm --no-deps -T backup pg_dump --host=postgres --username=fair_backup --dbname=fair_platform --format=custom >"$temp"
[[ -s "$temp" ]] || { echo PRODUCTION_BACKUP_EMPTY >&2; exit 1; }
"${compose[@]}" run --rm --no-deps -T backup pg_restore --list <"$temp" >/dev/null
"${compose[@]}" run --rm --no-deps -T backup pg_restore --file=/dev/null <"$temp"
sha=$(sed -n 's/^RELEASE_SHA=//p' "$settings/release.env")
hash=$(sha256sum "$temp" | cut -d' ' -f1)
printf '%s\n%s\n%s\n' "$sha" "$kind" "$hash" >"$meta"
chmod 0600 "$temp" "$meta"
ln -- "$meta" "$output.meta"
ln -- "$temp" "$output"
sync -f "$destination"
printf 'PRODUCTION_LOCAL_BACKUP_CREATED %s\n' "$output"
# An operator must separately verify encrypted off-host backup and restore.
