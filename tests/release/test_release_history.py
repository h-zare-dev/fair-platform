import os
import runpy
import tempfile
import unittest
from pathlib import Path

archive = runpy.run_path(str(Path(__file__).resolve().parents[2] /
                             'scripts/production/release-history.py'))['archive']


class ReleaseHistoryTests(unittest.TestCase):
    def test_only_archives_matching_private_files_without_replacing(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            sha = 'a' * 40
            path = root / f'release-{sha}.env'
            for item in (path, root / 'release.env', root / 'telegram.env',
                         root / ('release-' + 'b' * 40 + '.env')):
                item.write_text('RELEASE_SHA=' + sha)
                item.chmod(0o600)
            (root / ('release-' + 'c' * 40 + '.env')).symlink_to(root / 'release.env')
            self.assertEqual(archive(root, os.getuid()), 1)
            self.assertEqual(len(list(root.glob('*.env'))), 4)
            self.assertFalse(path.exists())
            path.write_text('RELEASE_SHA=' + sha + '\nnew')
            path.chmod(0o600)
            self.assertEqual(archive(root, os.getuid()), 0)
            self.assertEqual((root / 'history/releases' / path.name).read_text(), 'RELEASE_SHA=' + sha)
            self.assertTrue(path.exists())

    def test_import_only_preferences_and_archive_after_activation(self):
        repo = Path(__file__).resolve().parents[2]
        panel = runpy.run_path(str(repo / 'scripts/production/panel-import.py'))
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / 'release.env').write_text('FAIR_FILTER_CALENDAR=jalali\nSECRETS_DIR=/secret')
            (root / 'directory.env').write_text('PASARGUARD_BASE_URL=https://example.test')
            config = (repo / 'docker/production/telegram.env.example').read_text()
            config = config.replace('REPLACE_WITH_VERIFIED_PASARGUARD_HOST', 'example.test')
            config = config.replace('REPLACE_WITH_MANAGEMENT_CHAT_ID', '11111')
            (root / 'telegram.env').write_text(config)
            (root / 'shadow-schedule.env').write_text('FAIR_SHADOW_CLOSE_TIME=00:20')
            for path in root.glob('*.env'):
                path.chmod(0o600)
            data = panel['build'](root)
            self.assertEqual(set(data), {'filterCalendar', 'systemName', 'closeTime', 'syncTime', 'sendTime', 'delivery'})
            self.assertEqual(data['delivery'], dict(managementChatId='-10011111', intervalMs=1500, groupIntervalMs=4000))
            self.assertFalse((root / 'telegram.enabled').exists())
            panel['retire'](root, os.getuid())
            panel['retire'](root, os.getuid())
            self.assertEqual((root / 'history/telegram.env.pre-panel').read_text(), config)
            self.assertEqual((root / 'telegram.enabled').read_bytes(), b'')
            self.assertEqual(sorted(p.name for p in root.glob('*.env')), ['directory.env', 'release.env'])
