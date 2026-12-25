"""Runtime bridge nodes for MiniMax H3 Director + PrefixStream Clip Bin.

Only the standard library is imported at module-import time.  The Timeline
Director package is resolved lazily when a node executes, so ComfyUI can load
the two custom-node packages in any order and this module can be unit-tested
without a ComfyUI installation.
"""

from __future__ import annotations

import copy
import importlib
import logging
import os
import sys
from typing import Any, Dict, Optional, Tuple

LOGGER = logging.getLogger("H3DirectorBridge")
DIRECTOR_DIR_NAME = "ComfyUI-MiniMaxH3-TimelineDirector"


class AnyType(str):
    """Let ComfyUI wire a material plan into the bridge without a type lock."""

    def __ne__(self, value: object) -> bool:  # noqa: D105 - required by ComfyUI
        return False


def _is_director_root(module: Any) -> bool:
    path = getattr(module, "__file__", None)
    if not path:
        return False
    return os.path.basename(os.path.dirname(os.path.realpath(path))) == DIRECTOR_DIR_NAME


def _find_loaded_director_root() -> Any:
    """Return the already-loaded Timeline Director package module."""

    candidates = []
    for module in list(sys.modules.values()):
        if module is None or not _is_director_root(module):
            continue
        if hasattr(module, "MiniMaxH3FiniteLatentContinuation") and hasattr(
            module, "MiniMaxH3TimelineEncoder"
        ):
            candidates.append(module)
    if not candidates:
        raise RuntimeError(
            "H3 Director Bridge: ComfyUI-MiniMaxH3-TimelineDirector is not loaded. "
            "Install and enable it, restart ComfyUI, then queue the workflow again."
        )
    # The root package is the module whose file is the package __init__.py.
    return candidates[0]


def _load_director_modules() -> Tuple[Any, Any, Any]:
    root = _find_loaded_director_root()
    # Python normally attaches imported submodules to their package.  Prefer
    # those objects because ComfyUI's custom-node module name may contain a
    # hyphen (the repository directory name).
    plan_module = getattr(root, "minimax_h3_timeline_director", None)
    finite_module = getattr(root, "minimax_h3_finite_segments", None)
    if plan_module is None:
        plan_module = importlib.import_module(root.__name__ + ".minimax_h3_timeline_director")
    if finite_module is None:
        finite_module = importlib.import_module(root.__name__ + ".minimax_h3_finite_segments")
    return root, plan_module, finite_module


def _resolve_selflift_sampler(root: Any) -> Any:
    """Return TimelineDirector's SelfLift sampler class across export styles.

    TimelineDirector registers it in NODE_CLASS_MAPPINGS under the
    ``MiniMaxH3TimelineSelfLiftSampler`` node id and also imports the class as
    ``SelfLiftH3Sampler``.  The mapping key is a dict entry, not a module
    attribute, so looking up ``root.MiniMaxH3TimelineSelfLiftSampler`` fails.
    Older/newer builds may expose only one of these forms.
    """

    mappings = getattr(root, "NODE_CLASS_MAPPINGS", None) or {}
    candidates = [
        mappings.get("MiniMaxH3TimelineSelfLiftSampler"),
        mappings.get("SelfLiftH3Sampler"),
        getattr(root, "MiniMaxH3TimelineSelfLiftSampler", None),
        getattr(root, "SelfLiftH3Sampler", None),
    ]
    runtime = getattr(root, "selflift_runtime", None)
    if runtime is not None:
        candidates.extend(
            [
                getattr(runtime, "SelfLiftH3Sampler", None),
                getattr(getattr(runtime, "nodes", None), "SelfLiftH3Sampler", None),
            ]
        )
    for candidate in candidates:
        if candidate is not None:
            return candidate
    raise RuntimeError(
        "H3 Director Bridge: TimelineDirector's SelfLift sampler was not found. "
        "Update ComfyUI-MiniMaxH3-TimelineDirector to a version that includes "
        "MiniMaxH3TimelineSelfLiftSampler, or disable Second Pass for this run."
    )


def _plan_type(plan: Dict[str, Any]) -> str:
    return str(plan.get("type") or "").strip().lower()


def _prompt_from_timeline(timeline: Dict[str, Any], prompt_index: Any) -> str:
    config = timeline.get("segmentConfig") or {}
    segments = config.get("segments") or []
    if prompt_index is not None:
        try:
            index = int(prompt_index)
        except (TypeError, ValueError):
            index = 0
        if 1 <= index <= len(segments) and isinstance(segments[index - 1], dict):
            local = str(segments[index - 1].get("prompt") or "").strip()
            if local:
                return local
    return str(timeline.get("globalPrompt") or "").strip()


