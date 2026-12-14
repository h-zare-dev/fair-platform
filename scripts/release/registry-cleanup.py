"""Read-only GHCR inventory planner. Never infer unused digests from age."""
import argparse
import json
import re
import subprocess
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
        result.append({"id": version["id"], "digest": name, "tags": tags})
    return result


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("inventory", type=Path)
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
    plan = {}
    for package in PACKAGES:
        endpoint = "users/h-zare-dev/packages/container/fair-platform-" + package + "/versions?per_page=100"
        pages = json.loads(subprocess.check_output(
            ["gh", "api", "--paginate", "--slurp", endpoint], text=True))
        versions = [v for page in pages for v in page]
        plan[package] = candidates(versions, set(inventory[package]), package)
    print(json.dumps(plan, indent=2))
    print("DRY RUN ONLY: verify all installations, rollback pins and manifest dependencies before deletion.")


if __name__ == "__main__":
    main()
