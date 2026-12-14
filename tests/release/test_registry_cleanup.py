import runpy
import unittest
from pathlib import Path

module = runpy.run_path(str(Path(__file__).resolve().parents[2] /
                                "scripts/release/registry-cleanup.py"))
candidates = module["candidates"]


class RegistryCleanupTests(unittest.TestCase):
    def test_only_unprotected_sha_tagged_app_versions(self):
        def version(i, tags):
            return {"id": i, "name": "sha256:" + str(i)*64,
                    "metadata": {"container": {"tags": tags}}}
        versions = [version(1, ["a"*40]), version(2, ["b"*40]),
                    version(3, ["c"*40, "dev"]), version(4, []),
                    version(5, ["v1.0.0"])]
        self.assertEqual([x["id"] for x in candidates(versions, {"sha256:"+"1"*64}, "web")], [2])
        self.assertEqual(candidates(versions, set(), "postgres"), [])

    def test_selection_rejects_stale_unapproved_and_postgres_rows(self):
        empty = {p: [] for p in module["PACKAGES"]}
        row = {"id": 1, "digest": "sha256:"+"a"*64, "tags": ["b"*40]}
        plan = dict(empty, web=[row])
        module["validate_selection"](dict(empty, web=[row]), plan)
        for selection in (dict(empty, postgres=[row]), dict(empty, web=[row, row]),
                          dict(empty, web=[dict(row, tags=["dev"])])):
            with self.assertRaises(ValueError):
                module["validate_selection"](selection, plan)

    def test_manifest_dependencies_protect_children_and_subjects(self):
        from unittest.mock import patch
        import json
        child = "sha256:"+"b"*64
        subject = "sha256:"+"c"*64
        manifest = {"schemaVersion": 2, "manifests": [{"digest": child}],
                    "subject": {"digest": subject}}
        with patch("subprocess.check_output", return_value=json.dumps(manifest)):
            self.assertEqual(module["manifest_dependencies"]("web", [{"name": "sha256:"+"a"*64}]),
                             {child, subject})
        with patch("subprocess.check_output", return_value='{"schemaVersion": 1}'):
            with self.assertRaises(ValueError):
                module["manifest_dependencies"]("web", [{"name": "sha256:"+"a"*64}])
