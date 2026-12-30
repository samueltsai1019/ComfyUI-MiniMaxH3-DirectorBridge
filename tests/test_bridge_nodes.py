import copy
import importlib.util
import os
import pathlib
import unittest
from unittest import mock


MODULE_PATH = pathlib.Path(__file__).resolve().parents[1] / "bridge_nodes.py"
SPEC = importlib.util.spec_from_file_location("h3_director_bridge_under_test", MODULE_PATH)
bridge = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(bridge)


class FakeOutput:
    def __init__(self, *result):
        self.result = result


def material_plan(prompt_index=2, second_pass=False, video_audio=True, video_clips=None):
    return {
        "type": "MINIMAX_H3_TIMELINE_PLAN",
        "version": 1,
        "width": 768,
        "height": 768,
        "generation_seconds": 5.0,
        "length": 124,
        "prompt_index": prompt_index,
        "timeline": {
            "globalPrompt": "global prompt",
            "secondPass": second_pass,
            "secondPassModel": "minimax_h3_latent_upscaler_3d_bf16.safetensors",
            "secondPassHighSteps": 2,
            "videoAudioEnabled": video_audio,
            "videoClips": video_clips or [],
            "segmentConfig": {
                "count": 2,
                "activeIndex": 0,
                "mode": "timeline",
                "segments": [
                    {"startFrame": 0, "endFrame": 124, "prompt": "first shot prompt"},
                    {"startFrame": 85, "endFrame": 209, "prompt": "second shot prompt"},
                ],
            },
        },
    }


class FakePlanModule:
    encoded = []

    @staticmethod
    def _timeline_for_prompt_index(timeline, prompt_index):
        result = copy.deepcopy(timeline)
        return result, int(prompt_index), 2

    @classmethod
    def _encode_timeline_plan(cls, plan, clip, vae, audio_vae, prompt, ref_image_size):
        cls.encoded.append(
            {
                "plan": copy.deepcopy(plan),
                "prompt": prompt,
                "ref_image_size": ref_image_size,
                "clip": clip,
            }
        )
        return ("POSITIVE", {"samples": "TARGET"}, None, None)


class FakeFiniteModule:
    drift_steps = 8

    @staticmethod
    def _require_finite_plan(plan):
        return plan

    @staticmethod
    def _finite_plan_for_segment(finite, segment_number):
        return copy.deepcopy(finite["segment_plans"][int(segment_number) - 1])

    @staticmethod
    def _valid_guide_frames(frames):
        grid = (192, 175, 158, 141, 124, 107, 90, 73, 56, 39, 22, 5)
        for value in grid:
            if value <= int(frames):
                return value
        return 0

    @staticmethod
    def _locked_audio_for_plan(plan, include_video_soundtrack=True):
        return None

    @staticmethod
    def drift_control_step_count(sigmas):
        return FakeFiniteModule.drift_steps

    @staticmethod
    def _selflift_settings(steps, requested_model="", requested_high_steps=None):
        return {
            "transition_step": 6,
            "lowres_scale": 0.5,
            "rho": 0.0,
            "w_min": 0.5,
            "w_max": 1.0,
            "upscaler_model": requested_model,
        }

    @staticmethod
    def can_use_tela_single_stage(model, sampler, sigmas):
        return model == "MODEL_WITH_TELA"


class FakeRoot:
    continuation_calls = []
    internal_calls = []
    selflift_calls = []
    audio_source_calls = []
    lock_calls = []
    tela_ready = True

    class MiniMaxH3FiniteLatentContinuation:
        @classmethod
        def execute(cls, **kwargs):
            FakeRoot.continuation_calls.append(kwargs)
            if kwargs["iteration"] <= 0:
                return FakeOutput(kwargs["positive"], kwargs["target_latent"], 0, kwargs["model"])
            return FakeOutput(
                "CONTINUED_POSITIVE", "MASKED_TARGET", kwargs["overlap_frames"], "MODEL_WITH_TELA"
            )

    class MiniMaxH3InternalSampler:
        @classmethod
        def execute(cls, **kwargs):
            FakeRoot.internal_calls.append(kwargs)
            return FakeOutput({"samples": "SINGLE_STAGE_LATENT"})

    class _SelfLift:
        def sample(self, **kwargs):
            FakeRoot.selflift_calls.append(kwargs)
            return ({"samples": "TWO_STAGE_LATENT"},)

    MiniMaxH3TimelineSelfLiftSampler = _SelfLift

    class MiniMaxH3LockedAudioSlice:
        @classmethod
        def execute(cls, plan):
            FakeRoot.audio_source_calls.append(("locked", plan))
            return FakeOutput({"sample_rate": 32000, "waveform": "LOCKED_WAVEFORM"})

    class MiniMaxH3SilentAudioSlice:
        @classmethod
        def execute(cls, plan):
            FakeRoot.audio_source_calls.append(("muted", plan))
            return FakeOutput({"sample_rate": 32000, "waveform": "SILENT_WAVEFORM"})

    class MiniMaxH3LockAudioLatent:
        @classmethod
        def execute(cls, target_latent, audio_latent):
            FakeRoot.lock_calls.append((target_latent, audio_latent))
            return FakeOutput("FIXED_AUDIO_LATENT")


