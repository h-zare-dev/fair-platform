import runpy
import sys
import unittest
import tempfile
from unittest.mock import patch, Mock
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

    def test_existing_shadow_view_does_not_write_any_env_or_secret_or_run_compose(self):
        main = module["main"]
        g = main.__globals__
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            settings = root / "settings"
            settings.mkdir()
            (settings / "secrets").mkdir()
            repo = root / "bundle"
            repo.mkdir()
            sha = "a"*40
            (repo / "REVISION").write_text(sha + "\n")
            files = {
                "installed": b"", "setup.lock": b"", "telegram.enabled": b"",
                "active-bundle": (str(repo) + "\n").encode(),
                "directory.env": b"PASARGUARD_BASE_URL=https://a.example\n",
                "release.env": b"synthetic release config\n",
                "site.env": b"OWNER_HOST=panel.example\n",
                "secrets/pasarguard_api_key": b"synthetic-directory-key",
                "secrets/pasarguard_admin_api_key": b"synthetic-admin-key",
                "secrets/telegram_bot_token": b"synthetic-bot-token",
            }
            for name, value in files.items():
                (settings / name).write_bytes(value)
            before = {name: ((settings / name).read_bytes(), (settings / name).stat().st_mtime_ns,
                             (settings / name).stat().st_ino) for name in files}
            healthy = {"Health": {"Status": "healthy"}}
            api = {"State": healthy, "Image": "sha256:api",
                   "Config": {"Env": ["FAIR_SHADOW_ENABLED=true",
                                      "PASARGUARD_BASE_URL=https://a.example",
                                      "FAIR_TELEGRAM_BOT_TOKEN_FILE=/run/secrets/telegram_bot_token"]}}
            pg = {"State": healthy, "Id": "unchanged-db"}
            command = Mock(return_value="sha256:api\n")
            write = Mock(side_effect=AssertionError("View must not write"))
            with patch.dict(g, {"private_directory": Mock(), "safe": lambda path, uid=0: path,
                                "validate": lambda path: {"RELEASE_SHA": sha, "API_IMAGE": "pinned"},
                                "inspect": Mock(side_effect=[api, pg]), "run": command,
                                "write_atomic": write}), patch("os.geteuid", return_value=0), \
                    patch("os.umask"), patch.object(sys.stdin, "isatty", return_value=True), \
                    patch.object(sys.stdout, "isatty", return_value=True), \
                    patch("builtins.input", return_value=""), \
                    patch("getpass.getpass", side_effect=AssertionError("View must not read keys")):
                main(settings, repo)
            command.assert_called_once_with("docker", "image", "inspect", "--format", "{{.Id}}", "pinned")
            write.assert_not_called()
            self.assertFalse((settings / ".directory-change").exists())
            after = {name: ((settings / name).read_bytes(), (settings / name).stat().st_mtime_ns,
                            (settings / name).stat().st_ino) for name in files}
            self.assertEqual(before, after)
