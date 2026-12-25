import importlib.util
import json
import pathlib
import tempfile
import unittest


ROOT = pathlib.Path(__file__).resolve().parents[1]


def load_module(name, filename):
    spec = importlib.util.spec_from_file_location(name, ROOT / filename)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


planner = load_module("h3_planner_under_test", "planner_nodes.py")
bridge = load_module("h3_bridge_with_planner_test", "bridge_nodes.py")


def make_state():
    return {
        "version": 1,
        "active_shot_id": "shot_g02",
        "shots": [
            {
                "id": "shot_g01",
                "name": "G01",
                "prompt": "first prompt",
                "width": 1088,
                "height": 1920,
                "generation_seconds": 8.708,
                "second_pass": True,
                "second_pass_model": "minimax_h3_latent_upscaler_3d_bf16.safetensors",
                "second_pass_high_steps": 2,
                "images": [{"id": "a", "file": "dir/a.png", "name": "a.png", "width": 100, "height": 200}],
                "audios": [],
                "video_clips": [],
            },
            {
                "id": "shot_g02",
                "name": "G02",
                "prompt": "second prompt with carried opening",
                "width": 1088,
                "height": 1920,
                "generation_seconds": 7.292,
                "second_pass": True,
                "second_pass_model": "minimax_h3_latent_upscaler_3d_bf16.safetensors",
                "second_pass_high_steps": 2,
                "images": [
                    {"id": "i1", "file": "dir/1.png", "name": "1.png", "width": 100, "height": 200},
                    {"id": "i2", "file": "dir/2.png", "name": "2.png", "width": 100, "height": 200},
                ],
                "audios": [
                    {"id": "au", "file": "dir/voice.m4a", "name": "voice.m4a", "duration": 3.4, "audioMode": "reference"}
                ],
                "video_clips": [],
            },
        ],
    }