class FakeRootRegistryOnly:
    """Mimic the real TimelineDirector: SelfLift is only a mapping value."""

    MiniMaxH3FiniteLatentContinuation = FakeRoot.MiniMaxH3FiniteLatentContinuation
    MiniMaxH3InternalSampler = FakeRoot.MiniMaxH3InternalSampler
    NODE_CLASS_MAPPINGS = {"MiniMaxH3TimelineSelfLiftSampler": FakeRoot._SelfLift}


class BridgeTests(unittest.TestCase):
    def setUp(self):
        FakeRoot.continuation_calls = []
        FakeRoot.internal_calls = []
        FakeRoot.selflift_calls = []
        FakeRoot.audio_source_calls = []
        FakeRoot.lock_calls = []
        FakePlanModule.encoded = []
        self.module_patch = mock.patch.object(
            bridge,
            "_load_director_modules",
            return_value=(FakeRoot, FakePlanModule, FakeFiniteModule),
        )
        self.module_patch.start()

    def tearDown(self):
        self.module_patch.stop()

    def _run(self, **overrides):
        kwargs = dict(
            model="BASE_MODEL",
            clip="CLIP",
            vae="VIDEO_VAE",
            audio_vae="AUDIO_VAE",
            plan=material_plan(),
            sampler="EULER",
            sigmas="SIGMAS",
            seed=123,
            context_latent=None,
            overlap_frames=39,
            continue_audio_latent=True,
            ref_image_size="match",
            prompt_override="",
        )
        kwargs.update(overrides)
        return bridge.MiniMaxH3BranchShotSampler().sample(**kwargs)

    def test_prompt_comes_from_selected_segment(self):
        selected, prompt = bridge.select_plan_and_prompt(
            material_plan(prompt_index=2), FakePlanModule, FakeFiniteModule
        )
        self.assertEqual(prompt, "second shot prompt")
        self.assertEqual(selected["prompt_index"], 2)

    def test_prompt_falls_back_to_global_prompt(self):
        plan = material_plan(prompt_index=1)
        plan["timeline"]["segmentConfig"]["segments"][0]["prompt"] = ""
        _, prompt = bridge.select_plan_and_prompt(plan, FakePlanModule, FakeFiniteModule)
        self.assertEqual(prompt, "global prompt")

    def test_complete_plan_uses_active_index(self):
        plan = material_plan()
        plan["prompt_index"] = None
        plan["timeline"]["segmentConfig"]["activeIndex"] = 1
        selected, prompt = bridge.select_plan_and_prompt(plan, FakePlanModule, FakeFiniteModule)
        self.assertEqual(selected["prompt_index"], 2)
        self.assertEqual(selected["length"], 124)
        self.assertEqual(prompt, "second shot prompt")

    def test_finite_segment_plan_selects_active_segment(self):
        finite = {
            "type": "minimax_h3_finite_segment_plan",
            "segment_count": 2,
            "prompts": ["one", "two"],
            "segment_plans": [
                material_plan(prompt_index=1),
                material_plan(prompt_index=2),
            ],
            "source_plan": {"timeline": {"segmentConfig": {"mode": "timeline", "count": 2, "activeIndex": 1}}},
        }
        selected, prompt = bridge.select_plan_and_prompt(finite, FakePlanModule, FakeFiniteModule)
        self.assertEqual(prompt, "two")
        self.assertEqual(selected["prompt_index"], 2)

    def test_root_shot_has_no_prefix(self):
        latent, prompt, status = self._run()
        self.assertEqual(prompt, "second shot prompt")
        self.assertEqual(latent["samples"], "SINGLE_STAGE_LATENT")
        self.assertEqual(latent["minimax_prefix_frames"], 0)
        self.assertNotIn("h3_bridge_parent_overlap_frames", latent)
        self.assertEqual(FakeRoot.continuation_calls[0]["iteration"], 0)
        self.assertEqual(FakeRoot.continuation_calls[0]["overlap_frames"], 0)
        self.assertIsNone(FakeRoot.continuation_calls[0]["previous_latent"])
        self.assertIn("mode=fresh-root", status)

    def test_parent_shot_uses_selected_latent_and_prefix_metadata(self):
        parent = {"samples": "PARENT_LATENT"}
        latent, _, status = self._run(context_latent=parent)
        call = FakeRoot.continuation_calls[0]
        self.assertEqual(call["iteration"], 1)
        self.assertEqual(call["overlap_frames"], 39)
        self.assertIs(call["previous_latent"], parent)
        self.assertEqual(latent["minimax_prefix_frames"], 39)
        self.assertEqual(latent["h3_bridge_parent_overlap_frames"], 39)
        self.assertIn("mode=continued", status)
        self.assertIn("actual_overlap=39", status)
        self.assertIn("low_res_carry=miss", status)

    def test_parent_restores_cached_selflift_low_resolution_carry(self):
        parent = {"samples": "ARCHIVED_PARENT_LATENT"}
        carry = {"samples": "LOW_RES_CARRY"}
        with mock.patch.object(
            bridge, "_load_selflift_low_carry", return_value=carry
        ) as load_carry, mock.patch.object(
            bridge, "_save_selflift_low_carry", return_value=None
        ):
            latent, _, status = self._run(context_latent=parent)
        load_carry.assert_called_once_with(parent)
        forwarded = FakeRoot.continuation_calls[0]["previous_latent"]
        self.assertIsNot(forwarded, parent)
        self.assertIs(forwarded["samples"], parent["samples"])
        self.assertIs(
            forwarded[bridge.SELFLIFT_LOW_CARRY_KEY], carry
        )
        self.assertNotIn(bridge.SELFLIFT_LOW_CARRY_KEY, parent)
        self.assertIn("low_res_carry=restored", status)

    def test_sampled_low_resolution_carry_is_cached_for_next_shot(self):
        plan = material_plan(second_pass=True)
        with mock.patch.object(
            bridge, "_save_selflift_low_carry", return_value="fingerprint"
        ) as save_carry:
            latent, _, status = self._run(plan=plan)
        save_carry.assert_called_once()
        self.assertEqual(save_carry.call_args.args[0]["samples"], "TWO_STAGE_LATENT")
        self.assertIn("low_res_carry=cached", status)

    def test_missing_carry_for_two_pass_parent_fails_fast(self):
        plan = material_plan(second_pass=True)
        parent = {
            "samples": "ARCHIVED_PARENT_LATENT",
            "minimax_clip_source": {"has_pass2": True},
        }
        with mock.patch.object(
            bridge, "_load_selflift_low_carry", return_value=None
        ), mock.patch.object(bridge, "_save_selflift_low_carry", return_value=None), mock.patch.dict(
            os.environ, {}, clear=False
        ) as env:
            env.pop(bridge.ALLOW_MISSING_CARRY_ENV, None)
            with self.assertRaisesRegex(RuntimeError, "low-resolution carry is not in the cache"):
                self._run(plan=plan, context_latent=parent)
        self.assertEqual(FakeRoot.selflift_calls, [])
        self.assertEqual(FakeRoot.internal_calls, [])

    def test_missing_carry_can_be_allowed_explicitly(self):
        plan = material_plan(second_pass=True)
        parent = {
            "samples": "ARCHIVED_PARENT_LATENT",
            "minimax_clip_source": {"has_pass2": True},
        }
        with mock.patch.object(
            bridge, "_load_selflift_low_carry", return_value=None
        ), mock.patch.object(bridge, "_save_selflift_low_carry", return_value=None), mock.patch.dict(
            os.environ, {bridge.ALLOW_MISSING_CARRY_ENV: "1"}, clear=False
        ):
            _, _, status = self._run(plan=plan, context_latent=parent)
        self.assertIn("low_res_carry=miss-allowed", status)

    def test_overlap_snaps_to_h3_grid(self):
        latent, _, _ = self._run(context_latent={"samples": "P"}, overlap_frames=50)
        self.assertEqual(FakeRoot.continuation_calls[0]["overlap_frames"], 39)
        self.assertEqual(latent["minimax_prefix_frames"], 39)

    def test_tela_single_stage_selected_when_eligible(self):
        _, _, status = self._run(context_latent={"samples": "P"})
        self.assertEqual(len(FakeRoot.internal_calls), 1)
        self.assertIn("backend=Tela single-stage", status)

    def test_native_single_stage_when_tela_ineligible(self):
        with mock.patch.object(FakeFiniteModule, "can_use_tela_single_stage", return_value=False):
            _, _, status = self._run()
        self.assertEqual(len(FakeRoot.internal_calls), 1)
        self.assertIn("backend=ComfyUI native single-stage", status)

    def test_two_pass_uses_director_selflift(self):
        plan = material_plan(second_pass=True)
        latent, _, status = self._run(plan=plan, context_latent={"samples": "P"})
        self.assertEqual(latent["samples"], "TWO_STAGE_LATENT")
        self.assertEqual(len(FakeRoot.selflift_calls), 1)
        self.assertEqual(len(FakeRoot.internal_calls), 0)
        self.assertEqual(FakeRoot.selflift_calls[0]["model"], "MODEL_WITH_TELA")
        self.assertEqual(FakeRoot.selflift_calls[0]["transition_step"], 6)
        self.assertIn("backend=SelfLift two-stage", status)
        self.assertEqual(latent["minimax_prefix_frames"], 39)

    def test_two_pass_resolves_selflift_from_node_mapping(self):
        plan = material_plan(second_pass=True)
        with mock.patch.object(
            bridge,
            "_load_director_modules",
            return_value=(FakeRootRegistryOnly, FakePlanModule, FakeFiniteModule),
        ):
            latent, _, status = self._run(plan=plan, context_latent={"samples": "P"})
        self.assertEqual(latent["samples"], "TWO_STAGE_LATENT")
        self.assertEqual(len(FakeRoot.selflift_calls), 1)
        self.assertIn("backend=SelfLift two-stage", status)

    def test_prompt_override_wins(self):
        _, prompt, _ = self._run(prompt_override="manual prompt")
        self.assertEqual(prompt, "manual prompt")
        self.assertEqual(FakePlanModule.encoded[-1]["prompt"], "manual prompt")

    def test_missing_prompt_is_rejected(self):
        plan = material_plan()
        plan["timeline"]["globalPrompt"] = ""
        plan["timeline"]["segmentConfig"]["segments"][1]["prompt"] = ""
        with self.assertRaisesRegex(ValueError, "no prompt"):
            self._run(plan=plan)

    def test_locked_audio_uses_director_fixed_audio_latent(self):
        with mock.patch.object(
            FakeFiniteModule,
            "_locked_audio_for_plan",
            return_value={"file": "voice.wav", "lockKind": "timeline_audio"},
        ), mock.patch.object(bridge, "_encode_audio_latent", return_value="ENCODED_AUDIO") as encode:
            latent, _, status = self._run(context_latent={"samples": "P"})
        self.assertEqual(len(FakeRoot.audio_source_calls), 1)
        self.assertEqual(FakeRoot.audio_source_calls[0][0], "locked")
        self.assertFalse(FakeRoot.continuation_calls[0]["continue_audio_latent"])
        self.assertEqual(FakeRoot.lock_calls, [("MASKED_TARGET", "ENCODED_AUDIO")])
        encode.assert_called_once()
        self.assertEqual(FakeRoot.internal_calls[0]["latent_image"], "FIXED_AUDIO_LATENT")
        self.assertIn("audio_policy=locked", status)

    def test_muted_reference_video_uses_silent_audio_latent(self):
        plan = material_plan(video_audio=False, video_clips=[{"file": "ref.mp4"}])
        with mock.patch.object(
            FakeFiniteModule, "_locked_audio_for_plan", return_value=None
        ), mock.patch.object(bridge, "_encode_audio_latent", return_value="ENCODED_SILENCE"):
            _, _, status = self._run(plan=plan)
        self.assertEqual(FakeRoot.audio_source_calls[0][0], "muted")
        self.assertFalse(FakeRoot.continuation_calls[0]["continue_audio_latent"])
        self.assertEqual(FakeRoot.internal_calls[0]["latent_image"], "FIXED_AUDIO_LATENT")
        self.assertIn("audio_policy=muted", status)

    def test_reference_audio_does_not_trigger_fixed_audio_path(self):
        plan = material_plan()
        latent, _, status = self._run(plan=plan)
        self.assertEqual(FakeRoot.audio_source_calls, [])
        self.assertTrue(FakeRoot.continuation_calls[0]["continue_audio_latent"])
        self.assertIn("audio_policy=continue/soft", status)

    def test_too_small_overlap_is_rejected(self):
        with self.assertRaisesRegex(ValueError, "at least 5"):
            self._run(context_latent={"samples": "P"}, overlap_frames=1)


if __name__ == "__main__":
    unittest.main()
