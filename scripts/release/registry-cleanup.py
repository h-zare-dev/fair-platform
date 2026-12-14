"""Owner-reviewed GHCR plan/apply. Never infer unused digests from age."""
import argparse
import json
import re
import subprocess
import sys
from pathlib import Path

PACKAGES = ["owner-api", "web", "caddy", "deploy", "postgres"]


def candidates(versions, protected, package):
    if package == "postgres":
        return []
    result = []
    for version in versions:
        tags = version["metadata"]["container"]["tags"]
        name = version["name"]
        if not re.fullmatch(r"sha256:[0-9a-f]{64}", name):
            continue
        if name in protected or not tags:
            continue
        if not all(re.fullmatch(r"[a-f0-9]{40}", tag) for tag in tags):
            continue
        if type(version["id"]) is not int or version["id"] <= 0:
            raise ValueError("Invalid registry version ID")
        result.append({"id": version["id"], "digest": name, "tags": sorted(tags)})
    return result


def versions_for(package):
    endpoint = "users/h-zare-dev/packages/container/fair-platform-" + package + "/versions?per_page=100"
    pages = json.loads(subprocess.check_output(
        ["gh", "api", "--paginate", "--slurp", endpoint], text=True))
    return [v for page in pages for v in page]


def validate_selection(selection, plan):
    if not isinstance(selection, dict) or set(selection) != set(PACKAGES):
        raise ValueError("Invalid approved plan")
    for package in PACKAGES:
        rows = selection[package]
        if not isinstance(rows, list) or len({row["id"] for row in rows}) != len(rows):
            raise ValueError("Invalid or duplicate approved versions")
        if any(row not in plan[package] for row in rows):
            raise ValueError("Approved version is no longer a candidate")


def manifest_dependencies(package, versions):
    protected = set()
    for version in versions:
        digest = version["name"]
        if not re.fullmatch(r"sha256:[0-9a-f]{64}", digest):
            raise ValueError("Unknown registry digest")
        raw = json.loads(subprocess.check_output(
            ["docker", "buildx", "imagetools", "inspect", "--raw",
             "ghcr.io/h-zare-dev/fair-platform-" + package + "@" + digest], text=True))
        if raw.get("schemaVersion") != 2:
            raise ValueError("Unknown registry manifest")
        if "manifests" not in raw and not ("config" in raw and "layers" in raw):
            raise ValueError("Unrecognized manifest structure")
        for descriptor in raw.get("manifests", []) + ([raw["subject"]] if "subject" in raw else []):
            value = descriptor["digest"]
            if not re.fullmatch(r"sha256:[0-9a-f]{64}", value):
                raise ValueError("Unknown manifest dependency")
            protected.add(value)
    return protected


def current_plan(package, inventory):
    if package == "postgres":
        return []
    versions = versions_for(package)
    return candidates(versions, set(inventory[package]) | manifest_dependencies(package, versions), package)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("inventory", type=Path)
    parser.add_argument("--apply-plan", type=Path, help="Owner-reviewed JSON subset of preview; never apply by age")
    args = parser.parse_args()
    inventory = json.loads(args.inventory.read_text())
    if not isinstance(inventory, dict) or set(inventory) != set(PACKAGES):
        raise SystemExit("Require explicit protected digest inventory for all five packages.")
    for package in PACKAGES:
        protected = inventory[package]
        if not isinstance(protected, list) or not protected or not all(
            isinstance(d, str) and re.fullmatch(r"sha256:[0-9a-f]{64}", d) for d in protected
        ):
            raise SystemExit("Invalid protected digest inventory.")
    plan = {package: current_plan(package, inventory) for package in PACKAGES}
    if not args.apply_plan:
        print(json.dumps(plan, indent=2))
        print("DRY RUN ONLY: verify every installation and rollback pin before approval.", file=sys.stderr)
        return
    selection = json.loads(args.apply_plan.read_text())
    validate_selection(selection, plan)
    if not any(selection.values()):
        print("NOTHING_TO_REMOVE")
        return
    if not sys.stdin.isatty() or not sys.stdout.isatty():
        raise SystemExit("Interactive Owner approval required")
    print(json.dumps(selection, indent=2))
    if input("Confirm all installations/rollbacks inventoried and publishing paused; type DELETE GHCR VERSIONS: ") != "DELETE GHCR VERSIONS":
        raise SystemExit("Cancelled")
    # Validate all selections again before the first irreversible request.
    validate_selection(selection, {package: current_plan(package, inventory) for package in PACKAGES})
    for package, rows in selection.items():
        for row in rows:
            if row not in current_plan(package, inventory):
                raise SystemExit("Registry changed; stop and review any preceding deletions")
            subprocess.run(["gh", "api", "--method", "DELETE",
                            "users/h-zare-dev/packages/container/fair-platform-" + package + "/versions/" + str(row["id"])],
                           check=True)
            print("GHCR_VERSION_DELETED", package, row["id"], row["digest"])
    print("GHCR_CLEANUP_COMPLETE")


if __name__ == "__main__":
    main()