def _select_from_timeline_plan(plan: Dict[str, Any], plan_module: Any) -> Tuple[Dict[str, Any], str]:
    selected = copy.deepcopy(plan)
    timeline = selected.get("timeline")
    if not isinstance(timeline, dict):
        raise ValueError("H3 Director Bridge: material plan has no timeline dictionary")

    config = timeline.get("segmentConfig") or {}
    segments = config.get("segments") or []
    prompt_index = selected.get("prompt_index")
    has_timeline_segments = (
        str(config.get("mode") or "") == "timeline"
        and int(config.get("count", 0) or 0) > 0
        and len(segments) >= int(config.get("count", 0) or 0)
    )
    if prompt_index is None and has_timeline_segments:
        # A complete Material Plan (as opposed to the selected "Material Plan"
        # output) still carries activeIndex.  Resolve it here so both planner
        # outputs behave predictably for single-shot generation.
        prompt_index = int(config.get("activeIndex", 0) or 0) + 1
        filtered, _, _ = plan_module._timeline_for_prompt_index(timeline, prompt_index)
        segment = segments[prompt_index - 1] if isinstance(segments[prompt_index - 1], dict) else {}
        start = int(segment.get("startFrame", 0) or 0)
        end = int(segment.get("endFrame", start + 5) or (start + 5))
        length = end - start
        filtered["selection"] = {"start": start / 24.0, "duration": length / 24.0}
        timeline = filtered
        selected["timeline"] = timeline
        selected["prompt_index"] = prompt_index
        selected["generation_seconds"] = length / 24.0
        selected["length"] = length

    prompt = _prompt_from_timeline(timeline, selected.get("prompt_index"))
    return selected, prompt


def _select_from_finite_plan(
    plan: Dict[str, Any], finite_module: Any
) -> Tuple[Dict[str, Any], str]:
    finite = finite_module._require_finite_plan(plan)
    prompt_index = finite.get("prompt_index")
    if prompt_index is None:
        source = finite.get("source_plan") or {}
        config = (source.get("timeline") or {}).get("segmentConfig") or {}
        count = int(config.get("count", 0) or 0)
        if str(config.get("mode") or "") == "timeline" and count > 0:
            prompt_index = int(config.get("activeIndex", 0) or 0) + 1
        else:
            prompt_index = 1
    count = int(finite.get("segment_count") or 1)
    prompt_index = max(1, min(int(prompt_index), count))
    segment_plan = finite_module._finite_plan_for_segment(finite, prompt_index)
    prompts = finite.get("prompts") or []
    prompt = ""
    if len(prompts) >= prompt_index and prompts[prompt_index - 1] is not None:
        prompt = str(prompts[prompt_index - 1]).strip()
    return segment_plan, prompt


def select_plan_and_prompt(
    plan: Any, plan_module: Any, finite_module: Any
) -> Tuple[Dict[str, Any], str]:
    """Resolve a Material Plan or Segment Plan to one shot + its prompt."""

    if not isinstance(plan, dict):
        raise ValueError(
            "H3 Director Bridge: 'plan' must come from MiniMax H3 Material Planner "
            "(connect its Material Plan or Segment Plan output)."
        )
    kind = _plan_type(plan)
    if kind == "minimax_h3_timeline_plan":
        return _select_from_timeline_plan(plan, plan_module)
    if kind.startswith("minimax_h3_finite_segment_plan"):
        return _select_from_finite_plan(plan, finite_module)
    raise ValueError(
        "H3 Director Bridge: unsupported plan type %r. Connect the Material Planner's "
        "Material Plan or Segment Plan output." % plan.get("type")
    )


def _fixed_audio_policy(plan: Dict[str, Any], finite_module: Any) -> Tuple[Optional[str], Any]:
    """Return (policy, locked_asset) matching Director's fixed-audio rules.

    ``locked`` means copy/lock the selected original soundtrack (explicit locked
    audio or a reference video's soundtrack when videoAudioEnabled is true).
    ``muted`` means a reference video is present with its original audio
    explicitly disabled, so the target audio latent is fixed to silence.
    """

    timeline = plan.get("timeline") or {}
    lookup = getattr(finite_module, "_locked_audio_for_plan", None)
    locked = lookup(plan, include_video_soundtrack=True) if callable(lookup) else None
    if locked is not None:
        return "locked", locked
    video_clips = timeline.get("videoClips") or []
    has_reference_video = any(
        isinstance(clip, dict) and clip.get("file") for clip in video_clips
    )
    if has_reference_video and timeline.get("videoAudioEnabled", True) is False:
        return "muted", None
    return None, None


