"""Independent shot planner backend for the Director x Clip Bin bridge (v0.3).

State v2 separates the project-wide asset library from each independent shot:

    assets: {images, audios, videos}          # uploaded once, reusable
    shots:  [{
        prompt / timing / resolution / second pass,
        image_ids: [...], audio_ids: [...],   # ordered per-shot references
        video_placements: [{asset_id, start, trim_start, duration, ...}]
    }]

Legacy v1 cards (per-shot ``images``/``audios``/``video_clips``) are migrated
automatically, so already-tested MVP/EP3 Shot Planner workflows keep opening.
"""

from __future__ import annotations

import copy
import datetime as _dt
import json
import logging
import math
import os
import tempfile
from typing import Any, Dict, Tuple

LOGGER = logging.getLogger("H3ShotPlanner")
FPS = 24
MIN_FRAMES = 5

ASPECT_RATIOS = {
    "1:1 (Square)": (1, 1),
    "2:3 (Portrait Photo)": (2, 3),
    "3:2 (Photo)": (3, 2),
    "3:4 (Portrait Standard)": (3, 4),
    "4:3 (Standard)": (4, 3),
    "9:16 (Portrait Widescreen)": (9, 16),
    "16:9 (Widescreen)": (16, 9),
    "21:9 (Ultrawide)": (21, 9),
}


def aligned_h3_frames(seconds: Any) -> int:
    try:
        value = float(seconds)
    except (TypeError, ValueError) as exc:
        raise ValueError("Shot Planner: generation_seconds must be a number") from exc
    if value <= 0:
        raise ValueError("Shot Planner: generation_seconds must be positive")
    requested = max(MIN_FRAMES / FPS, value) * FPS
    n = max(0, round((requested - MIN_FRAMES) / 17.0))
    return int(MIN_FRAMES + 17 * n)


def resolution_from_preset(aspect_ratio: str, megapixels: Any, multiple: Any) -> Tuple[int, int]:
    """Match ComfyUI comfy_extras.nodes_resolution.ResolutionSelector."""

    label = str(aspect_ratio or "16:9 (Widescreen)")
    if label not in ASPECT_RATIOS:
        raise ValueError(f"Shot Planner: unsupported aspect ratio {label!r}")
    mp = min(16.0, max(0.1, float(megapixels)))
    mult = max(8, min(128, int(round(float(multiple) / 4.0)) * 4))
    w_ratio, h_ratio = ASPECT_RATIOS[label]
    total_pixels = mp * 1024.0 * 1024.0
    scale = math.sqrt(total_pixels / (w_ratio * h_ratio))
    width = round(w_ratio * scale / mult) * mult
    height = round(h_ratio * scale / mult) * mult
    return int(width), int(height)


def _uid(prefix: str) -> str:
    import uuid

    return f"{prefix}_{uuid.uuid4().hex[:12]}"


def default_state() -> Dict[str, Any]:
    shot_id = _uid("shot")
    return {
        "version": 2,
        "active_shot_id": shot_id,
        "assets": {"images": [], "audios": [], "videos": []},
        "shots": [
            {
                "id": shot_id,
                "name": "G01",
                "prompt": "",
                "width": 1376,
                "height": 768,
                "generation_seconds": 5.0,
                "resolution_mode": "preset",
                "aspect_ratio": "16:9 (Widescreen)",
                "megapixels": 1.0,
                "multiple": 32,
                "second_pass": False,
                "second_pass_model": "",
                "second_pass_high_steps": 4,
                "video_audio_enabled": True,
                "image_ids": [],
                "audio_ids": [],
                "audio_modes": {},
                "video_placements": [],
            }
        ],
    }


def _norm_asset_image(item: Any, idx: int) -> Dict[str, Any] | None:
    if not isinstance(item, dict) or not item.get("file"):
        return None
    return {
        "id": str(item.get("id") or f"img_{idx + 1}"),
        "file": str(item["file"]).replace("\\", "/"),
        "name": str(item.get("name") or os.path.basename(str(item["file"]))),
        "width": int(item.get("width") or 0),
        "height": int(item.get("height") or 0),
    }


