import runpy
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/production"))
module = runpy.run_path(str(ROOT / "scripts/production/change-directory.py"))


class DirectoryTests(unittest.TestCase):
    def test_shadow_and_telegram_block_upstream_change(self):
        for shadow, telegram in ((True, False), (False, True), (True, True)):
            with self.assertRaises(ValueError):
                module["allow_url"]("https://old.example", "https://new.example", shadow, telegram)
            module["allow_url"]("https://old.example", "https://old.example", shadow, telegram)
        module["allow_url"]("https://old.example", "https://new.example", False, False)

    def test_url_and_key_validation(self):
        for value in ("http://example.com", "https://a@b", "https://example.com/path", "https://example.com:443"):
            with self.assertRaises(ValueError):
                module["url"](value)
        for value in ("too-short", "abcdefghijkl\n", "abc defghijkl"):
            with self.assertRaises(ValueError):
                module["key_bytes"](value)

    def test_runtime_overlay_and_mount_changes_refused(self):
        env = {"FAIR_SHADOW_ENABLED": "true", "PASARGUARD_BASE_URL": "https://a.example",
               "FAIR_TELEGRAM_BOT_TOKEN_FILE": "/run/secrets/token"}
        config = {"services": {"owner-api": {"image": "pinned", "environment": dict(env),
                  "secrets": [{"source": "token"}]}}, "secrets": {"token": {"file": "/private/token"}}}
        running = {"Config": {"Env": [f"{k}={v}" for k, v in env.items()]},
                   "Mounts": [{"Source": "/private/token", "Destination": "/run/secrets/token"}]}
        check = module["assert_runtime"]
        check(config, running, "pinned", "https://a.example", "https://a.example")
        config["services"]["owner-api"]["environment"]["FAIR_SHADOW_ENABLED"] = "false"
        with self.assertRaises(ValueError):
            check(config, running, "pinned", "https://a.example", "https://a.example")
        config["services"]["owner-api"]["environment"]["FAIR_SHADOW_ENABLED"] = "true"
        config["secrets"]["token"]["file"] = "/wrong/token"
        with self.assertRaises(ValueError):
            check(config, running, "pinned", "https://a.example", "https://a.example")

    def test_menu_uses_separate_existing_settings_path(self):
        script = (ROOT / "scripts/production/bootstrap.sh").read_text()
        self.assertIn('python3 "$active/scripts/production/change-directory.py"', script)
        self.assertIn(".directory-change", script)
