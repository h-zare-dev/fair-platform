import hashlib
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/production"))
import retention


class RetentionTests(unittest.TestCase):
    def test_only_old_ordinary_backups_are_candidates(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for day in range(1, 13):
                path = root / f"fair-202612{day:02d}T000000Z.dump"
                path.write_bytes(b"synthetic")
                path.chmod(0o600)
                kind = "migration" if day == 1 else "rescue" if day == 2 else "ordinary"
                if day != 3:
                    meta = path.with_name(path.name + ".meta")
                    meta.write_text("a"*40+"\n"+kind+"\n"+hashlib.sha256(b"synthetic").hexdigest()+"\n")
                    meta.chmod(0o600)
            self.assertEqual([p.name for p, _ in retention.backup_candidates(root)],
                             ["fair-20261205T000000Z.dump", "fair-20261204T000000Z.dump"])
            (root / "fair-20261212T000000Z.dump").write_bytes(b"corrupt")
            with self.assertRaises(ValueError):
                retention.backup_candidates(root)

    def test_symlink_backup_never_selected(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            target = root / "outside"
            target.write_bytes(b"synthetic")
            (root / "fair-20261201T000000Z.dump").symlink_to(target)
            self.assertEqual(retention.backup_candidates(root), [])

    def test_restore_requires_rescue_before_switch_and_never_drops_database(self):
        script = (ROOT / "scripts/production/restore.sh").read_text()
        self.assertIn("--single-transaction", script)
        self.assertIn("REVOKE ALL ON DATABASE", script)
        self.assertNotIn("DROP DATABASE", script)
        self.assertLess(script.index("FAIR_BACKUP_KIND=rescue"), script.index("ALTER DATABASE fair_platform RENAME"))
        self.assertIn("RESTORE $filename", script)
        self.assertNotIn("docker start", script)
        self.assertNotIn("docker volume rm", script)
