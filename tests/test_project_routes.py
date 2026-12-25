import importlib.util
import pathlib
import sys
import tempfile
import types
import unittest
from unittest import mock


ROOT = pathlib.Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("h3_project_routes_test", ROOT / "project_routes.py")
routes = importlib.util.module_from_spec(spec)
spec.loader.exec_module(routes)


class ProjectDeleteTests(unittest.TestCase):
    def test_deletes_validated_project_and_reports_remaining(self):
        with tempfile.TemporaryDirectory() as tmp:
            base = pathlib.Path(tmp) / "minimax_h3_bins"
            victim = base / "EP3_ShotPlanner_TEST"
            (victim / "clip_1").mkdir(parents=True)
            (victim / "clip_1" / "latent.safetensors").write_bytes(b"x")
            other = base / "Default_Project"
            other.mkdir()
            fake_paths = types.SimpleNamespace(get_output_directory=lambda: tmp)
            with mock.patch.dict(sys.modules, {"folder_paths": fake_paths}):
                result = routes.delete_clip_bin_project("EP3_ShotPlanner_TEST")
            self.assertTrue(result["success"])
            self.assertEqual(result["remaining_projects"], ["Default_Project"])
            self.assertEqual(result["default_project"], "Default_Project")
            self.assertFalse(victim.exists())
            self.assertTrue(other.exists())

    def test_rejects_traversal_and_missing(self):
        with tempfile.TemporaryDirectory() as tmp:
            base = pathlib.Path(tmp) / "minimax_h3_bins"
            base.mkdir()
            fake_paths = types.SimpleNamespace(get_output_directory=lambda: tmp)
            with mock.patch.dict(sys.modules, {"folder_paths": fake_paths}):
                for bad in ("../outside", "a/b", ".hidden", "", "..", "foo\\bar"):
                    with self.subTest(name=bad):
                        with self.assertRaises(ValueError):
                            routes.delete_clip_bin_project(bad)
                with self.assertRaises(FileNotFoundError):
                    routes.delete_clip_bin_project("Not_There")

    def test_rejects_symlink_project_dir(self):
        with tempfile.TemporaryDirectory() as tmp:
            base = pathlib.Path(tmp) / "minimax_h3_bins"
            base.mkdir()
            outside = pathlib.Path(tmp) / "outside"
            outside.mkdir()
            (outside / "keep.txt").write_text("keep")
            (base / "Linked").symlink_to(outside, target_is_directory=True)
            fake_paths = types.SimpleNamespace(get_output_directory=lambda: tmp)
            with mock.patch.dict(sys.modules, {"folder_paths": fake_paths}):
                with self.assertRaises(ValueError):
                    routes.delete_clip_bin_project("Linked")
            self.assertTrue((outside / "keep.txt").exists())


if __name__ == "__main__":
    unittest.main()