def _norm_asset_audio(item: Any, idx: int) -> Dict[str, Any] | None:
    if not isinstance(item, dict) or not item.get("file"):
        return None
    return {
        "id": str(item.get("id") or f"aud_{idx + 1}"),
        "file": str(item["file"]).replace("\\", "/"),
        "name": str(item.get("name") or os.path.basename(str(item["file"]))),
        "duration": float(item.get("duration") or 0.0),
    }


def _norm_asset_video(item: Any, idx: int) -> Dict[str, Any] | None:
    if not isinstance(item, dict) or not item.get("file"):
        return None
    return {
        "id": str(item.get("id") or f"vid_{idx + 1}"),
        "file": str(item["file"]).replace("\\", "/"),
        "name": str(item.get("name") or os.path.basename(str(item["file"]))),
        "duration": float(item.get("duration") or item.get("sourceDuration") or 0.0),
        "hasAudio": bool(item.get("hasAudio", False)),
        "width": int(item.get("width") or 0),
        "height": int(item.get("height") or 0),
    }


def _add_unique(target: list, asset: Dict[str, Any], kind: str) -> str:
    existing = next((a for a in target if a["id"] == asset["id"]), None)
    if existing is None:
        target.append(asset)
        return asset["id"]
    if os.path.normcase(existing["file"]) == os.path.normcase(asset["file"]):
        return existing["id"]
    new_id = _uid(kind + "_dup")
    asset = dict(asset)
    asset["id"] = new_id
    target.append(asset)
    return new_id


def _normalize_placement(
    item: Any, idx: int, assets_by_id: Dict[str, Dict[str, Any]], target_seconds: float
) -> Dict[str, Any] | None:
    if not isinstance(item, dict):
        return None
    asset_id = str(item.get("asset_id") or item.get("assetId") or "")
    asset = assets_by_id.get(asset_id)
    if asset is None:
        return None
    max_source = float(asset.get("duration") or 0.0)
    trim = max(0.0, float(item.get("trim_start", item.get("trimStart", 0.0)) or 0.0))
    if max_source > 0:
        trim = min(trim, max(0.0, max_source - 1.0 / FPS))
    available = max(1.0 / FPS, (max_source - trim) if max_source > 0 else 1e9)
    duration = max(1.0 / FPS, min(float(item.get("duration") or available), available))
    start = max(0.0, float(item.get("start") or 0.0))
    if target_seconds > 0:
        start = min(start, max(0.0, target_seconds - 1.0 / FPS))
        duration = min(duration, max(1.0 / FPS, target_seconds - start))
    mode = str(item.get("reference_mode", item.get("referenceMode", "edit")) or "edit")
    if mode not in {"guide", "edit", "boundary"}:
        mode = "edit"
    return {
        "id": str(item.get("id") or f"place_{idx + 1}"),
        "asset_id": asset_id,
        "start": start,
        "trim_start": trim,
        "duration": duration,
        "reference_mode": mode,
        "reference_width": int(item.get("reference_width", item.get("referenceWidth", 0)) or 0),
        "reference_height": int(item.get("reference_height", item.get("referenceHeight", 0)) or 0),
        "has_audio": bool(item.get("has_audio", item.get("hasAudio", asset.get("hasAudio", False)))),
    }


