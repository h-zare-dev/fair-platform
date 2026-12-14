#!/usr/bin/env python3
"""Conservative local retention; no global Docker prune or registry mutation."""
import argparse
import contextlib
import fcntl
import hashlib
import json
import os
import re
import shutil
import stat
import subprocess
import sys
from pathlib import Path

sys.dont_write_bytecode = True

from preflight import validate

SHA = re.compile(r"[0-9a-f]{40}")
DUMP = re.compile(r"fair-\d{8}T\d{6}Z\.dump")
PREFIX = "ghcr.io/h-zare-dev/fair-platform-"
APPS = {"owner-api", "web", "caddy"}


def regular(path):
    info = path.lstat()
    return (stat.S_ISREG(info.st_mode) and info.st_uid == os.geteuid()
            and stat.S_IMODE(info.st_mode) == 0o600)


def directory(path):
    info = path.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.geteuid():
        raise ValueError("Unsafe directory")
    return path


def backup_candidates(root):
    ordinary = []
    for path in sorted(root.iterdir(), reverse=True):
        if not DUMP.fullmatch(path.name) or not regular(path):
            continue
        meta = path.with_name(path.name + ".meta")
        if not meta.exists() or not regular(meta):
            continue
        fields = meta.read_text().splitlines()
        if (len(fields) == 3 and SHA.fullmatch(fields[0])
                and fields[1] == "ordinary" and re.fullmatch(r"[a-f0-9]{64}", fields[2])):
            ordinary.append((path, meta, fields[2]))
    if len(ordinary) > 7:
        for path, _, digest in ordinary[:7]:
            with path.open("rb") as stream:
                if hashlib.file_digest(stream, "sha256").hexdigest() != digest:
                    raise ValueError("Retained backup checksum mismatch")
    return [(path, meta) for path, meta, _ in ordinary[7:]]


def docker(*args):
    return subprocess.check_output(["docker", *args], text=True).strip()


def dangling_deploy_candidates(images, protected, active_sha):
    result = []
    for image in images:
        labels = image.get("Config", {}).get("Labels") or {}
        image_id = image.get("Id", "")
        digests = image.get("RepoDigests") or []
        role = labels.get("io.fair-platform.image-role")
        deploy_digest = bool(digests) and all(
            re.fullmatch(re.escape(PREFIX + "deploy@sha256:") + r"[0-9a-f]{64}", digest)
            for digest in digests)
        if (re.fullmatch(r"sha256:[0-9a-f]{64}", image_id)
                and image_id not in protected and not image.get("RepoTags")
                and labels.get("org.opencontainers.image.source") == "https://github.com/h-zare-dev/fair-platform"
                and SHA.fullmatch(labels.get("org.opencontainers.image.revision", ""))
                and labels["org.opencontainers.image.revision"] != active_sha
                and (role == "deployment" or (role is None and deploy_digest))
                and (not digests or deploy_digest)):
            result.append(image_id)
    return sorted(set(result))


def legacy_status(legacy, containers):
    if not legacy.exists() and not legacy.is_symlink():
        return "LEGACY_ABSENT"
    if legacy.is_symlink() or not legacy.is_dir():
        return "LEGACY_UNSAFE_KEEP"
    # Includes stopped containers, mounts, and Compose working_dir/config_files labels.
    if any(str(legacy) in json.dumps(container) for container in containers):
        return "LEGACY_REFERENCED_KEEP"
    return "LEGACY_UNREFERENCED_OWNER_REVIEW"


def confirm_cleanup(dirs, tags, dumps, read=input):
    if not (dirs or tags or dumps):
        print("NOTHING_TO_REMOVE")
        return False
    return read("Type DELETE to apply this cleanup plan: ").strip() == "DELETE"


