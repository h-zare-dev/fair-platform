#!/usr/bin/env python3
"""Owner-only settings maintenance. Never change active accounting or delivery mode."""
import fcntl
import getpass
import json
import os
import re
import stat
import subprocess
import sys
import tempfile
from pathlib import Path
from urllib.parse import urlsplit

sys.dont_write_bytecode = True
from preflight import validate

API = "fair-production-owner-api-1"
PG = "fair-production-postgres-1"


def run(*args):
    return subprocess.check_output(args, text=True, stderr=subprocess.PIPE)


def inspect(name):
    return json.loads(run("docker", "inspect", name))[0]


def environment(container):
    return dict(item.split("=", 1) for item in container["Config"]["Env"])


def safe(path, uid=0):
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_uid != uid or stat.S_IMODE(info.st_mode) != 0o600:
        raise ValueError("Unsafe settings file")
    return path


def url(value):
    value = value.removesuffix("/")
    parsed = urlsplit(value)
    if (parsed.scheme != "https" or not parsed.hostname
            or not re.fullmatch(r"[a-zA-Z0-9.-]+", parsed.netloc)
            or value != "https://" + parsed.netloc or len(value) > 255):
        raise ValueError("Invalid HTTPS base URL")
    return value


def allow_url(old, new, shadow, telegram):
    if old != new and (shadow or telegram):
        raise ValueError("Active SHADOW/Telegram: changing upstream requires a separate continuity review")


def key_bytes(value):
    if not re.fullmatch(r"[^\s\x00-\x1f\x7f]{12,512}", value):
        raise ValueError("Invalid API key format")
    return value.encode()


