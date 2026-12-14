import runpy
import unittest
from pathlib import Path

candidates = runpy.run_path(str(Path(__file__).resolve().parents[2] /
                                "scripts/release/registry-cleanup.py"))["candidates"]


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