def normalize_state(raw: Any) -> Dict[str, Any]:
    if isinstance(raw, str):
        text = raw.strip()
        if not text:
            return default_state()
        try:
            raw = json.loads(text)
        except json.JSONDecodeError as exc:
            raise ValueError(f"Shot Planner: invalid planner_state JSON: {exc}") from exc
    if not isinstance(raw, dict):
        raise ValueError("Shot Planner: planner_state must be a JSON object")
    state = copy.deepcopy(raw)
    assets_raw = state.get("assets") if isinstance(state.get("assets"), dict) else {}
    assets: Dict[str, list] = {"images": [], "audios": [], "videos": []}
    for kind, fn in (
        ("images", _norm_asset_image),
        ("audios", _norm_asset_audio),
        ("videos", _norm_asset_video),
    ):
        for idx, item in enumerate(assets_raw.get(kind) or []):
            normalized = fn(item, idx)
            if normalized is not None:
                _add_unique(assets[kind], normalized, kind[:-1])

    shots_raw = state.get("shots")
    if not isinstance(shots_raw, list) or not shots_raw:
        state = default_state()
        shots_raw = state["shots"]

    cleaned = []
    for index, shot in enumerate(shots_raw):
        if not isinstance(shot, dict):
            continue
        item = copy.deepcopy(shot)
        item.setdefault("id", _uid("shot"))
        item.setdefault("name", f"G{index + 1:02d}")
        item.setdefault("prompt", "")
        item.setdefault("width", 1376)
        item.setdefault("height", 768)
        item.setdefault("generation_seconds", 5.0)
        item.setdefault("resolution_mode", "custom")
        item.setdefault("aspect_ratio", "16:9 (Widescreen)")
        item.setdefault("megapixels", 1.0)
        item.setdefault("multiple", 32)
        item.setdefault("second_pass", False)
        item.setdefault("second_pass_model", "")
        item.setdefault("second_pass_high_steps", 4)
        item.setdefault("video_audio_enabled", True)
        if not isinstance(item.get("audio_modes"), dict):
            item["audio_modes"] = {}
        target_seconds = aligned_h3_frames(item.get("generation_seconds", 5.0)) / float(FPS)

        if not isinstance(item.get("image_ids"), list):
            migrated = []
            for aidx, asset in enumerate(item.get("images") or []):
                norm = _norm_asset_image(asset, aidx)
                if norm is not None:
                    migrated.append(_add_unique(assets["images"], norm, "image"))
            item["image_ids"] = migrated
        if not isinstance(item.get("audio_ids"), list):
            migrated = []
            modes = item.get("audio_modes", {})
            for aidx, asset in enumerate(item.get("audios") or []):
                norm = _norm_asset_audio(asset, aidx)
                if norm is not None:
                    asset_id = _add_unique(assets["audios"], norm, "audio")
                    migrated.append(asset_id)
                    if asset_id not in modes:
                        modes[asset_id] = "locked" if str(asset.get("audioMode") or "reference") == "locked" else "reference"
            item["audio_ids"] = migrated
            item["audio_modes"] = modes
        if not isinstance(item.get("video_placements"), list):
            migrated = []
            for cidx, clip in enumerate(item.get("video_clips") or []):
                if not isinstance(clip, dict) or not clip.get("file"):
                    continue
                asset = _norm_asset_video(clip, cidx)
                if asset is None:
                    continue
                asset["duration"] = float(clip.get("sourceDuration") or clip.get("duration") or 0)
                asset["hasAudio"] = bool(clip.get("hasAudio", False))
                asset_id = _add_unique(assets["videos"], asset, "video")
                migrated.append(
                    {
                        "id": str(clip.get("id") or _uid("place")),
                        "asset_id": asset_id,
                        "start": float(clip.get("start") or 0),
                        "trim_start": float(clip.get("trimStart") or 0),
                        "duration": float(clip.get("duration") or asset["duration"] or 5),
                        "reference_mode": clip.get("referenceMode") or "edit",
                        "reference_width": int(clip.get("referenceWidth") or 0),
                        "reference_height": int(clip.get("referenceHeight") or 0),
                        "has_audio": bool(clip.get("hasAudio", asset["hasAudio"])),
                    }
                )
            item["video_placements"] = migrated

        item.pop("images", None)
        item.pop("audios", None)
        item.pop("video_clips", None)
        cleaned.append(item)

    if not cleaned:
        return default_state()
    state["shots"] = cleaned
    state["assets"] = assets
    ids = {item["id"] for item in cleaned}
    if state.get("active_shot_id") not in ids:
        state["active_shot_id"] = cleaned[0]["id"]
    state["version"] = 2
    return state


def active_shot(state: Any) -> Tuple[Dict[str, Any], Dict[str, Any]]:
    data = normalize_state(state)
    active_id = data.get("active_shot_id")
    for shot in data["shots"]:
        if shot.get("id") == active_id:
            return shot, data
    return data["shots"][0], data


