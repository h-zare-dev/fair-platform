"""Fail-closed schema transition checks; never connects to a real database."""

import importlib.util
import hashlib
import json
import re
from pathlib import Path
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('bundle_check', ROOT / 'scripts/production/bundle-check.py')
bundle_check = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bundle_check)
env_spec = importlib.util.spec_from_file_location('telegram_env_check', ROOT / 'scripts/production/telegram-env-check.py')
telegram_env_check = importlib.util.module_from_spec(env_spec)
env_spec.loader.exec_module(telegram_env_check)

PREFIX = 'apps/api/src/owner/infrastructure/'
PREVIOUS_DB = 'dae80777603b5bbf2021353481272d9592348942'
TELEGRAM_DB = 'a0dbd9eb3c5cf63a21dd5aa79fd932be3d3adf16'
TELEGRAM_SCHEMA = '4c192dda320936e160c2695553379a09b9899c2b'
RUNTIME_GUARDS = {
    'apps/api/src/owner/cli.ts': '8e5dd6a180f93dabeb882d296ca184ce186541df',
    'apps/api/src/owner/release-check.ts': 'f9fd1b102882a772744505293c5d5c40ea23654c',
    'packages/pasarguard/src/infrastructure/database.ts': '16628d0b7a7621089a215867c0712f64719721e1',
    'docker/staging/api-entrypoint.sh': '185a6e6eb70a28b89805ccfddf91cbbc990a6812',
}

MESSAGE_TRANSITION = {
    PREFIX + 'database.ts': '7833f76d1fe6e15375fa30a635c1504980316749',
    PREFIX + 'telegram-message-migration.ts': 'b160defa2a1d0da2d611c42e63df37da56fed3fd',
    'apps/api/src/owner/cli.ts': 'e3cd2bc904d69d83f303b1a4369cba048daac82c',
    'apps/api/src/owner/release-check.ts': '611e62078356894b4c2e46e658d7b3181be45019',
}

SCHEDULE_TRANSITION = {
    PREFIX + 'database.ts': 'ca3239c6fe2c7f7ffdbb4706db49251ef8b4b784',
    PREFIX + 'telegram-schedule-migration.ts': 'cf30174d9da687d069b88527c812c26b0393c3ba',
    'apps/api/src/owner/cli.ts': '2eae54dea001c6083069219ce014f171786222a4',
    'apps/api/src/owner/release-check.ts': 'be0ab81ac69f5528f226ad5db1f5b261afcbd108',
}


ISSUE_TRANSITION = {'apps/api/src/owner/cli.ts': '2739f2b515632a97e96b18d3a5dcd846cc7ff2c8', 'apps/api/src/owner/release-check.ts': 'c9e8a7822490f15fe52d7da8239a5132f9f39f61', 'apps/api/src/owner/infrastructure/database.ts': 'd8083e0add475cf6ce18f8c09f0700261973f874', 'apps/api/src/owner/infrastructure/issue-resolution-migration.ts': 'c4383ef7ef39d1611673795e7eef55b1c9f2a4b6', 'docker/production/runtime-grants.sql': 'f67f1200fd23f4f822e84bc4945d1b941fa3d1e3'}

PANEL_TRANSITION = {'apps/api/src/owner/cli.ts': '32aecd756f6aa464be610cf62828c5cdc43d6bd6',
 'apps/api/src/owner/infrastructure/database.ts': '4996f532fd973a4c409181b8d329155435d71ea2',
 'apps/api/src/owner/infrastructure/panel-settings-migration.ts': 'ae610dd8cd500afdd1f998e3fcf5b2d56dd7813a',
 'apps/api/src/owner/release-check.ts': '5db32f7d4f0deec363148304b2924f1f6db08e0d',
 'docker/production/runtime-grants.sql': '6c30a8d0c5905f12fa6339ecbfa01bdc7341c76d'}

