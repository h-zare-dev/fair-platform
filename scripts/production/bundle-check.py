"""Read-only compatibility check for a production bundle transition."""
import hashlib
import json
import re
import sys
from pathlib import Path


def protected(path):
    return (path.startswith('apps/api/src/owner/migrations/')
            or 'migration' in Path(path).name and path.endswith('.ts')
            or path in {'apps/api/src/owner/infrastructure/database.ts',
                        'apps/api/src/owner/cli.ts',
                        'apps/api/src/owner/release-check.ts',
                        'packages/pasarguard/src/infrastructure/database.ts',
                        'docker/staging/api-entrypoint.sh',
                        'docker/production/runtime-grants.sql', 'docker/Dockerfile.postgres'})


def metadata(entries):
    return {row['path']: row['sha'] for row in entries if row['type'] == 'blob' and
            (protected(row['path']) or row['path'].startswith(('docker/production/', 'scripts/production/')))}


def verify(candidate, previous, old_sha, migration_mode=False):
    if not re.fullmatch('[0-9a-f]{40}', old_sha):
        raise ValueError('Invalid installed revision')
    if (previous / 'REVISION').is_file():
        if (previous / 'REVISION').read_text().strip() != old_sha:
            raise ValueError('Installed revision mismatch')
        old = json.loads((previous / 'bundle.json').read_text())
    else:
        old = json.loads((candidate / 'legacy.json').read_text())[old_sha]
    new = json.loads((candidate / 'bundle.json').read_text())
    changes = {p: (old.get(p), new.get(p)) for p in old.keys() | new.keys()
               if protected(p) and old.get(p) != new.get(p)}
    prefix = 'apps/api/src/owner/infrastructure/'
    gib_upgrade = changes == {
        prefix+'database.ts': ('042634b4f3461c0e2a7abdfbe49a3d140a0d5f83', 'dae80777603b5bbf2021353481272d9592348942'),
        prefix+'gib-review-migration.ts': (None, '5f677835c73f3094cf6c73e4b77efb897b59a3f1'),
    }
    # Exact, immutable source blobs. No existing SHADOW/accounting migration may
    # change, and an installation missing earlier migrations must upgrade in
    # separately reviewed steps instead of running the generic migrate command.
    # Pin migration execution and release-verification code too. Otherwise a
    # future app-only release could sneak automatic schema writes into startup
    # without changing a file whose name contains "migration".
    guarded_runtime = {
        'apps/api/src/owner/cli.ts': ('76fc6d3a4ccd1913198e5e622490b4d0ff1e69af', '8e5dd6a180f93dabeb882d296ca184ce186541df'),
        'apps/api/src/owner/release-check.ts': ('b4dae9b11a11b485cf4647fa2b1f52d80e1ad4a2', 'f9fd1b102882a772744505293c5d5c40ea23654c'),
        'packages/pasarguard/src/infrastructure/database.ts': ('16628d0b7a7621089a215867c0712f64719721e1', '16628d0b7a7621089a215867c0712f64719721e1'),
        'docker/staging/api-entrypoint.sh': ('185a6e6eb70a28b89805ccfddf91cbbc990a6812', '185a6e6eb70a28b89805ccfddf91cbbc990a6812'),
    }
    runtime_safe = all(old.get(path) in (None, before) and new.get(path) == after
                       for path, (before, after) in guarded_runtime.items())
    guarded_changes = {path: (old.get(path), after)
                       for path, (_, after) in guarded_runtime.items()
                       if old.get(path) != after}
    telegram_upgrade = runtime_safe and changes == {
        prefix+'database.ts': ('dae80777603b5bbf2021353481272d9592348942', 'a0dbd9eb3c5cf63a21dd5aa79fd932be3d3adf16'),
        prefix+'telegram-migration.ts': (None, '4c192dda320936e160c2695553379a09b9899c2b'),
        **guarded_changes,
    }
    # Reviewed Dockerfile changes refresh Alpine packages or rebuild gosu for new
    # images only. Production pin-update.py retains the installed PG digest;
    # upgrade.sh checks the existing container and volume before/after startup.
    # No other PostgreSQL recipe change or simultaneous schema change is allowed.
    postgres_os_refresh = changes in (
        {'docker/Dockerfile.postgres': ('0262e7af28043bc61fefc1c59f626992703be58f',
                                        'a1d5f253ace90d2e071f11ad3f795e72c0da1726')},
        {'docker/Dockerfile.postgres': ('1a5ad0e83f4114e79de1588851ab8eb6e7802cae',
                                        'a1d5f253ace90d2e071f11ad3f795e72c0da1726')},
        {'docker/Dockerfile.postgres': ('2cec4fae2194e8410738e96479c7328ac348568f',
                                        'a1d5f253ace90d2e071f11ad3f795e72c0da1726')},
        {'docker/Dockerfile.postgres': ('0262e7af28043bc61fefc1c59f626992703be58f',
                                        '1a5ad0e83f4114e79de1588851ab8eb6e7802cae')},
        {'docker/Dockerfile.postgres': ('1a5ad0e83f4114e79de1588851ab8eb6e7802cae',
                                        '2cec4fae2194e8410738e96479c7328ac348568f')},
        {'docker/Dockerfile.postgres': ('0262e7af28043bc61fefc1c59f626992703be58f',
                                        '2cec4fae2194e8410738e96479c7328ac348568f')},
    )
    # Exact reviewed follow-up: extend only the Telegram outbox constraints.
    # Require the preceding Telegram schema and pinned runtime to be installed.
    message_upgrade = (
        old.get(prefix+'telegram-migration.ts') == '4c192dda320936e160c2695553379a09b9899c2b'
        and new.get(prefix+'telegram-migration.ts') == '4c192dda320936e160c2695553379a09b9899c2b'
        and changes == {
            prefix+'database.ts': ('a0dbd9eb3c5cf63a21dd5aa79fd932be3d3adf16', '7833f76d1fe6e15375fa30a635c1504980316749'),
            prefix+'telegram-message-migration.ts': (None, 'b160defa2a1d0da2d611c42e63df37da56fed3fd'),
            'apps/api/src/owner/cli.ts': ('8e5dd6a180f93dabeb882d296ca184ce186541df', 'e3cd2bc904d69d83f303b1a4369cba048daac82c'),
            'apps/api/src/owner/release-check.ts': ('f9fd1b102882a772744505293c5d5c40ea23654c', '611e62078356894b4c2e46e658d7b3181be45019'),
        }
        and all(old.get(path) == after and new.get(path) == after
                for path, (_, after) in guarded_runtime.items()
                if path not in ('apps/api/src/owner/cli.ts', 'apps/api/src/owner/release-check.ts'))
    )
    schedule_upgrade = changes == {
        prefix+'database.ts': ('7833f76d1fe6e15375fa30a635c1504980316749', 'ca3239c6fe2c7f7ffdbb4706db49251ef8b4b784'),
        prefix+'telegram-schedule-migration.ts': (None, 'cf30174d9da687d069b88527c812c26b0393c3ba'),
        'apps/api/src/owner/cli.ts': ('e3cd2bc904d69d83f303b1a4369cba048daac82c', '2eae54dea001c6083069219ce014f171786222a4'),
        'apps/api/src/owner/release-check.ts': ('611e62078356894b4c2e46e658d7b3181be45019', 'be0ab81ac69f5528f226ad5db1f5b261afcbd108'),
    } and all(old.get(path) == after and new.get(path) == after
              for path, (_, after) in guarded_runtime.items()
              if path not in ('apps/api/src/owner/cli.ts', 'apps/api/src/owner/release-check.ts'))
    issue_upgrade = changes == {
        'apps/api/src/owner/cli.ts': ('2eae54dea001c6083069219ce014f171786222a4', '2739f2b515632a97e96b18d3a5dcd846cc7ff2c8'),
        'apps/api/src/owner/release-check.ts': ('be0ab81ac69f5528f226ad5db1f5b261afcbd108', 'c9e8a7822490f15fe52d7da8239a5132f9f39f61'),
        'apps/api/src/owner/infrastructure/database.ts': ('ca3239c6fe2c7f7ffdbb4706db49251ef8b4b784', 'd8083e0add475cf6ce18f8c09f0700261973f874'),
        'apps/api/src/owner/infrastructure/issue-resolution-migration.ts': (None, 'c4383ef7ef39d1611673795e7eef55b1c9f2a4b6'),
        'docker/production/runtime-grants.sql': ('321c08769a4da9538312dfb0ad5b545a84b37c5f', 'f67f1200fd23f4f822e84bc4945d1b941fa3d1e3'),
    } and all(old.get(path) == after and new.get(path) == after
              for path, (_, after) in guarded_runtime.items()
              if path not in ('apps/api/src/owner/cli.ts', 'apps/api/src/owner/release-check.ts')) and (
        old.get(prefix+'telegram-schedule-migration.ts') == 'cf30174d9da687d069b88527c812c26b0393c3ba')
    panel_upgrade = old_sha == 'f51046d686cdb881731ab886f23ce09bcf41c4ea' and changes == {
        'apps/api/src/owner/cli.ts': ('2739f2b515632a97e96b18d3a5dcd846cc7ff2c8', '32aecd756f6aa464be610cf62828c5cdc43d6bd6'),
        'apps/api/src/owner/release-check.ts': ('c9e8a7822490f15fe52d7da8239a5132f9f39f61', '5db32f7d4f0deec363148304b2924f1f6db08e0d'),
        'apps/api/src/owner/infrastructure/database.ts': ('d8083e0add475cf6ce18f8c09f0700261973f874', '4996f532fd973a4c409181b8d329155435d71ea2'),
        'apps/api/src/owner/infrastructure/panel-settings-migration.ts': (None, 'ae610dd8cd500afdd1f998e3fcf5b2d56dd7813a'),
        'docker/production/runtime-grants.sql': ('f67f1200fd23f4f822e84bc4945d1b941fa3d1e3', '6c30a8d0c5905f12fa6339ecbfa01bdc7341c76d'),
    } and all(old.get(path) == after and new.get(path) == after
              for path, (_, after) in guarded_runtime.items()
              if path not in ('apps/api/src/owner/cli.ts', 'apps/api/src/owner/release-check.ts')) and (
        old.get(prefix+'issue-resolution-migration.ts') == 'c4383ef7ef39d1611673795e7eef55b1c9f2a4b6')
    if not old or (changes and not (gib_upgrade or telegram_upgrade or postgres_os_refresh
                                    or message_upgrade or schedule_upgrade or issue_upgrade or panel_upgrade)):
        raise ValueError('SCHEMA_OR_POSTGRES_CHANGED')
    close_time = None
    for path, expected in old.items():
        if path.startswith(('docker/production/', 'scripts/production/')):
            data = (previous / path).read_bytes()
            if path == 'docker/production/compose.shadow.yml':
                pattern = rb"^      FAIR_SHADOW_CLOSE_TIME: '((?:[01][0-9]|2[0-3]):[0-5][0-9])'$"
                times = re.findall(pattern, data, re.M)
                if len(times) == 1:
                    close_time = times[0].decode()
                    if close_time != '02:10':
                        data = re.sub(pattern, b"      FAIR_SHADOW_CLOSE_TIME: '02:10'", data, flags=re.M)
            if hashlib.sha1(b'blob ' + str(len(data)).encode() + b'\0' + data).hexdigest() != expected:
                raise ValueError('Modified installed file: ' + path)

    if migration_mode:
        return ('panel-settings' if panel_upgrade else 'gib-review' if gib_upgrade else 'telegram-reports' if telegram_upgrade
                else 'telegram-messages' if message_upgrade
                else 'telegram-schedule' if schedule_upgrade else 'issue-resolution' if issue_upgrade else 'none')
    return close_time or ''


if __name__ == '__main__':
    print(verify(Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3], sys.argv[4:] == ['--migration']))