def write_atomic(path, data, uid, gid):
    fd, name = tempfile.mkstemp(prefix=".directory-change-", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as stream:
            os.fchmod(stream.fileno(), 0o600)
            os.fchown(stream.fileno(), uid, gid)
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(name, path)
    finally:
        if os.path.exists(name):
            os.unlink(name)


def assert_runtime(config, running, image, old_url, new_url):
    service = config["services"]["owner-api"]
    if service["image"] != image:
        raise ValueError("Unexpected Compose image")
    expected = dict(service["environment"])
    actual = environment(running)
    for name, value in expected.items():
        if name == "PASARGUARD_BASE_URL":
            if value != new_url or actual.get(name) != old_url:
                raise ValueError("Unexpected upstream URL")
        elif actual.get(name) != str(value):
            raise ValueError("Compose would change an unrelated runtime setting")
    for name in ("FAIR_SHADOW_ENABLED", "FAIR_TELEGRAM_BOT_TOKEN_FILE",
                 "FAIR_TELEGRAM_PASARGUARD_API_KEY_FILE", "PASARGUARD_API_KEY_FILE",
                 "PASARGUARD_WEBHOOK_SECRET_FILE", "APP_ENCRYPTION_KEY_FILE"):
        if actual.get(name) != expected.get(name):
            raise ValueError("Compose would change a protected runtime setting")
    expected_mounts = {
        "/run/secrets/" + item.get("target", item["source"]): config["secrets"][item["source"]]["file"]
        for item in service.get("secrets", [])
    }
    actual_mounts = {m["Destination"]: m["Source"] for m in running["Mounts"]
                     if m["Destination"].startswith("/run/secrets/")}
    if expected_mounts != actual_mounts:
        raise ValueError("Compose would change secret mounts")


def private_directory(folder):
    info = folder.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != 0 or stat.S_IMODE(info.st_mode) != 0o700:
        raise ValueError("Unsafe settings directory")


def main(settings=Path("/etc/fair-production"), repo=None):
    if os.geteuid() != 0 or not sys.stdin.isatty() or not sys.stdout.isatty():
        raise ValueError("Root/private terminal required")
    os.umask(0o077)
    repo = repo if repo is not None else Path(__file__).resolve().parents[2]
    for folder in (settings, settings / "secrets"):
        private_directory(folder)
    journal = settings / ".directory-change"
    with (settings / "setup.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if journal.exists() or journal.is_symlink():
            raise ValueError("Unresolved settings transaction")
        safe(settings / "installed")
        release = validate(safe(settings / "release.env"))
        if safe(settings / "active-bundle").read_text().strip() != str(repo) or (repo / "REVISION").read_text().strip() != release["RELEASE_SHA"]:
            raise ValueError("Active bundle mismatch")
        running = inspect(API)
        pg = inspect(PG)
        if any(c["State"].get("Health", {}).get("Status") != "healthy" for c in (running, pg)):
            raise ValueError("Production services not healthy")
        if running["Image"] != run("docker", "image", "inspect", "--format", "{{.Id}}", release["API_IMAGE"]).strip():
            raise ValueError("Running API pin mismatch")
        env = environment(running)
        shadow = env.get("FAIR_SHADOW_ENABLED")
        if shadow not in ("true", "false"):
            raise ValueError("Unknown SHADOW state")
        telegram = "FAIR_TELEGRAM_BOT_TOKEN_FILE" in env
        marker = settings / "telegram.enabled"
        if marker.exists() or marker.is_symlink():
            safe(marker)
            if marker.stat().st_size:
                raise ValueError("Invalid Telegram marker")
        if (marker.exists() != telegram or (settings / "telegram.env").exists()
                or (settings / "telegram.env").is_symlink()):
            raise ValueError("Reconcile legacy Telegram settings first")
        directory = settings / "directory.env"
        if not directory.exists() and not directory.is_symlink():
            if shadow == "true" or telegram or "PASARGUARD_API_KEY_FILE" in env:
                raise ValueError("Active directory configuration missing")
            print("No directory configured.")
            if input("Type SETUP to open initial opt-in, or Enter to exit: ") != "SETUP":
                print("PASARGUARD_SETTINGS_UNCHANGED")
                return
            fcntl.flock(lock, fcntl.LOCK_UN)
            subprocess.run(["bash", str(repo / "scripts/production/setup.sh")], check=True)
            return
        old_text = safe(directory).read_text()
        if not re.fullmatch(r"PASARGUARD_BASE_URL=[^\n]+\n", old_text):
            raise ValueError("Invalid directory settings")
        old_url = url(old_text.strip().split("=", 1)[1])
        if env.get("PASARGUARD_BASE_URL") != old_url:
            raise ValueError("Running URL differs from disk")
        print(f"PasarGuard: {old_url}; SHADOW={shadow}; Telegram mounted={telegram}")
        if shadow == "true" or telegram:
            print("Upstream URL locked to preserve accounting identity and delivery.")
            action = "ROTATE"
        else:
            action = "EDIT"
        # Viewing is read-only. Do not even resolve Compose or read key contents
        # unless the Owner explicitly enters the separate maintenance action.
        if input(f"Enter to exit without changes; type {action} for maintenance: ") != action:
            print("PASARGUARD_SETTINGS_UNCHANGED")
            return
        compose = ["docker", "compose", "--env-file", str(settings / "release.env"),
                   "--env-file", str(safe(settings / "site.env"))]
        schedule = settings / "shadow-schedule.env"
        if schedule.exists() or schedule.is_symlink():
            compose += ["--env-file", str(safe(schedule))]
        compose += ["--env-file", str(directory), "-f", str(repo / "docker/production/compose.yml")]
        if shadow == "true":
            compose += ["-f", str(repo / "docker/production/compose.shadow.yml")]
        compose += ["-f", str(repo / "docker/production/compose.directory.yml")]
        if telegram:
            compose += ["-f", str(repo / "docker/production/compose.telegram.yml")]
        def config():
            return json.loads(run(*compose, "config", "--format", "json"))
        assert_runtime(config(), running, release["API_IMAGE"], old_url, old_url)
        if shadow == "true" or telegram:
            new_url = old_url
        else:
            new_url = url(input("HTTPS base URL (Enter to keep): ").strip() or old_url)
        allow_url(old_url, new_url, shadow == "true", telegram)
        changes = {}
        if old_url != new_url:
            changes[directory] = (old_text.encode(), f"PASARGUARD_BASE_URL={new_url}\n".encode(), 0, 0)
        names = ["pasarguard_api_key"] + (["pasarguard_admin_api_key"] if telegram else [])
        for name in names:
            path = safe(settings / "secrets" / name, 1000)
            if path.stat().st_gid != 1000:
                raise ValueError("Unsafe secret ownership")
            if input(f"Rotate {name}? [y/N]: ").lower() == "y":
                value = key_bytes(getpass.getpass("New key (hidden): "))
                if value != path.read_bytes():
                    changes[path] = (path.read_bytes(), value, 1000, 1000)
        if not changes:
            print("PASARGUARD_SETTINGS_UNCHANGED")
            return
        if input("Confirm same upstream identity and brief Owner API interruption; type APPLY: ") != "APPLY":
            print("PASARGUARD_SETTINGS_CANCELLED")
            return
        journal.mkdir(mode=0o700)
        # Keep root-only originals for interruption recovery; never print them.
        for path, (old, _, _, _) in changes.items():
            write_atomic(journal / path.name, old, 0, 0)
        try:
            for path, (_, new, uid, gid) in changes.items():
                write_atomic(path, new, uid, gid)
            assert_runtime(config(), running, release["API_IMAGE"], old_url, new_url)
            run(*compose, "up", "-d", "--no-deps", "--force-recreate", "--wait", "owner-api")
            current = inspect(API)
            assert_runtime(config(), current, release["API_IMAGE"], new_url, new_url)
            if current["Image"] != running["Image"] or current["State"]["Health"]["Status"] != "healthy" or inspect(PG)["Id"] != pg["Id"]:
                raise ValueError("Post-change validation failed")
        except (Exception, KeyboardInterrupt):
            try:
                for path, (old, _, uid, gid) in changes.items():
                    write_atomic(path, old, uid, gid)
                run(*compose, "up", "-d", "--no-deps", "--force-recreate", "--wait", "owner-api")
                assert_runtime(config(), inspect(API), release["API_IMAGE"], old_url, old_url)
                print("PASARGUARD_SETTINGS_ROLLED_BACK", file=sys.stderr)
            except Exception:
                print("PASARGUARD_ROLLBACK_FAILED: preserve private journal and reconcile immediately", file=sys.stderr)
                raise
            for path in changes:
                (journal / path.name).unlink()
            journal.rmdir()
            raise
        for path in changes:
            (journal / path.name).unlink()
        journal.rmdir()
        print("PASARGUARD_SETTINGS_UPDATED: verify upstream read-only sync; no billing or delivery changes")


if __name__ == "__main__":
    try:
        main()
    except (Exception, KeyboardInterrupt):
        raise SystemExit("PASARGUARD_SETTINGS_REFUSED_OR_FAILED: review state; no secret values logged")