class TelegramReleaseGuards(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.old = self.root / 'old'
        self.new = self.root / 'new'
        self.old.mkdir()
        self.new.mkdir()
        self.revision = 'a' * 40
        (self.old / 'REVISION').write_text(self.revision)
        self.before = {
            PREFIX + 'database.ts': PREVIOUS_DB,
            PREFIX + 'gib-review-migration.ts': '5f677835c73f3094cf6c73e4b77efb897b59a3f1',
        }
        self.after = {
            **self.before,
            PREFIX + 'database.ts': TELEGRAM_DB,
            PREFIX + 'telegram-migration.ts': TELEGRAM_SCHEMA,
            **RUNTIME_GUARDS,
        }

    def check(self, after=None, before=None, migration=True):
        (self.old / 'bundle.json').write_text(json.dumps(self.before if before is None else before))
        (self.new / 'bundle.json').write_text(json.dumps(self.after if after is None else after))
        return bundle_check.verify(self.new, self.old, self.revision, migration_mode=migration)

    def test_backup_drill_allowlist_matches_release_proof_before_merge(self):
        release = (ROOT / 'apps/api/src/owner/release-check.ts').read_text()
        backup = (ROOT / 'tests/operations/backup-drill.py').read_text()
        release_list = release.split('const approved = [', 1)[1].split('];', 1)[0]
        backup_list = backup.split("assert proof['configuredMigrations'] == [", 1)[1].split(']', 1)[0]
        pattern = r"'([A-Za-z]+\d{13})'"
        approved = re.findall(pattern, release_list)
        expected = re.findall(pattern, backup_list)
        self.assertTrue(approved)
        self.assertEqual(len(approved), len(set(approved)))
        self.assertEqual(expected, sorted(approved))

    def test_panel_upgrade(self):
        self.revision = 'f51046d686cdb881731ab886f23ce09bcf41c4ea'
        (self.old/'REVISION').write_text(self.revision)
        before = {**self.after, **MESSAGE_TRANSITION, **SCHEDULE_TRANSITION, **ISSUE_TRANSITION}
        after = {**before, **PANEL_TRANSITION}
        grant = 'docker/production/runtime-grants.sql'
        (self.old/'docker/production').mkdir(parents=True, exist_ok=True)
        (self.old/grant).write_bytes((ROOT/grant).read_bytes().split(b'GRANT SELECT,UPDATE(system_name')[0])
        self.assertEqual(self.check(before=before, after=after), 'panel-settings')
        for path in PANEL_TRANSITION:
            with self.assertRaisesRegex(ValueError, 'SCHEMA_OR_POSTGRES_CHANGED'):
                self.check(before=before, after={**after, path: '0'*40})

    def test_only_exact_telegram_schema_can_upgrade(self):
        self.assertEqual(self.check(), 'telegram-reports')
        self.assertEqual(self.check(migration=False), '')
        self.assertEqual(self.check(after=self.before), 'none')

    def test_pinned_migration_and_runtime_sources_match_reviewed_bytes(self):
        for path, digest in {
            PREFIX + 'database.ts': TELEGRAM_DB,
            PREFIX + 'telegram-migration.ts': TELEGRAM_SCHEMA,
            **RUNTIME_GUARDS,
            **MESSAGE_TRANSITION,
            **SCHEDULE_TRANSITION,
            **ISSUE_TRANSITION,
            **PANEL_TRANSITION,
        }.items():
            with self.subTest(path=path):
                blob = (ROOT / path).read_bytes()
                self.assertEqual(hashlib.sha1(b'blob ' + str(len(blob)).encode()
                                              + b'\0' + blob).hexdigest(), digest)

    def test_message_migration_is_exact_and_requires_prior_telegram_schema(self):
        after = {**self.after, **MESSAGE_TRANSITION}
        self.assertEqual(self.check(before=self.after, after=after), 'telegram-messages')
        self.assertEqual(self.check(before=after, after=after), 'none')
        with self.assertRaisesRegex(ValueError, 'SCHEMA_OR_POSTGRES_CHANGED'):
            self.check(before=self.before, after=after)
        for path in MESSAGE_TRANSITION:
            with self.subTest(path=path), self.assertRaisesRegex(ValueError, 'SCHEMA_OR_POSTGRES_CHANGED'):
                self.check(before=self.after, after={**after, path: '0' * 40})
        with self.assertRaisesRegex(ValueError, 'SCHEMA_OR_POSTGRES_CHANGED'):
            self.check(before=self.after, after={**after, PREFIX + 'shadow-migration.ts': '0' * 40})

    def test_issue_transition(self):
        grant = 'docker/production/runtime-grants.sql'
        before = {**self.after, **MESSAGE_TRANSITION, **SCHEDULE_TRANSITION, grant: '321c08769a4da9538312dfb0ad5b545a84b37c5f'}
        after = {**before, **ISSUE_TRANSITION}
        data = (ROOT/grant).read_bytes().split(b'GRANT SELECT,INSERT ON pasarguard_issue_resolutions')[0]
        (self.old/'docker/production').mkdir(parents=True)
        (self.old/grant).write_bytes(data)
        self.assertEqual(self.check(before=before, after=after), 'issue-resolution')
        for path in ISSUE_TRANSITION:
            with self.assertRaisesRegex(ValueError, 'SCHEMA_OR_POSTGRES_CHANGED'):
                self.check(before=before, after={**after, path: '0' * 40})

    def test_schedule_migration_is_exact_and_requires_the_messages_schema(self):
        before = {**self.after, **MESSAGE_TRANSITION}
        after = {**before, **SCHEDULE_TRANSITION}
        self.assertEqual(self.check(before=before, after=after), 'telegram-schedule')
        self.assertEqual(self.check(before=after, after=after), 'none')
        with self.assertRaisesRegex(ValueError, 'SCHEMA_OR_POSTGRES_CHANGED'):
            self.check(before=self.after, after=after)
        for path in SCHEDULE_TRANSITION:
            with self.subTest(path=path), self.assertRaisesRegex(ValueError, 'SCHEMA_OR_POSTGRES_CHANGED'):
                self.check(before=before, after={**after, path: '0' * 40})

    def test_message_migration_only_extends_outbox_constraints(self):
        code = (ROOT / 'apps/api/src/owner/infrastructure/telegram-message-migration.ts').read_text()
        up = code.split('async up(', 1)[1].split('async down(', 1)[0].upper()
        self.assertIn('ALTER TABLE FAIR_TELEGRAM_DELIVERIES', up)
        for forbidden in ('DROP TABLE', 'TRUNCATE', 'DELETE FROM', 'UPDATE ', 'FAIR_SHADOW', 'FAIR_REPLAY'):
            self.assertNotIn(forbidden, up)
        self.assertIn("'MESSAGE'", up)
        self.assertIn("BODY='تست'", up)
        upgrade = (ROOT / 'scripts/production/upgrade.sh').read_text()
        self.assertIn('migrate-telegram-messages', upgrade)
        self.assertIn('Telegram message migration declined.', upgrade)

    def test_rejects_missing_prior_gib_migration_or_malformed_transition(self):
        for before in ({PREFIX + 'database.ts': PREVIOUS_DB},
                       {**self.before, PREFIX + 'database.ts': 'b' * 40}):
            with self.subTest(before=before), self.assertRaisesRegex(ValueError, 'SCHEMA_OR_POSTGRES_CHANGED'):
                self.check(before=before)

    def test_rejects_mutated_accounting_postgres_or_extra_migrations(self):
        for after in (
            {**self.after, PREFIX + 'gib-review-migration.ts': '0' * 40},
            {**self.after, PREFIX + 'shadow-migration.ts': '0' * 40},
            {**self.after, PREFIX + 'unexpected-migration.ts': '0' * 40},
            {**self.after, 'docker/Dockerfile.postgres': '0' * 40},
            {**self.after, PREFIX + 'database.ts': '0' * 40},
            {**self.after, PREFIX + 'telegram-migration.ts': '0' * 40},
            {**self.after, 'apps/api/src/owner/cli.ts': '0' * 40},
            {**self.after, 'apps/api/src/owner/release-check.ts': '0' * 40},
            {**self.after, 'packages/pasarguard/src/infrastructure/database.ts': '0' * 40},
            {**self.after, 'docker/staging/api-entrypoint.sh': '0' * 40},
        ):
            with self.subTest(after=after), self.assertRaisesRegex(ValueError, 'SCHEMA_OR_POSTGRES_CHANGED'):
                self.check(after=after)

    def test_reviewed_postgres_os_recipe_refresh_is_app_only(self):
        path = 'docker/Dockerfile.postgres'
        old_hash = '0262e7af28043bc61fefc1c59f626992703be58f'
        prior_hash = '1a5ad0e83f4114e79de1588851ab8eb6e7802cae'
        alpine_hash = '2cec4fae2194e8410738e96479c7328ac348568f'
        new_hash = 'a1d5f253ace90d2e071f11ad3f795e72c0da1726'
        content = (ROOT / path).read_bytes()
        self.assertEqual(hashlib.sha1(b'blob ' + str(len(content)).encode()
                                      + b'\0' + content).hexdigest(), new_hash)
        before = {**self.after, path: old_hash}
        after = {**self.after, path: new_hash}
        prior = {**self.after, path: prior_hash}
        alpine = {**self.after, path: alpine_hash}
        self.assertEqual(self.check(before=before, after=alpine), 'none')
        self.assertEqual(self.check(before=prior, after=alpine), 'none')
        self.assertEqual(self.check(before=alpine, after=after), 'none')
        with self.assertRaisesRegex(ValueError, 'SCHEMA_OR_POSTGRES_CHANGED'):
            self.check(before=after, after=alpine)
        with self.assertRaisesRegex(ValueError, 'SCHEMA_OR_POSTGRES_CHANGED'):
            self.check(before=alpine, after={**after, PREFIX + 'database.ts': '0' * 40})
        self.assertEqual(self.check(before=prior, after=after), 'none')
        self.assertEqual(self.check(before=before, after=prior), 'none')
        with self.assertRaisesRegex(ValueError, 'SCHEMA_OR_POSTGRES_CHANGED'):
            self.check(before=after, after=prior)
        with self.assertRaisesRegex(ValueError, 'SCHEMA_OR_POSTGRES_CHANGED'):
            self.check(before=prior, after={**after, PREFIX + 'database.ts': '0' * 40})
        self.assertIn(b"'krb5-libs>=1.22.3-r0'", content)
        self.assertIn(b"'libxslt>=1.1.43-r4'", content)
        self.assertEqual(self.check(before=before, after=after), 'none')
        with self.assertRaisesRegex(ValueError, 'SCHEMA_OR_POSTGRES_CHANGED'):
            self.check(before=before, after={**after, path: '0' * 40})
        with self.assertRaisesRegex(ValueError, 'SCHEMA_OR_POSTGRES_CHANGED'):
            self.check(before=before, after={**after, PREFIX + 'database.ts': '0' * 40})
        pinning = (ROOT / 'scripts/production/pin-update.py').read_text()
        self.assertNotIn("('POSTGRES_IMAGE',", pinning)
        self.assertIn('new = dict(current)', pinning)

    def test_rejects_tampered_installed_compose_even_if_schema_is_approved(self):
        path = 'docker/production/compose.yml'
        actual = (ROOT / path).read_bytes()
        expected = hashlib.sha1(b'blob ' + str(len(actual)).encode() + b'\0' + actual).hexdigest()
        installed_file = self.old / path
        installed_file.parent.mkdir(parents=True)
        installed_file.write_bytes(actual + b'\n# tampered\n')
        with self.assertRaisesRegex(ValueError, 'Modified installed file'):
            self.check(before={**self.before, path: expected}, after={**self.after, path: expected})

    def test_existing_installer_runtime_guards_must_match_pinned_history(self):
        legacy = {
            **self.before,
            'apps/api/src/owner/cli.ts': '76fc6d3a4ccd1913198e5e622490b4d0ff1e69af',
            'apps/api/src/owner/release-check.ts': 'b4dae9b11a11b485cf4647fa2b1f52d80e1ad4a2',
            'packages/pasarguard/src/infrastructure/database.ts': RUNTIME_GUARDS['packages/pasarguard/src/infrastructure/database.ts'],
            'docker/staging/api-entrypoint.sh': RUNTIME_GUARDS['docker/staging/api-entrypoint.sh'],
        }
        self.assertEqual(self.check(before=legacy), 'telegram-reports')
        with self.assertRaisesRegex(ValueError, 'SCHEMA_OR_POSTGRES_CHANGED'):
            self.check(before={**legacy, 'apps/api/src/owner/cli.ts': '9' * 40})

    def test_production_upgrader_retains_shadow_and_never_resets_postgres(self):
        code = (ROOT / 'scripts/production/upgrade.sh').read_text()
        self.assertIn('fair-production_postgres_data', code)
        self.assertIn('postgres_before', code)
        self.assertIn('postgres_after_migration', code)
        self.assertIn('postgres_after_startup', code)
        self.assertIn('migrate-telegram-reports', code)
        self.assertIn('Telegram migration declined.', code)
        self.assertIn('Unsafe or unreadable Telegram secret.', code)
        self.assertIn('telegram-env-check.py', code)
        self.assertNotIn('down -v', code)
        self.assertNotIn('docker volume rm', code)
        self.assertNotIn('up -d postgres', code)

    def test_telegram_migration_up_never_touches_existing_billing_tables(self):
        source = (ROOT / 'apps/api/src/owner/infrastructure/telegram-migration.ts').read_text()
        up = source.split('async up(', 1)[1].split('async down(', 1)[0].upper()
        for forbidden in ('DROP TABLE', 'TRUNCATE TABLE', 'DELETE FROM', 'ALTER TABLE',
                          'UPDATE FAIR_SHADOW', 'UPDATE FAIR_REPLAY'):
            self.assertNotIn(forbidden, up)
        self.assertIn('ENABLED BOOLEAN NOT NULL DEFAULT FALSE', up)
        self.assertIn('CREATE TABLE FAIR_TELEGRAM_REPORTS', up)

    def test_telegram_env_cannot_override_database_images_shadow_or_secrets(self):
        example = (ROOT / 'docker/production/telegram.env.example').read_text()
        valid = example.replace('https://REPLACE_WITH_VERIFIED_PASARGUARD_HOST',
                                'https://pasarguard.example.com').replace(
                                    '-100REPLACE_WITH_MANAGEMENT_CHAT_ID', '-1001234567890')
        env = self.root / 'telegram.env'
        directory = self.root / 'directory.env'
        directory.write_text('PASARGUARD_BASE_URL=https://pasarguard.example.com\n')
        env.write_text(valid)
        telegram_env_check.validate(env, directory)
        # Existing installations have no brand variable and remain valid.
        without_name = '\n'.join(line for line in valid.splitlines()
                                 if not line.startswith('FAIR_SYSTEM_NAME=')) + '\n'
        env.write_text(without_name)
        telegram_env_check.validate(env, directory)
        env.write_text(without_name + 'FAIR_SYSTEM_NAME=نام سامانه جدید\n')
        telegram_env_check.validate(env, directory)
        for invalid_name in ('', ' ', 'a' * 81, '$SECRET', 'name#comment', 'name"quote'):
            env.write_text(without_name + 'FAIR_SYSTEM_NAME=' + invalid_name + '\n')
            with self.assertRaises(ValueError):
                telegram_env_check.validate(env, directory)
        for modified in (
            valid + 'POSTGRES_IMAGE=other\n',
            valid + 'FAIR_SHADOW_ENABLED=false\n',
            valid + 'SECRETS_DIR=/tmp/untrusted\n',
            valid + 'FAIR_TELEGRAM_BOT_TOKEN=secret-token\n',
            valid + 'FAIR_TELEGRAM_SEND_TIME=00:00\n',
            valid.replace('FAIR_TIME_ZONE=Asia/Tehran', 'FAIR_TIME_ZONE=UTC'),
            valid.replace('FAIR_TELEGRAM_LOG_CHAT_ID=-1001234567890',
                          'FAIR_TELEGRAM_LOG_CHAT_ID=12345678'),
            valid.replace('FAIR_TELEGRAM_SEND_TIME=02:40', 'FAIR_TELEGRAM_SEND_TIME=25:99'),
            valid.replace('FAIR_TELEGRAM_SEND_INTERVAL_MS=1500',
                          'FAIR_TELEGRAM_SEND_INTERVAL_MS=10'),
            valid.replace('FAIR_TELEGRAM_SEND_TIME=02:40',
                          'FAIR_TELEGRAM_SEND_TIME=${FAIR_SHADOW_CLOSE_TIME}'),
        ):
            with self.subTest(modified=modified[-65:]), self.assertRaises(ValueError):
                env.write_text(modified)
                telegram_env_check.validate(env, directory)
        env.write_text(valid)
        directory.write_text('PASARGUARD_BASE_URL=https://another.example.com\n')
        with self.assertRaisesRegex(ValueError, 'SOURCE_MISMATCH'):
            telegram_env_check.validate(env, directory)


if __name__ == '__main__':
    unittest.main()
