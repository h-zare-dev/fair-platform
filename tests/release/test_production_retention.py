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

    def test_cleanup_confirmation_is_exact_and_empty_plan_never_prompts(self):
        def no_prompt(_):
            self.fail("Empty cleanup must not prompt")
        self.assertFalse(retention.confirm_cleanup([], [], [], no_prompt))
        self.assertFalse(retention.confirm_cleanup([], ["image"], [], lambda _: "y"))
        self.assertFalse(retention.confirm_cleanup([], ["image"], [], lambda _: ""))
        self.assertTrue(retention.confirm_cleanup([], ["image"], [], lambda _: "DELETE"))

    def test_legacy_references_include_stopped_containers_and_compose_labels(self):
        with tempfile.TemporaryDirectory() as tmp:
            legacy = Path(tmp) / "fair-platform"
            self.assertEqual(retention.legacy_status(legacy, []), "LEGACY_ABSENT")
            legacy.mkdir()
            self.assertEqual(retention.legacy_status(legacy, []),
                             "LEGACY_UNREFERENCED_OWNER_REVIEW")
            postgres = {"State": {"Running": False}, "Config": {"Labels": {
                "com.docker.compose.project.working_dir": str(legacy / "docker/production")}}}
            self.assertEqual(retention.legacy_status(legacy, [postgres]),
                             "LEGACY_REFERENCED_KEEP")
            self.assertEqual(retention.legacy_status(legacy, [{"Mounts": [
                {"Source": str(legacy / "docker/production/Caddyfile")}]}]),
                             "LEGACY_REFERENCED_KEEP")
            legacy.rmdir()
            legacy.symlink_to(tmp)
            self.assertEqual(retention.legacy_status(legacy, []), "LEGACY_UNSAFE_KEEP")

    def test_menu_cleanup_is_interactive_but_cli_defaults_to_preview(self):
        script = (ROOT / "scripts/production/bootstrap.sh").read_text()
        self.assertIn("4) mode=cleanup; menu_cleanup=true", script)
        self.assertIn('retention.py" --interactive', script)
        self.assertIn("""'') python3 "$active/scripts/production/retention.py" """.strip(), script)
        self.assertIn('retention.py" --apply', script)

    def test_restore_requires_rescue_before_switch_and_never_drops_database(self):
        script = (ROOT / "scripts/production/restore.sh").read_text()
        self.assertIn("--single-transaction", script)
        self.assertIn("REVOKE ALL ON DATABASE", script)
        self.assertNotIn("DROP DATABASE", script)
        self.assertLess(script.index("FAIR_BACKUP_KIND=rescue"), script.index("ALTER DATABASE fair_platform RENAME"))
        self.assertIn("RESTORE $filename", script)
        self.assertNotIn("docker start", script)
        self.assertNotIn("docker volume rm", script)