def _encode_audio_latent(audio_vae: Any, audio: Any) -> Any:
    """Equivalent to ComfyUI core VAEEncodeAudio (kept local for version safety)."""

    if audio is None:
        raise ValueError("H3 Director Bridge: fixed audio source produced no audio")
    sample_rate = audio["sample_rate"]
    vae_sample_rate = getattr(audio_vae, "audio_sample_rate", 44100)
    waveform = audio["waveform"]
    if vae_sample_rate != sample_rate:
        import comfy.audio

        waveform = comfy.audio.resample(waveform, sample_rate, vae_sample_rate)
    return {"samples": audio_vae.encode(waveform.movedim(1, -1))}


def _apply_fixed_audio(
    root: Any,
    sampling_latent: Any,
    selected_plan: Dict[str, Any],
    policy: str,
    audio_vae: Any,
) -> Any:
    if policy == "locked":
        source_node = root.MiniMaxH3LockedAudioSlice
    else:
        source_node = root.MiniMaxH3SilentAudioSlice
    source_audio = source_node.execute(plan=selected_plan).result[0]
    encoded = _encode_audio_latent(audio_vae, source_audio)
    return root.MiniMaxH3LockAudioLatent.execute(
        target_latent=sampling_latent, audio_latent=encoded
    ).result[0]


def _snap_overlap(overlap_frames: int, finite_module: Any) -> int:
    requested = int(overlap_frames)
    if requested < 5:
        raise ValueError(
            "H3 Director Bridge: continuation overlap needs at least 5 frames "
            "(canonical H3 values are 5, 22, 39, 56, ...)."
        )
    validator = getattr(finite_module, "_valid_guide_frames", None)
    snapped = int(validator(requested)) if callable(validator) else requested
    if snapped < 5:
        raise ValueError(
            "H3 Director Bridge: overlap_frames=%d snaps to %d, which is below the "
            "5-frame minimum for latent continuation." % (requested, snapped)
        )
    return snapped