class ShotPlannerTests(unittest.TestCase):
    def test_aligned_h3_frames(self):
        self.assertEqual(planner.aligned_h3_frames(5), 124)
        self.assertEqual(planner.aligned_h3_frames(7.292), 175)
        self.assertEqual(planner.aligned_h3_frames(8.708), 209)
        with self.assertRaises(ValueError):
            planner.aligned_h3_frames(0)

    def test_default_state_has_one_independent_shot(self):
        state = planner.normalize_state("")
        self.assertEqual(len(state["shots"]), 1)
        self.assertEqual(state["active_shot_id"], state["shots"][0]["id"])
        self.assertEqual(state["version"], 2)
        self.assertEqual(state["shots"][0]["audio_ids"], [])
        self.assertEqual(state["shots"][0]["image_ids"], [])
        self.assertEqual(state["shots"][0]["video_placements"], [])
        self.assertEqual(state["assets"], {"images": [], "audios": [], "videos": []})

    def test_legacy_per_shot_assets_migrate_into_shared_library(self):
        state = planner.normalize_state(make_state())
        self.assertEqual(state["version"], 2)
        self.assertEqual(len(state["assets"]["images"]), 3)  # a.png + 1.png + 2.png
        self.assertEqual(len(state["assets"]["audios"]), 1)
        self.assertEqual([len(s["image_ids"]) for s in state["shots"]], [1, 2])
        self.assertEqual([len(s["audio_ids"]) for s in state["shots"]], [0, 1])
        for shot in state["shots"]:
            self.assertNotIn("images", shot)
            self.assertNotIn("audios", shot)
            self.assertNotIn("video_clips", shot)

    def test_resolution_selector_matches_comfyui_core_formula(self):
        self.assertEqual(
            planner.resolution_from_preset("16:9 (Widescreen)", 1.0, 32), (1376, 768)
        )
        self.assertEqual(
            planner.resolution_from_preset("9:16 (Portrait Widescreen)", 1.0, 32),
            (768, 1376),
        )
        self.assertEqual(planner.resolution_from_preset("1:1 (Square)", 1.0, 32), (1024, 1024))
        self.assertEqual(
            planner.resolution_from_preset("16:9 (Widescreen)", 1.0, 8), (1368, 768)
        )

    def test_preset_mode_recomputes_width_height_and_custom_mode_is_preserved(self):
        state = make_state()
        shot = state["shots"][1]
        shot.update(
            {
                "resolution_mode": "preset",
                "aspect_ratio": "9:16 (Portrait Widescreen)",
                "megapixels": 1.0,
                "multiple": 32,
                "width": 123,
                "height": 456,
            }
        )
        plan, _, _, _ = planner.build_shot_plan(state)
        self.assertEqual((plan["width"], plan["height"]), (768, 1376))
        shot["resolution_mode"] = "custom"
        shot["width"], shot["height"] = 1088, 1920
        plan, _, _, _ = planner.build_shot_plan(state)
        self.assertEqual((plan["width"], plan["height"]), (1088, 1920))

    def test_active_card_builds_plan_without_touching_other_card(self):
        plan, plan_id, plan_name, prompt = planner.build_shot_plan(json.dumps(make_state()))
        self.assertEqual(plan_id, "shot_g02")
        self.assertEqual(plan_name, "G02")
        self.assertEqual(prompt, "second prompt with carried opening")
        self.assertEqual(plan["type"], "MINIMAX_H3_TIMELINE_PLAN")
        self.assertEqual((plan["width"], plan["height"]), (1088, 1920))
        self.assertEqual(plan["length"], 175)
        self.assertAlmostEqual(plan["generation_seconds"], 175 / 24)
        timeline = plan["timeline"]
        self.assertEqual(timeline["globalPrompt"], prompt)
        self.assertEqual(timeline["selection"], {"start": 0.0, "duration": 175 / 24})
        self.assertEqual([i["file"] for i in timeline["images"]], ["dir/1.png", "dir/2.png"])
        self.assertEqual([a["file"] for a in timeline["audios"]], ["dir/voice.m4a"])
        self.assertEqual(timeline["audios"][0]["audioMode"], "reference")
        self.assertTrue(timeline["secondPass"])
        self.assertEqual(timeline["secondPassHighSteps"], 2)

    def test_bridge_accepts_shot_planner_output(self):
        plan, _, _, _ = planner.build_shot_plan(make_state())
        selected, prompt = bridge.select_plan_and_prompt(plan, object(), object())
        self.assertEqual(prompt, "second prompt with carried opening")
        self.assertEqual(selected["bridge_plan_id"], "shot_g02")

    def test_empty_active_prompt_is_rejected_with_shot_name(self):
        state = make_state()
        state["shots"][1]["prompt"] = "   "
        with self.assertRaisesRegex(ValueError, "G02"):
            planner.build_shot_plan(state)

    def test_video_reference_is_forwarded(self):
        state = make_state()
        state["shots"][1]["video_clips"] = [
            {
                "id": "v1",
                "file": "dir/ref.mp4",
                "name": "ref.mp4",
                "start": 0,
                "duration": 5,
                "trimStart": 0,
                "sourceDuration": 5,
                "hasAudio": False,
                "referenceMode": "edit",
                "referenceWidth": 832,
                "referenceHeight": 480,
            }
        ]
        plan, _, _, _ = planner.build_shot_plan(state)
        clip = plan["timeline"]["videoClips"][0]
        self.assertEqual(clip["file"], "dir/ref.mp4")
        self.assertEqual(clip["referenceMode"], "edit")
        normalized = planner.normalize_state(state)
        self.assertEqual(len(normalized["assets"]["videos"]), 1)
        self.assertEqual(len(normalized["shots"][1]["video_placements"]), 1)

    def test_shared_library_allows_independent_asset_order_and_timeline_trim(self):
        state = {
            "version": 2,
            "active_shot_id": "s1",
            "assets": {
                "images": [
                    {"id": "A", "file": "img/a.png", "name": "a.png", "width": 10, "height": 10},
                    {"id": "B", "file": "img/b.png", "name": "b.png", "width": 10, "height": 10},
                ],
                "audios": [],
                "videos": [
                    {"id": "V", "file": "vid/v.mp4", "name": "v.mp4", "duration": 10.0, "hasAudio": True}
                ],
            },
            "shots": [
                {
                    "id": "s1", "name": "G01", "prompt": "one", "width": 1088, "height": 1920,
                    "generation_seconds": 5.0, "image_ids": ["B", "A"], "audio_ids": [],
                    "video_placements": [
                        {"id": "P2", "asset_id": "V", "start": 2.0, "trim_start": 1.0, "duration": 2.0, "reference_mode": "guide"},
                        {"id": "P1", "asset_id": "V", "start": 0.5, "trim_start": 4.0, "duration": 1.5, "reference_mode": "edit"},
                    ],
                },
                {
                    "id": "s2", "name": "G02", "prompt": "two", "width": 1088, "height": 1920,
                    "generation_seconds": 7.292, "image_ids": ["A"], "audio_ids": [], "video_placements": [],
                },
            ],
        }
        plan1, _, _, _ = planner.build_shot_plan(state)
        self.assertEqual([i["file"] for i in plan1["timeline"]["images"]], ["img/b.png", "img/a.png"])
        # video clips are sorted by timeline start and retain trim/usage mode
        self.assertEqual([v["id"] for v in plan1["timeline"]["videoClips"]], ["P1", "P2"])
        first = plan1["timeline"]["videoClips"][0]
        self.assertEqual((first["start"], first["trimStart"], first["duration"], first["referenceMode"]), (0.5, 4.0, 1.5, "edit"))
        self.assertEqual(first["sourceDuration"], 10.0)
        state["active_shot_id"] = "s2"
        plan2, _, _, _ = planner.build_shot_plan(state)
        self.assertEqual([i["file"] for i in plan2["timeline"]["images"]], ["img/a.png"])
        self.assertEqual(plan2["timeline"]["videoClips"], [])
        # Editing one shot's references never mutates the shared library or other card.
        normalized = planner.normalize_state(state)
        normalized["shots"][0]["image_ids"].remove("A")
        self.assertEqual(normalized["shots"][1]["image_ids"], ["A"])
        self.assertEqual([a["id"] for a in normalized["assets"]["images"]], ["A", "B"])

    def test_standalone_audio_reference_or_locked_mode_is_per_shot(self):
        state = make_state()
        state["shots"][1]["audio_modes"] = {"au": "reference"}
        plan, _, _, _ = planner.build_shot_plan(state)
        self.assertEqual(plan["timeline"]["audios"][0]["audioMode"], "reference")
        state["shots"][1]["audio_modes"]["au"] = "locked"
        plan, _, _, _ = planner.build_shot_plan(state)
        self.assertEqual(plan["timeline"]["audios"][0]["audioMode"], "locked")
        # Legacy v1 audioMode="locked" is preserved during migration.
        legacy = make_state()
        legacy["shots"][1]["audios"][0]["audioMode"] = "locked"
        normalized = planner.normalize_state(legacy)
        self.assertEqual(normalized["shots"][1]["audio_modes"]["au"], "locked")
        plan, _, _, _ = planner.build_shot_plan(normalized)
        self.assertEqual(plan["timeline"]["audios"][0]["audioMode"], "locked")