def plan(settings, releases, backups):
    for folder in (settings, releases, backups):
        directory(folder)
    pointer = settings / "active-bundle"
    manifest = settings / "release.env"
    if not regular(pointer) or not regular(manifest):
        raise ValueError("Unsafe active metadata")
    active = validate(manifest)
    sha = active["RELEASE_SHA"]
    if pointer.read_text().strip() != str(releases / sha):
        raise ValueError("Active release mismatch")
    directory(releases / sha)
    if list(settings.glob(".candidate-*.env")) or list(settings.glob("release-*.env")):
        raise ValueError("Unresolved deployment metadata")
    history = directory(directory(settings / "history") / "releases")
    archived = []
    for path in history.glob("release-*.env"):
        if not regular(path):
            raise ValueError("Unsafe release history")
        entry = validate(path)
        if path.name != "release-" + entry["RELEASE_SHA"] + ".env":
            raise ValueError("Release history mismatch")
        if entry["RELEASE_SHA"] != sha:
            archived.append((path.stat().st_mtime_ns, entry))
    archived.sort(key=lambda item: (item[0], item[1]["RELEASE_SHA"]), reverse=True)
    # Old archived manifests may remain after manual cleanup. Keep the two newest installed bundles.
    manifests = [active] + [entry for _, entry in archived if (releases / entry["RELEASE_SHA"]).is_dir()][:2]
    keep = {entry["RELEASE_SHA"] for entry in manifests}
    ids = docker("ps", "-aq").splitlines()
    containers = json.loads(docker("inspect", *ids)) if ids else []
    by_name = {item["Name"]: item for item in containers}
    protected = {item["Image"] for item in containers}
    for service, key in (("owner-api", "API_IMAGE"), ("web", "WEB_IMAGE"),
                         ("caddy", "CADDY_IMAGE"), ("postgres", "POSTGRES_IMAGE")):
        item = by_name["/fair-production-" + service + "-1"]
        if item["State"].get("Health", {}).get("Status") != "healthy":
            raise ValueError("Production service not healthy")
        if item["Image"] != docker("image", "inspect", "--format", "{{.Id}}", active[key]):
            raise ValueError("Active image mismatch")
    for entry in manifests:
        directory(releases / entry["RELEASE_SHA"])
        for key in ("API_IMAGE", "WEB_IMAGE", "CADDY_IMAGE", "POSTGRES_IMAGE"):
            protected.add(docker("image", "inspect", "--format", "{{.Id}}", entry[key]))
    references = json.dumps(containers)
    dirs = []
    for path in sorted(releases.iterdir()):
        if not SHA.fullmatch(path.name) or path.name in keep or path.name in references:
            continue
        directory(path)
        if not (path / "REVISION").is_file() or (path / "REVISION").read_text().strip() != path.name:
            raise ValueError("Unknown bundle")
        if any(os.path.ismount(p) for p in [path, *path.rglob("*")] if not p.is_symlink()):
            raise ValueError("Mounted release directory")
        dirs.append(path)
    tags = []
    for line in docker("image", "ls", "--no-trunc", "--format", "{{.Repository}} {{.Tag}} {{.ID}}").splitlines():
        repo, tag, image_id = line.split()
        if (repo in {PREFIX + app for app in APPS} and SHA.fullmatch(tag)
                and tag not in keep and image_id not in protected):
            tags.append(repo + ":" + tag)
    dangling_ids = docker("image", "ls", "--filter", "dangling=true", "--no-trunc", "-q").splitlines()
    dangling = json.loads(docker("image", "inspect", *sorted(set(dangling_ids)))) if dangling_ids else []
    tags.extend(dangling_deploy_candidates(dangling, protected, sha))
    # Never remove the legacy checkout as part of routine retention.
    legacy = releases.parent / "fair-platform"
    print(legacy_status(legacy, containers), legacy)
    return dirs, tags, backup_candidates(backups)


def main():
    parser = argparse.ArgumentParser()
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--apply", action="store_true")
    mode.add_argument("--interactive", action="store_true")
    parser.add_argument("--upgrade-lock-held", action="store_true")
    args = parser.parse_args()
    if os.geteuid() != 0:
        raise ValueError("Root required")
    settings = Path("/etc/fair-production")
    releases = Path("/opt/fair-production-releases")
    backups = Path("/var/backups/fair-production")
    with contextlib.ExitStack() as stack:
        if not args.upgrade_lock_held:
            lock = stack.enter_context((settings / "setup.lock").open("a"))
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        lock = stack.enter_context((backups / ".backup.lock").open("a"))
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        dirs, tags, dumps = plan(settings, releases, backups)
        for tag in tags:
            print("IMAGE", tag)
        for path in dirs:
            print("BUNDLE", path.name)
        for path, _ in dumps:
            print("BACKUP", path.name)
        if args.interactive:
            # Preview and confirmation use the same locked plan.
            if not confirm_cleanup(dirs, tags, dumps):
                print("CLEANUP_CANCELLED_OR_EMPTY")
                return
        elif not args.apply:
            print("DRY_RUN_ONLY")
            return
        for tag in tags:
            if tag.startswith("sha256:"):
                ids = docker("ps", "-aq").splitlines()
                used = {c["Image"] for c in json.loads(docker("inspect", *ids))} if ids else set()
                images = json.loads(docker("image", "inspect", tag))
                if tag not in dangling_deploy_candidates(images, used, validate(settings / "release.env")["RELEASE_SHA"]):
                    raise ValueError("Deployment image changed since preview")
            subprocess.run(["docker", "image", "rm", tag], check=True)
        for path in dirs:
            shutil.rmtree(path)
        for path, meta in dumps:
            path.unlink()
            meta.unlink()
        print("RETENTION_COMPLETE")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, subprocess.SubprocessError):
        raise SystemExit("RETENTION_REFUSED: unsafe or incomplete state")