class MiniMaxH3BranchShotSampler:
    """Encode, continue and sample one Material Planner shot.

    Parent selection still lives in PrefixStream's Clip Bin Tree Picker.  A
    non-empty ``context_latent`` means "continue from this parent"; ``None``
    means a fresh root/scene-cut shot.  The continuation and sampling stage is
    Timeline Director's own Drift-Control path, including its Tela handoff and
    SelfLift two-pass sampler.
    """

    CATEGORY = "MiniMaxH3/DirectorBridge"
    FUNCTION = "sample"
    RETURN_TYPES = ("LATENT", "STRING", "STRING")
    RETURN_NAMES = ("sampled_latent", "resolved_prompt", "status")

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "model": ("MODEL",),
                "clip": ("CLIP",),
                "vae": ("VAE",),
                "audio_vae": ("VAE",),
                "plan": (AnyType("*"), {"forceInput": True}),
                "sampler": ("SAMPLER",),
                "sigmas": ("SIGMAS",),
                "seed": (
                    "INT",
                    {
                        "default": 0,
                        "min": 0,
                        "max": 0xFFFFFFFFFFFFFFFF,
                        "control_after_generate": True,
                    },
                ),
            },
            "optional": {
                "context_latent": (
                    "LATENT",
                    {
                        "forceInput": True,
                        "tooltip": (
                            "Connect PrefixStream Clip Bin Tree Picker's 'latent' output. "
                            "Empty means fresh root / Scene Cut."
                        ),
                    },
                ),
                "overlap_frames": (
                    "INT",
                    {
                        "default": 39,
                        "min": 5,
                        "max": 192,
                        "step": 1,
                        "tooltip": (
                            "Carry-over prefix when a parent is connected. Snaps to H3's "
                            "17k+5 grid. Ignored for roots / Scene Cut / Independent Root."
                        ),
                    },
                ),
                "continue_audio_latent": ("BOOLEAN", {"default": True}),
                "ref_image_size": (["match", "max"], {"default": "match"}),
                "prompt_override": (
                    "STRING",
                    {
                        "default": "",
                        "multiline": True,
                        "tooltip": (
                            "Leave blank to use the selected Material Planner segment prompt "
                            "or Global Prompt automatically."
                        ),
                    },
                ),
            },
        }

    def sample(
        self,
        model,
        clip,
        vae,
        audio_vae,
        plan,
        sampler,
        sigmas,
        seed,
        context_latent=None,
        overlap_frames=39,
        continue_audio_latent=True,
        ref_image_size="match",
        prompt_override="",
    ):
        root, plan_module, finite_module = _load_director_modules()
        selected_plan, extracted_prompt = select_plan_and_prompt(
            plan, plan_module, finite_module
        )
        prompt = (prompt_override or "").strip() or extracted_prompt
        if not prompt:
            raise ValueError(
                "H3 Director Bridge: the selected shot has no prompt. Enter a Global Prompt "
                "or a per-segment prompt in Material Planner, or fill prompt_override."
            )

        fixed_audio_policy, _locked_audio_asset = _fixed_audio_policy(selected_plan, finite_module)
        effective_continue_audio = bool(continue_audio_latent) and fixed_audio_policy is None

        positive, target_latent, _video_audio, _standalone_audio = (
            plan_module._encode_timeline_plan(
                selected_plan, clip, vae, audio_vae, prompt, ref_image_size
            )
        )

        has_parent = context_latent is not None
        if has_parent:
            overlap = _snap_overlap(overlap_frames, finite_module)
            virtual_iteration = 1
            previous_latent = context_latent
        else:
            overlap = 0
            virtual_iteration = 0
            previous_latent = None

        continuation = root.MiniMaxH3FiniteLatentContinuation.execute(
            positive=positive,
            target_latent=target_latent,
            iteration=virtual_iteration,
            overlap_frames=overlap,
            continue_audio_latent=effective_continue_audio,
            model=model,
            sigmas=sigmas,
            previous_latent=previous_latent,
            previous_images=None,
            vae=vae,
            audio_vae=audio_vae,
        ).result
        sampling_positive, sampling_latent, actual_overlap, sampling_model = continuation[:4]
        if fixed_audio_policy is not None:
            sampling_latent = _apply_fixed_audio(
                root,
                sampling_latent,
                selected_plan,
                fixed_audio_policy,
                audio_vae,
            )

        timeline = selected_plan.get("timeline") or {}
        use_two_pass = bool(timeline.get("secondPass"))
        if use_two_pass:
            steps = int(finite_module.drift_control_step_count(sigmas))
            settings = finite_module._selflift_settings(
                steps,
                str(timeline.get("secondPassModel") or ""),
                timeline.get("secondPassHighSteps"),
            )
            selflift_sampler_cls = _resolve_selflift_sampler(root)
            sampled = selflift_sampler_cls().sample(
                model=sampling_model,
                positive=sampling_positive,
                negative=sampling_positive,
                vae=vae,
                latent_image=sampling_latent,
                sampler=sampler,
                sigmas=sigmas,
                seed=int(seed),
                cfg=1.0,
                **settings,
            )[0]
            backend = "SelfLift two-stage (Tela when eligible)"
        else:
            tela_ready = bool(
                finite_module.can_use_tela_single_stage(sampling_model, sampler, sigmas)
            )
            sampled = root.MiniMaxH3InternalSampler.execute(
                model=sampling_model,
                positive=sampling_positive,
                latent_image=sampling_latent,
                sampler=sampler,
                sigmas=sigmas,
                seed=int(seed),
            ).result[0]
            backend = (
                "Tela single-stage" if tela_ready else "ComfyUI native single-stage"
            )

        output = dict(sampled)
        if has_parent:
            output["minimax_prefix_frames"] = int(actual_overlap)
            # Keep the selected path explicit for PrefixStream's overlap helpers.
            output["h3_bridge_parent_overlap_frames"] = int(actual_overlap)
        else:
            output["minimax_prefix_frames"] = 0
            output.pop("h3_bridge_parent_overlap_frames", None)

        mode = "continued" if has_parent else "fresh-root"
        status = (
            "mode=%s | backend=%s | requested_overlap=%d | actual_overlap=%d | "
            "prefix_frames=%d | audio_policy=%s"
            % (
                mode,
                backend,
                int(overlap_frames) if has_parent else 0,
                int(actual_overlap) if has_parent else 0,
                int(output["minimax_prefix_frames"]),
                fixed_audio_policy or "continue/soft",
            )
        )
        LOGGER.info("[H3 Director Bridge] %s", status)
        return (output, prompt, status)


NODE_CLASS_MAPPINGS = {
    "MiniMaxH3BranchShotSampler": MiniMaxH3BranchShotSampler,
}

NODE_DISPLAY_NAME_MAPPINGS = {
    "MiniMaxH3BranchShotSampler": "MiniMax H3 Branch Shot Sampler (Director x Clip Bin)",
}