class ClipPlanTaggerTests(unittest.TestCase):
    def test_adds_source_plan_fields_to_meta_and_index(self):
        with tempfile.TemporaryDirectory() as tmp:
            project = pathlib.Path(tmp) / "DemoProject"
            clip = project / "clip_20261216_000001"
            clip.mkdir(parents=True)
            (clip / "meta.json").write_text(json.dumps({"clip_id": clip.name, "shot_tag": "Shot 1"}))
            (project / ".bin_index.json").write_text(
                json.dumps({"clips": [{"clip_id": clip.name, "shot_tag": "Shot 1"}], "total_clips": 1})
            )
            result = planner.tag_clip_with_plan(clip.name, str(clip), "shot_g02", "G02")
            self.assertTrue(result["tagged"])
            self.assertTrue(result["index_updated"])
            meta = json.loads((clip / "meta.json").read_text())
            index = json.loads((project / ".bin_index.json").read_text())
            for obj in (meta, index["clips"][0]):
                self.assertEqual(obj["source_plan_id"], "shot_g02")
                self.assertEqual(obj["source_plan_name"], "G02")
                self.assertIn("linked_to_plan_at", obj)
            # additive only: PrefixStream's own fields remain intact
            self.assertEqual(meta["shot_tag"], "Shot 1")
            self.assertEqual(index["total_clips"], 1)

    def test_node_id_mapping(self):
        self.assertIs(planner.NODE_CLASS_MAPPINGS["MiniMaxH3ShotPlanner"], planner.MiniMaxH3ShotPlanner)
        self.assertIs(
            planner.NODE_CLASS_MAPPINGS["MiniMaxH3ClipPlanTagger"], planner.MiniMaxH3ClipPlanTagger
        )
        self.assertEqual(
            planner.NODE_DISPLAY_NAME_MAPPINGS["MiniMaxH3ShotPlanner"],
            "MiniMax H3 Shot Planner (Independent Shots)",
        )


if __name__ == "__main__":
    unittest.main()
