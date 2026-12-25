import json
import pathlib
import unittest


WORKFLOW = (
    pathlib.Path(__file__).resolve().parents[1]
    / "example_workflows"
    / "MiniMaxH3_BranchDirector_MVP.json"
)


class ExampleWorkflowTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = json.loads(WORKFLOW.read_text())
        cls.nodes = {n["id"]: n for n in cls.data["nodes"]}
        cls.links = {l[0]: l for l in cls.data["links"]}

    def test_links_are_consistent(self):
        for lid, (_, src, src_slot, dst, dst_slot, _type) in self.links.items():
            with self.subTest(link=lid):
                sn, dn = self.nodes[src], self.nodes[dst]
                out = sn["outputs"][src_slot]
                inp = dn["inputs"][dst_slot]
                self.assertIn(lid, out.get("links") or [])
                self.assertEqual(inp.get("link"), lid)
        for nid, node in self.nodes.items():
            for inp in node.get("inputs", []):
                if inp.get("link") is not None:
                    self.assertIn(inp["link"], self.links)
            for out in node.get("outputs", []):
                for lid in out.get("links") or []:
                    self.assertIn(lid, self.links)

    def test_bridge_is_wired_to_planner_models_and_parent(self):
        bridge = self.nodes[500]
        self.assertEqual(bridge["type"], "MiniMaxH3BranchShotSampler")
        self.assertEqual(
            [i["name"] for i in bridge["inputs"]],
            [
                "model",
                "clip",
                "vae",
                "audio_vae",
                "plan",
                "sampler",
                "sigmas",
                "context_latent",
            ],
        )
        self.assertTrue(all(i.get("link") is not None for i in bridge["inputs"]))
        self.assertEqual(bridge["widgets_values"], [42, "fixed", 39, True, "match", ""])
        # plan link originates from Material Planner output 0
        plan_link = self.links[bridge["inputs"][4]["link"]]
        self.assertEqual((plan_link[1], plan_link[2]), (11, 0))
        # context link originates from Tree Picker latent output 0
        context_link = self.links[bridge["inputs"][7]["link"]]
        self.assertEqual((context_link[1], context_link[2]), (368, 0))

    def test_clip_save_and_export_paths(self):
        vhs_clip = self.nodes[105]
        audio_slot = next(i for i, x in enumerate(vhs_clip["inputs"]) if x["name"] == "audio")
        self.assertIsNotNone(vhs_clip["inputs"][audio_slot]["link"])
        saver = self.nodes[376]
        self.assertEqual(
            [x["name"] for x in saver["inputs"]],
            ["latent", "clip_context", "images", "video_file_name", "prompt"],
        )
        self.assertTrue(all(x.get("link") is not None for x in saver["inputs"]))
        self.assertEqual(self.nodes[377].get("mode"), 4)
        self.assertEqual(self.nodes[378].get("mode"), 4)
        self.assertEqual(vhs_clip["widgets_values"]["filename_prefix"], "H3_branch_shot")
        self.assertEqual(vhs_clip["widgets_values_named"]["filename_prefix"], "H3_branch_shot")


class ShotPlannerMVPWorkflowTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        path = WORKFLOW.parent / "MiniMaxH3_ShotPlanner_MVP.json"
        cls.data = json.loads(path.read_text())
        cls.nodes = {n["id"]: n for n in cls.data["nodes"]}
        cls.links = {l[0]: l for l in cls.data["links"]}

    def test_is_derived_from_mvp_and_links_are_consistent(self):
        for lid, (_, src, src_slot, dst, dst_slot, _type) in self.links.items():
            with self.subTest(link=lid):
                self.assertIn(lid, self.nodes[src]["outputs"][src_slot].get("links") or [])
                self.assertEqual(self.nodes[dst]["inputs"][dst_slot].get("link"), lid)
        # Proven MVP generation setup is unchanged.
        self.assertEqual(self.nodes[500]["widgets_values"], [42, "fixed", 39, True, "match", ""])
        self.assertEqual(self.nodes[17]["widgets_values"], ["simple", 8, 1])
        self.assertEqual(self.nodes[13]["widgets_values"], ["euler"])
        self.assertEqual(self.nodes[368]["widgets_values"][0], "Default_Project")
        self.assertEqual(self.nodes[376]["widgets_values"][0], "Default_Project")
        self.assertEqual(
            self.nodes[1]["widgets_values"][0],
            "Sulphur3_10ErosMax_SingularityV2_TriPRISM_TurboFusion_realism_int8_convrot.safetensors",
        )

    def test_material_planner_replaced_by_shot_planner_and_tagger(self):
        self.assertNotIn(11, self.nodes)
        planner = self.nodes[10]
        self.assertEqual(planner["type"], "MiniMaxH3ShotPlanner")
        state = json.loads(planner["widgets_values"][0])
        self.assertEqual(len(state["shots"]), 1)
        shot = state["shots"][0]
        self.assertEqual(shot["id"], "mvp_shot_g01")
        self.assertEqual((shot["width"], shot["height"], shot["generation_seconds"]), (768, 768, 5.0))
        self.assertTrue(shot["second_pass"])
        self.assertIn("integrated_multimodal_description:", shot["prompt"])
        self.assertEqual(len(shot["image_ids"]), 0)
        self.assertEqual(len(shot["audio_ids"]), 0)
        self.assertEqual(state["assets"], {"images": [], "audios": [], "videos": []})
        plan_link = self.links[self.nodes[500]["inputs"][4]["link"]]
        self.assertEqual((plan_link[1], plan_link[2]), (10, 0))
        tagger = self.nodes[501]
        sources = {
            inp["name"]: (self.links[inp["link"]][1], self.links[inp["link"]][2])
            for inp in tagger["inputs"]
        }
        self.assertEqual(sources["clip_id"], (376, 0))
        self.assertEqual(sources["bin_path"], (376, 2))
        self.assertEqual(sources["plan_id"], (10, 1))
        self.assertEqual(sources["plan_name"], (10, 2))


if __name__ == "__main__":
    unittest.main()