def _shot_references(shot: Dict[str, Any], state: Dict[str, Any]):
    assets = state["assets"]
    by_img = {a["id"]: a for a in assets["images"]}
    by_aud = {a["id"]: a for a in assets["audios"]}
    by_vid = {a["id"]: a for a in assets["videos"]}
    images = []
    for asset_id in shot.get("image_ids") or []:
        asset = by_img.get(str(asset_id))
        if asset:
            images.append(copy.deepcopy(asset))
    audios = []
    for asset_id in shot.get("audio_ids") or []:
        asset = by_aud.get(str(asset_id))
        if asset:
            audio = copy.deepcopy(asset)
            audio["trimStart"] = 0.0
            audio["audioMode"] = (
                "locked"
                if str((shot.get("audio_modes") or {}).get(str(asset_id)) or "reference") == "locked"
                else "reference"
            )
            audios.append(audio)

    target_seconds = aligned_h3_frames(shot.get("generation_seconds", 5.0)) / float(FPS)
    placements = []
    for idx, placement in enumerate(shot.get("video_placements") or []):
        normalized = _normalize_placement(placement, idx, by_vid, target_seconds)
        if normalized is not None:
            placements.append(normalized)
    placements.sort(key=lambda p: (p["start"], p["id"]))
    videos = []
    for placement in placements:
        asset = by_vid[placement["asset_id"]]
        videos.append(
            {
                "id": placement["id"],
                "file": asset["file"],
                "name": asset["name"],
                "start": placement["start"],
                "duration": placement["duration"],
                "trimStart": placement["trim_start"],
                "sourceDuration": float(asset.get("duration") or placement["trim_start"] + placement["duration"]),
                "hasAudio": bool(placement["has_audio"]),
                "referenceMode": placement["reference_mode"],
                "referenceWidth": placement["reference_width"],
                "referenceHeight": placement["reference_height"],
            }
        )
    return images, audios, videos


def build_shot_plan(state: Any) -> Tuple[Dict[str, Any], str, str, str]:
    shot, normalized = active_shot(state)
    prompt = str(shot.get("prompt") or "").strip()
    name = str(shot.get("name") or "Shot").strip() or "Shot"
    plan_id = str(shot.get("id") or "").strip()
    if not prompt:
        raise ValueError(
            f"Shot Planner: active shot '{name}' has no prompt. Write its prompt in the Shot Planner UI."
        )
    if not plan_id:
        raise ValueError("Shot Planner: active shot has no stable id")

    resolution_mode = str(shot.get("resolution_mode") or "custom").lower()
    if resolution_mode == "preset":
        width, height = resolution_from_preset(
            shot.get("aspect_ratio"), shot.get("megapixels", 1.0), shot.get("multiple", 32)
        )
    else:
        width = max(32, int(round(float(shot.get("width") or 1344) / 32.0)) * 32)
        height = max(32, int(round(float(shot.get("height") or 768) / 32.0)) * 32)
    length = aligned_h3_frames(shot.get("generation_seconds", 5.0))
    seconds = length / float(FPS)
    images, audios, videos = _shot_references(shot, normalized)
    timeline = {
        "version": 10,
        "fps": FPS,
        "globalPrompt": prompt,
        "secondPass": bool(shot.get("second_pass", False)),
        "secondPassModel": str(shot.get("second_pass_model") or ""),
        "secondPassHighSteps": int(shot.get("second_pass_high_steps") or 4),
        "selection": {"start": 0.0, "duration": seconds},
        "videoAudioEnabled": bool(shot.get("video_audio_enabled", True)),
        "videoClips": videos,
        "images": images,
        "audios": audios,
        "segmentConfig": {"count": 0, "activeIndex": 0, "mode": "timeline", "segments": []},
    }
    plan = {
        "type": "MINIMAX_H3_TIMELINE_PLAN",
        "version": 1,
        "timeline": timeline,
        "width": width,
        "height": height,
        "generation_seconds": seconds,
        "length": length,
        "prompt_index": None,
        "segment_count": 1,
        "bridge_plan_id": plan_id,
        "bridge_plan_name": name,
    }
    return plan, plan_id, name, prompt


class MiniMaxH3ShotPlanner:
    CATEGORY = "MiniMaxH3/DirectorBridge"
    FUNCTION = "plan"
    RETURN_TYPES = ("MINIMAX_H3_TIMELINE_PLAN", "STRING", "STRING", "STRING")
    RETURN_NAMES = ("plan", "plan_id", "plan_name", "resolved_prompt")

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "planner_state": (
                    "STRING",
                    {
                        "default": "",
                        "multiline": True,
                        "tooltip": "Serialized independent shot cards + shared asset library.",
                    },
                ),
            }
        }

    def plan(self, planner_state=""):
        plan, plan_id, plan_name, prompt = build_shot_plan(planner_state)
        LOGGER.info(
            "[H3 Shot Planner] emit plan id=%s name=%s frames=%d size=%dx%d refs=%d/%d/%d second_pass=%s",
            plan_id,
            plan_name,
            plan["length"],
            plan["width"],
            plan["height"],
            len(plan["timeline"]["images"]),
            len(plan["timeline"]["audios"]),
            len(plan["timeline"]["videoClips"]),
            plan["timeline"]["secondPass"],
        )
        return plan, plan_id, plan_name, prompt


def _atomic_json_write(path: str, data: Any) -> None:
    directory = os.path.dirname(path)
    os.makedirs(directory, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=".h3sp_", suffix=".json", dir=directory)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(data, handle, ensure_ascii=False, indent=2)
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            try:
                os.remove(tmp)
            except OSError:
                pass


def tag_clip_with_plan(
    clip_id: str, bin_path: str, plan_id: str, plan_name: str
) -> Dict[str, Any]:
    if not clip_id or not str(clip_id).strip():
        raise ValueError("Clip Plan Tagger: clip_id is empty")
    if not plan_id or not str(plan_id).strip():
        return {"tagged": False, "reason": "empty plan_id"}
    clip_dir = os.path.realpath(str(bin_path or ""))
    if not os.path.isdir(clip_dir):
        raise FileNotFoundError(f"Clip Plan Tagger: clip directory not found: {clip_dir}")
    project_dir = os.path.dirname(clip_dir)
    meta_path = os.path.join(clip_dir, "meta.json")
    if not os.path.isfile(meta_path):
        raise FileNotFoundError(f"Clip Plan Tagger: meta.json not found in {clip_dir}")
    with open(meta_path, "r", encoding="utf-8") as handle:
        meta = json.load(handle)
    stamp = _dt.datetime.now(_dt.timezone.utc).isoformat(timespec="seconds")
    meta["source_plan_id"] = str(plan_id).strip()
    meta["source_plan_name"] = str(plan_name or "").strip()
    meta["linked_to_plan_at"] = stamp
    _atomic_json_write(meta_path, meta)

    index_path = os.path.join(project_dir, ".bin_index.json")
    updated_index = False
    if os.path.isfile(index_path):
        try:
            with open(index_path, "r", encoding="utf-8") as handle:
                index = json.load(handle)
            for entry in index.get("clips", []):
                if entry.get("clip_id") == clip_id:
                    entry["source_plan_id"] = meta["source_plan_id"]
                    entry["source_plan_name"] = meta["source_plan_name"]
                    entry["linked_to_plan_at"] = stamp
                    updated_index = True
            if updated_index:
                _atomic_json_write(index_path, index)
        except Exception as exc:
            LOGGER.warning("[H3 Shot Planner] clip tagged but index update failed: %s", exc)
    LOGGER.info(
        "[H3 Shot Planner] tagged clip=%s with plan=%s (%s) index=%s",
        clip_id,
        plan_id,
        plan_name,
        updated_index,
    )
    return {
        "tagged": True,
        "clip_id": clip_id,
        "plan_id": meta["source_plan_id"],
        "plan_name": meta["source_plan_name"],
        "index_updated": updated_index,
        "project_dir": project_dir,
    }


class MiniMaxH3ClipPlanTagger:
    CATEGORY = "MiniMaxH3/DirectorBridge"
    FUNCTION = "tag"
    OUTPUT_NODE = True
    RETURN_TYPES = ("STRING",)
    RETURN_NAMES = ("clip_id",)

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "clip_id": ("STRING", {"forceInput": True}),
                "bin_path": ("STRING", {"forceInput": True}),
                "plan_id": ("STRING", {"forceInput": True}),
                "plan_name": ("STRING", {"forceInput": True}),
            }
        }

    def tag(self, clip_id, bin_path, plan_id, plan_name):
        tag_clip_with_plan(clip_id, bin_path, plan_id, plan_name)
        return (clip_id,)


NODE_CLASS_MAPPINGS = {
    "MiniMaxH3ShotPlanner": MiniMaxH3ShotPlanner,
    "MiniMaxH3ClipPlanTagger": MiniMaxH3ClipPlanTagger,
}

NODE_DISPLAY_NAME_MAPPINGS = {
    "MiniMaxH3ShotPlanner": "MiniMax H3 Shot Planner (Independent Shots)",
    "MiniMaxH3ClipPlanTagger": "MiniMax H3 Clip Plan Tagger",
}
