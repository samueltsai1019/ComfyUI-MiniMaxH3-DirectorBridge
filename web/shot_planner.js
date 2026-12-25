import { app } from "/scripts/app.js";
import { api } from "/scripts/api.js";

const EXT_NAME = "MiniMaxH3.ShotPlanner";
const NODE_TYPE = "MiniMaxH3ShotPlanner";
const UPLOAD_SUBFOLDER = "h3_shot_planner";
const PANEL_HEIGHT = 1000;
const FPS = 24;
const MIN_VIDEO_SECONDS = 1 / FPS;
const ASPECT_RATIOS = {
  "1:1 (Square)": [1, 1],
  "2:3 (Portrait Photo)": [2, 3],
  "3:2 (Photo)": [3, 2],
  "3:4 (Portrait Standard)": [3, 4],
  "4:3 (Standard)": [4, 3],
  "9:16 (Portrait Widescreen)": [9, 16],
  "16:9 (Widescreen)": [16, 9],
  "21:9 (Ultrawide)": [21, 9],
};
const LIB_KINDS = ["images", "audios", "videos"];
const LIB_LABELS = { images: "參考圖片", audios: "參考音訊", videos: "參考影片" };
const LIB_UPLOAD_KIND = { images: "image", audios: "audio", videos: "video" };
const UPLOAD_KIND_TO_LIB = { image: "images", audio: "audios", video: "videos" };

function installCss() {
  if (document.getElementById("h3sp-style")) return;
  const link = document.createElement("link");
  link.id = "h3sp-style";
  link.rel = "stylesheet";
  link.href = new URL("./shot_planner.css", import.meta.url).href;
  document.head.appendChild(link);
}

function uid(prefix = "asset") {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function esc(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function clamp(value, lo, hi) {
  return Math.min(hi, Math.max(lo, value));
}

function snapFrame(seconds) {
  return Math.round(Number(seconds || 0) * FPS) / FPS;
}

function alignFrames(seconds) {
  const value = Number(seconds);
  if (!Number.isFinite(value) || value <= 0) return 5;
  const requested = Math.max(MIN_VIDEO_SECONDS, value) * FPS;
  const n = Math.max(0, Math.round((requested - 5) / 17));
  return 5 + 17 * n;
}

function targetSeconds(shot) {
  return alignFrames(shot.generation_seconds) / FPS;
}

function pyRound(value) {
  const floor = Math.floor(value);
  const frac = value - floor;
  if (Math.abs(frac - 0.5) < 1e-9) return floor % 2 === 0 ? floor : floor + 1;
  return Math.round(value);
}

function resolutionFromPreset(aspectRatio, megapixels, multiple) {
  const key = ASPECT_RATIOS[aspectRatio] ? aspectRatio : "16:9 (Widescreen)";
  const [wr, hr] = ASPECT_RATIOS[key];
  const mp = clamp(Number(megapixels) || 1, 0.1, 16);
  const mult = clamp(pyRound((Number(multiple) || 32) / 4) * 4, 8, 128);
  const totalPixels = mp * 1024 * 1024;
  const scale = Math.sqrt(totalPixels / (wr * hr));
  const width = pyRound((wr * scale) / mult) * mult;
  const height = pyRound((hr * scale) / mult) * mult;
  return { width, height, megapixels: (width * height) / (1024 * 1024), multiple: mult };
}

function applyPresetResolution(shot) {
  const res = resolutionFromPreset(shot.aspect_ratio, shot.megapixels, shot.multiple);
  shot.width = res.width;
  shot.height = res.height;
  shot.multiple = res.multiple;
  return res;
}

function normalizeLibraryAsset(kind, raw) {
  if (!raw || typeof raw !== "object" || !raw.file) return null;
  const base = { id: String(raw.id || uid(kind.slice(0, -1))), file: String(raw.file).replace(/\\/g, "/"), name: String(raw.name || String(raw.file).split("/").pop()) };
  if (kind === "images") return { ...base, width: Number(raw.width) || 0, height: Number(raw.height) || 0 };
  if (kind === "audios") return { ...base, duration: Number(raw.duration) || 0 };
  return {
    ...base,
    duration: Number(raw.duration || raw.sourceDuration) || 0,
    hasAudio: Boolean(raw.hasAudio),
    width: Number(raw.width) || 0,
    height: Number(raw.height) || 0,
  };
}

function ensureLibraryAsset(library, kind, raw) {
  const asset = normalizeLibraryAsset(kind, raw);
  if (!asset) return null;
  const list = library[kind];
  let existing = list.find((a) => a.id === asset.id && a.file === asset.file);
  if (!existing) existing = list.find((a) => a.file === asset.file);
  if (existing) return existing.id;
  if (list.some((a) => a.id === asset.id)) asset.id = uid(kind.slice(0, -1) + "_dup");
  list.push(asset);
  return asset.id;
}

function normalizeState(raw) {
  let data = raw;
  if (typeof raw === "string") {
    try {
      data = raw.trim() ? JSON.parse(raw) : null;
    } catch {
      data = null;
    }
  }
  if (!data || !Array.isArray(data.shots) || data.shots.length === 0) {
    const id = uid("shot");
    return {
      version: 2,
      active_shot_id: id,
      assets: { images: [], audios: [], videos: [] },
      shots: [
        {
          id, name: "G01", prompt: "", width: 1376, height: 768, generation_seconds: 5,
          resolution_mode: "preset", aspect_ratio: "16:9 (Widescreen)", megapixels: 1,
          multiple: 32, second_pass: false, second_pass_model: "", second_pass_high_steps: 4,
          video_audio_enabled: true, image_ids: [], audio_ids: [], video_placements: [],
          audio_modes: {},
        },
      ],
    };
  }
  const library = { images: [], audios: [], videos: [] };
  const rawAssets = data.assets && typeof data.assets === "object" ? data.assets : {};
  for (const kind of LIB_KINDS) {
    for (const item of Array.isArray(rawAssets[kind]) ? rawAssets[kind] : []) {
      ensureLibraryAsset(library, kind, item);
    }
  }
  for (const shot of data.shots) {
    shot.id ||= uid("shot");
    shot.name ||= "Shot";
    shot.prompt ??= "";
    shot.width = Number(shot.width) || 1344;
    shot.height = Number(shot.height) || 768;
    shot.generation_seconds = Number(shot.generation_seconds) || 5;
    shot.resolution_mode ||= "custom";
    shot.aspect_ratio ||= "16:9 (Widescreen)";
    shot.megapixels = Number(shot.megapixels) || 1;
    shot.multiple = Number(shot.multiple) || 32;
    shot.second_pass = Boolean(shot.second_pass);
    shot.second_pass_model ??= "";
    shot.second_pass_high_steps = Number(shot.second_pass_high_steps) || 4;
    shot.video_audio_enabled ??= true;
    if (!shot.audio_modes || typeof shot.audio_modes !== "object") shot.audio_modes = {};

    if (!Array.isArray(shot.image_ids)) {
      shot.image_ids = (Array.isArray(shot.images) ? shot.images : [])
        .map((img) => ensureLibraryAsset(library, "images", img))
        .filter(Boolean);
    }
    if (!Array.isArray(shot.audio_ids)) {
      const migrated = [];
      for (const aud of Array.isArray(shot.audios) ? shot.audios : []) {
        const assetId = ensureLibraryAsset(library, "audios", aud);
        if (!assetId) continue;
        migrated.push(assetId);
        if (!(assetId in shot.audio_modes)) shot.audio_modes[assetId] = aud.audioMode === "locked" ? "locked" : "reference";
      }
      shot.audio_ids = migrated;
    }
    if (!Array.isArray(shot.video_placements)) {
      shot.video_placements = [];
      for (const clip of Array.isArray(shot.video_clips) ? shot.video_clips : []) {
        if (!clip?.file) continue;
        const assetId = ensureLibraryAsset(library, "videos", {
          ...clip,
          duration: clip.sourceDuration || clip.duration || 0,
          hasAudio: Boolean(clip.hasAudio),
        });
        if (!assetId) continue;
        shot.video_placements.push({
          id: clip.id || uid("place"),
          asset_id: assetId,
          start: Number(clip.start) || 0,
          trim_start: Number(clip.trimStart) || 0,
          duration: Number(clip.duration) || 5,
          reference_mode: clip.referenceMode || "edit",
          reference_width: Number(clip.referenceWidth) || 0,
          reference_height: Number(clip.referenceHeight) || 0,
          has_audio: clip.hasAudio !== false,
        });
      }
    }
    delete shot.images;
    delete shot.audios;
    delete shot.video_clips;
    if (shot.resolution_mode === "preset") applyPresetResolution(shot);
  }
  data.assets = library;
  data.version = 2;
  if (!data.shots.some((s) => s.id === data.active_shot_id)) data.active_shot_id = data.shots[0].id;
  return data;
}

function nextShotName(shots) {
  const used = new Set(shots.map((s) => String(s.name || "").toUpperCase()));
  for (let i = 1; i < 10000; i++) {
    const name = `G${String(i).padStart(2, "0")}`;
    if (!used.has(name)) return name;
  }
  return `G${String(shots.length + 1).padStart(2, "0")}`;
}

function assetUrl(file) {
  const norm = String(file || "").replace(/\\/g, "/");
  const slash = norm.lastIndexOf("/");
  const subfolder = slash >= 0 ? norm.slice(0, slash) : "";
  const filename = slash >= 0 ? norm.slice(slash + 1) : norm;
  const query = `filename=${encodeURIComponent(filename)}&subfolder=${encodeURIComponent(subfolder)}&type=input`;
  return typeof api.apiURL === "function" ? api.apiURL(`/view?${query}`) : `/view?${query}`;
}

function uploadedRelativePath(payload) {
  const name = String(payload?.name || "").replace(/[\\/]+/g, "_");
  const subfolder = String(payload?.subfolder || "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (!name) throw new Error("ComfyUI 沒有回傳上傳後的檔名");
  return subfolder ? `${subfolder}/${name}` : name;
}

class ShotPlannerUI {
  constructor(node, root, stateWidget) {
    this.node = node;
    this.root = root;
    this.stateWidget = stateWidget;
    this.state = normalizeState(stateWidget?.value);
    this.libraryTab = "images";
    this.statusText = "";
    this.statusKind = "";
    this.uploading = false;
    this.pendingUploadAutoAssign = false;
    this.pendingUploadDropTime = null;
    this.dragAsset = null;
    this.timelineDrag = null;
    this.selectedPlacementId = null;
    this.videoPreviewCache = new Map();
    this.previewLoading = new Set();
    this.linkState = { parentPlanId: "", parentPlanName: "", parentClipId: "", counts: {}, carryFrames: 0 };
    this.lastStatusKey = "";
    this.root.className = "h3sp";
    this.root.innerHTML = `
      <div class="h3sp-header">
        <div class="h3sp-title">🎬 MiniMax H3 Shot Planner<span class="h3sp-sub">獨立鏡頭企劃台 v0.3</span></div>
        <div class="h3sp-linkinfo"></div>
        <button class="h3sp-btn primary" data-act="new-shot">＋ 新增鏡頭企劃</button>
      </div>
      <div class="h3sp-body">
        <aside class="h3sp-sidebar">
          <div class="h3sp-sidehead"><span>鏡頭企劃卡 <span data-role="shot-count"></span></span><button class="h3sp-btn small primary" data-act="new-shot" title="新增獨立鏡頭企劃卡">＋ 新增</button></div>
          <div class="h3sp-cards" data-role="cards"></div>
        </aside>
        <section class="h3sp-editor" data-role="editor"></section>
      </div>
      <div class="h3sp-status"><span data-role="status">就緒</span><span class="spacer"></span><span class="h3sp-drop-hint">可拖放檔案到素材庫；圖片／音訊／影片皆可被多張企劃卡重複引用</span></div>
      <input type="file" data-upload="image" accept="image/*" multiple hidden>
      <input type="file" data-upload="audio" accept="audio/*" multiple hidden>
      <input type="file" data-upload="video" accept="video/*" multiple hidden>
    `;
    this.cardsEl = root.querySelector('[data-role="cards"]');
    this.editorEl = root.querySelector('[data-role="editor"]');
    this.statusEl = root.querySelector('[data-role="status"]');
    this.linkEl = root.querySelector(".h3sp-linkinfo");
    this.onDocPointerMove = (e) => this.onTimelinePointerMove(e);
    this.onDocPointerUp = (e) => this.onTimelinePointerUp(e);
    document.addEventListener("pointermove", this.onDocPointerMove);
    document.addEventListener("pointerup", this.onDocPointerUp);
    document.addEventListener("pointercancel", this.onDocPointerUp);
    this.bind();
    this.render();
    this.syncState(false);
    this.refreshLinks();
    this.pollTimer = setInterval(() => this.refreshLinks(), 1200);
  }

  get activeShot() {
    return this.state.shots.find((s) => s.id === this.state.active_shot_id) || this.state.shots[0];
  }

  get library() {
    return this.state.assets;
  }

  asset(kind, id) {
    return (this.library[kind] || []).find((a) => a.id === id);
  }

  shotImages(shot = this.activeShot) {
    return (shot.image_ids || []).map((id) => this.asset("images", id)).filter(Boolean);
  }

  shotAudios(shot = this.activeShot) {
    return (shot.audio_ids || []).map((id) => this.asset("audios", id)).filter(Boolean);
  }

  sortedPlacements(shot = this.activeShot) {
    const list = [...(shot.video_placements || [])];
    list.sort((a, b) => (Number(a.start) - Number(b.start)) || String(a.id).localeCompare(String(b.id)));
    return list;
  }

  carrySeconds() {
    return this.linkState.parentClipId ? Math.max(0, Number(this.linkState.carryFrames || 0) / FPS) : 0;
  }

  setStatus(text, kind = "") {
    this.statusText = text;
    this.statusKind = kind;
    this.lastStatusKey = "";
    this.renderStatus();
  }

  renderStatus() {
    if (!this.statusEl) return;
    const key = `${this.statusKind}|${this.statusText}`;
    if (key === this.lastStatusKey) return;
    this.lastStatusKey = key;
    this.statusEl.className = this.statusKind;
    this.statusEl.textContent = this.statusText || "就緒";
  }

  syncState(dispatch = true) {
    this.state = normalizeState(this.state);
    if (this.stateWidget) this.stateWidget.value = JSON.stringify(this.state);
    this.node.properties ||= {};
    this.node.properties.shot_planner_active_id = this.activeShot.id;
    this.node.properties.shot_planner_active_name = this.activeShot.name;
    window.__h3ShotPlannerActive = {
      nodeId: String(this.node.id),
      planId: this.activeShot.id,
      planName: this.activeShot.name,
      timestamp: Date.now(),
    };
    this.node.setDirtyCanvas?.(true, true);
    if (dispatch) {
      window.dispatchEvent(new CustomEvent("h3-shot-planner-selected", {
        detail: { nodeId: String(this.node.id), planId: this.activeShot.id, planName: this.activeShot.name },
      }));
      this.refreshLinks();
    }
  }

  reload() {
    this.state = normalizeState(this.stateWidget?.value);
    this.selectedPlacementId = null;
    this.render();
    this.syncState(false);
    this.refreshLinks();
  }

  bind() {
    this.root.addEventListener("click", (e) => this.onClick(e));
    this.root.addEventListener("input", (e) => this.onInput(e));
    this.root.addEventListener("change", (e) => this.onChange(e));
    this.root.addEventListener("dragstart", (e) => this.onDragStart(e));
    this.root.addEventListener("dragover", (e) => this.onDragOver(e));
    this.root.addEventListener("dragleave", (e) => this.onDragLeave(e));
    this.root.addEventListener("drop", (e) => this.onDrop(e));
    this.root.addEventListener("dragend", () => this.clearDragMarks());
    this.root.addEventListener("pointerdown", (e) => this.onTimelinePointerDown(e));
    this.root.addEventListener("pointermove", (e) => this.onTimelineHoverMove(e));
    this.root.addEventListener("pointerleave", () => this.hideScrubPreview());
    for (const input of this.root.querySelectorAll("[data-upload]")) {
      input.addEventListener("change", async () => {
        const kind = input.dataset.upload;
        const files = Array.from(input.files || []);
        input.value = "";
        const autoAssign = this.pendingUploadAutoAssign;
        const dropTime = this.pendingUploadDropTime;
        this.pendingUploadAutoAssign = false;
        this.pendingUploadDropTime = null;
        for (let i = 0; i < files.length; i++) {
          await this.addFile(kind, files[i], autoAssign, i === 0 ? dropTime : null);
        }
      });
    }
  }

  onClick(event) {
    const target = event.target;
    const tab = target.closest?.("[data-lib-tab]");
    if (tab) {
      this.libraryTab = tab.dataset.libTab;
      this.render();
      return;
    }
    const shotCard = target.closest?.(".h3sp-card");
    if (shotCard?.dataset.shotId && !target.closest?.("button")) {
      if (shotCard.dataset.shotId !== this.state.active_shot_id) {
        this.state.active_shot_id = shotCard.dataset.shotId;
        this.selectedPlacementId = null;
        this.render();
        this.syncState(true);
      }
      return;
    }
    const button = target.closest?.("button");
    if (!button) {
      const row = target.closest?.("[data-select-placement]");
      if (row) {
        this.selectedPlacementId = row.dataset.selectPlacement;
        this.updateTimelineDOM();
      }
      return;
    }
    const act = button.dataset.act;
    if (act === "new-shot") return this.newShot();
    if (act === "dup-shot") return this.duplicateShot();
    if (act === "del-shot") return this.deleteShot();
    if (button.dataset.cardAct === "dup") return this.duplicateShot(button.dataset.shotId);
    if (button.dataset.cardAct === "del") return this.deleteShot(button.dataset.shotId);
    if (button.dataset.addLibKind) return this.addLibraryToShot(button.dataset.addLibKind, button.dataset.addLibId);
    if (button.dataset.removeLibKind) return this.removeLibraryAsset(button.dataset.removeLibKind, button.dataset.removeLibId);
    if (button.dataset.remove) {
      const [kind, id] = button.dataset.remove.split("|");
      return this.removeShotAsset(kind, id);
    }
    if (button.dataset.uploadKind) {
      this.pendingUploadAutoAssign = button.dataset.autoAssign === "1";
      this.root.querySelector(`[data-upload="${button.dataset.uploadKind}"]`).click();
      return;
    }
    if (button.dataset.selectPlacement) {
      this.selectedPlacementId = button.dataset.selectPlacement;
      this.updateTimelineDOM();
    }
  }

  onInput(event) {
    const el = event.target;
    if (el.dataset.placementField) {
      this.onPlacementFieldInput(el);
      return;
    }
    const field = el.dataset?.field;
    if (!field) return;
    const shot = this.activeShot;
    if (field === "name") shot.name = el.value;
    else if (field === "prompt") shot.prompt = el.value;
    else if (field === "width" || field === "height") shot[field] = Number(el.value) || shot[field];
    else if (field === "generation_seconds") {
      shot.generation_seconds = Number(el.value) || 5;
      this.clampShotPlacements(shot);
      this.updateTimelineDOM();
    } else if (field === "megapixels") {
      shot.megapixels = clamp(Number(el.value) || 1, 0.1, 16);
      if (shot.resolution_mode === "preset") applyPresetResolution(shot);
    } else if (field === "multiple") {
      shot.multiple = clamp(Number(el.value) || 32, 8, 128);
      if (shot.resolution_mode === "preset") applyPresetResolution(shot);
    } else if (field === "second_pass_model") shot.second_pass_model = el.value;
    else if (field === "second_pass_high_steps") shot.second_pass_high_steps = Number(el.value) || 4;
    if (["width", "height", "generation_seconds", "megapixels", "multiple"].includes(field)) this.updateComputedLabels();
    this.syncState(!["name", "prompt"].includes(field));
  }

  onChange(event) {
    const el = event.target;
    if (el.dataset.placementField) {
      this.onPlacementFieldChange(el);
      return;
    }
    if (el.dataset.audioModeId) {
      const shot = this.activeShot;
      shot.audio_modes[el.dataset.audioModeId] = el.value === "locked" ? "locked" : "reference";
      this.renderEditor();
      this.syncState(true);
      this.setStatus(`${el.value === "locked" ? "已設為鎖定原音軌（locked）" : "已設為參考音色（reference）"}。`, "ok");
      return;
    }
    const field = el.dataset?.field;
    if (!field) return;
    const shot = this.activeShot;
    if (field === "second_pass") shot.second_pass = Boolean(el.checked);
    if (field === "video_audio_enabled") shot.video_audio_enabled = Boolean(el.checked);
    if (field === "resolution_mode") {
      shot.resolution_mode = el.value === "preset" ? "preset" : "custom";
      if (shot.resolution_mode === "preset") applyPresetResolution(shot);
      this.renderEditor();
    }
    if (field === "aspect_ratio") {
      shot.aspect_ratio = el.value;
      if (shot.resolution_mode === "preset") applyPresetResolution(shot);
      this.renderEditor();
    }
    this.syncState(true);
    if (field === "second_pass") this.renderEditor();
  }

  updateComputedLabels() {
    const shot = this.activeShot;
    const framesLabel = this.root.querySelector('[data-role="frames-label"]');
    const frames = alignFrames(shot.generation_seconds);
    if (framesLabel) framesLabel.textContent = `H3 對齊：${frames} 幀 ≈ ${(frames / FPS).toFixed(3)} 秒`;
    const resLabel = this.root.querySelector('[data-role="resolution-preview"]');
    if (resLabel) {
      const mp = (Number(shot.width) * Number(shot.height)) / (1024 * 1024);
      resLabel.innerHTML = `→ <b>${Number(shot.width)} × ${Number(shot.height)}</b> px · ${mp.toFixed(2)} MP${shot.resolution_mode === "preset" ? ` · 倍數 ${shot.multiple}` : ""}`;
    }
  }

  newShot() {
    const prev = this.activeShot;
    const id = uid("shot");
    const shot = {
      id, name: nextShotName(this.state.shots), prompt: "",
      width: Number(prev?.width) || 1344, height: Number(prev?.height) || 768, generation_seconds: 5,
      resolution_mode: prev?.resolution_mode || "preset", aspect_ratio: prev?.aspect_ratio || "16:9 (Widescreen)",
      megapixels: Number(prev?.megapixels) || 1, multiple: Number(prev?.multiple) || 32,
      second_pass: false, second_pass_model: "", second_pass_high_steps: 4, video_audio_enabled: true,
      image_ids: [], audio_ids: [], audio_modes: {}, video_placements: [],
    };
    this.state.shots.push(shot);
    this.state.active_shot_id = id;
    this.selectedPlacementId = null;
    this.render();
    this.syncState(true);
    this.setStatus(`已新增獨立鏡頭企劃 ${shot.name}；素材庫與其他企劃卡都沒有被改動。`, "ok");
  }

  duplicateShot(shotId = null) {
    const src = (shotId && this.state.shots.find((s) => s.id === shotId)) || this.activeShot;
    if (!src) return;
    const copy = JSON.parse(JSON.stringify(src));
    copy.id = uid("shot");
    const usedNames = new Set(this.state.shots.map((s) => String(s.name || "")));
    let copyName = `${src.name}_copy`;
    let suffix = 2;
    while (usedNames.has(copyName)) copyName = `${src.name}_copy${suffix++}`;
    copy.name = copyName;
    const srcIndex = this.state.shots.findIndex((s) => s.id === src.id);
    this.state.shots.splice(srcIndex + 1, 0, copy);
    this.state.active_shot_id = copy.id;
    this.selectedPlacementId = null;
    this.render();
    this.syncState(true);
    this.setStatus(`已複製 ${src.name} 為 ${copy.name}；新卡片引用同一份素材庫項目。`, "ok");
  }

  deleteShot(shotId = null) {
    if (this.state.shots.length <= 1) {
      this.setStatus("至少要保留一張鏡頭企劃卡。", "err");
      return;
    }
    const shot = (shotId && this.state.shots.find((s) => s.id === shotId)) || this.activeShot;
    if (!shot) return;
    if (!confirm(`確定刪除鏡頭企劃「${shot.name}」？這只會刪規劃卡，不會刪素材庫或 Clip Bin 已生成鏡頭。`)) return;
    const removedIndex = this.state.shots.findIndex((s) => s.id === shot.id);
    const wasActive = this.state.active_shot_id === shot.id;
    this.state.shots = this.state.shots.filter((s) => s.id !== shot.id);
    if (wasActive) {
      const nextIndex = Math.min(removedIndex, this.state.shots.length - 1);
      this.state.active_shot_id = this.state.shots[nextIndex].id;
    }
    this.selectedPlacementId = null;
    this.render();
    this.syncState(true);
    this.setStatus(`已刪除企劃 ${shot.name}；素材庫與 Clip Bin 不受影響。`, "ok");
  }

  render() {
    this.renderCards();
    this.renderEditor();
    this.renderLinkInfo();
    this.renderStatus();
  }

  renderCards() {
    const activeId = this.state.active_shot_id;
    const counts = this.linkState.counts || {};
    this.root.querySelector('[data-role="shot-count"]').textContent = `${this.state.shots.length} 張`;
    this.cardsEl.innerHTML = this.state.shots.map((shot, index) => {
      const frames = alignFrames(shot.generation_seconds);
      const active = shot.id === activeId;
      const parent = shot.id === this.linkState.parentPlanId;
      const linked = Number(counts[shot.id] || 0);
      const videos = (shot.video_placements || []).length;
      return `<div class="h3sp-card ${active ? "active" : ""} ${parent ? "is-parent" : ""}" data-shot-id="${esc(shot.id)}" draggable="true" title="點擊編輯；拖曳可調整企劃卡順序">
        <div class="h3sp-card-top">
          <span class="h3sp-card-handle" title="拖曳排序">⋮⋮</span>
          <span class="h3sp-card-index">${String(index + 1).padStart(2, "0")}</span>
          <span class="h3sp-card-name">${esc(shot.name)}</span>
          <span class="h3sp-card-actions">
            <button class="h3sp-card-action" data-card-act="dup" data-shot-id="${esc(shot.id)}" title="複製這張企劃卡" aria-label="複製企劃">⧉</button>
            <button class="h3sp-card-action danger" data-card-act="del" data-shot-id="${esc(shot.id)}" title="刪除這張企劃卡" aria-label="刪除企劃">🗑</button>
          </span>
        </div>
        <div class="h3sp-card-meta">${frames}f · ${(frames / FPS).toFixed(2)}s · ${shot.width}×${shot.height} ${linked ? `<span class="h3sp-card-linked">Tree ×${linked}</span>` : ""}</div>
        <div class="h3sp-card-counts">圖 ${(shot.image_ids || []).length} · 音 ${(shot.audio_ids || []).length} · 影 ${videos}${shot.second_pass ? " · 二採" : ""}</div>
      </div>`;
    }).join("");
    this.renderLinkInfo();
  }

  renderLinkInfo() {
    if (!this.linkEl) return;
    const shot = this.activeShot;
    const parentName = this.linkState.parentPlanName;
    const parts = [
      `<span class="h3sp-pill cyan">✎ 編輯中：${esc(shot.name)}</span>`,
      this.linkState.parentClipId
        ? `<span class="h3sp-pill orange">父段：${esc(parentName || "未連結企劃")} · ${esc(String(this.linkState.parentClipId).slice(-8))}${this.linkState.carryFrames ? ` · 承接 ${this.linkState.carryFrames}f` : ""}</span>`
        : `<span class="h3sp-pill">Tree：尚無選定父段／新根</span>`,
    ];
    const key = parts.join("|");
    if (key === this.linkEl.dataset.key) return;
    this.linkEl.dataset.key = key;
    this.linkEl.innerHTML = parts.join("");
  }

  libraryHTML() {
    const tab = this.libraryTab;
    const items = this.library[tab] || [];
    const tabs = LIB_KINDS.map((kind) => `<button class="h3sp-lib-tab ${kind === tab ? "active" : ""}" data-lib-tab="${kind}">${LIB_LABELS[kind]} <span>${this.library[kind]?.length || 0}</span></button>`).join("");
    const cards = items.length ? items.map((asset) => {
      const usage = this.state.shots.filter((s) => {
        if (tab === "images") return (s.image_ids || []).includes(asset.id);
        if (tab === "audios") return (s.audio_ids || []).includes(asset.id);
        return (s.video_placements || []).some((p) => p.asset_id === asset.id);
      }).length;
      let thumb;
      if (tab === "images") thumb = `<img class="h3sp-lib-thumb" src="${esc(assetUrl(asset.file))}" alt="${esc(asset.name)}">`;
      else if (tab === "audios") thumb = `<div class="h3sp-lib-thumb placeholder">🎙 ${Number(asset.duration || 0).toFixed(2)}s</div>`;
      else thumb = `<video class="h3sp-lib-thumb" src="${esc(assetUrl(asset.file))}" muted preload="metadata"></video>`;
      return `<div class="h3sp-lib-item" draggable="true" data-library-kind="${tab}" data-library-id="${esc(asset.id)}" title="拖到下方本鏡區或按＋加入目前鏡頭">
        ${thumb}
        <span class="h3sp-lib-name">${esc(asset.name)}</span>
        <span class="h3sp-lib-meta">${tab === "images" ? `${asset.width}×${asset.height}` : tab === "audios" ? `${Number(asset.duration || 0).toFixed(2)}s` : `${Number(asset.duration || 0).toFixed(2)}s${asset.hasAudio ? " · 有聲" : ""}`} · 用於 ${usage} 鏡</span>
        <button class="h3sp-lib-add" data-add-lib-kind="${tab}" data-add-lib-id="${esc(asset.id)}" title="加入目前鏡頭">＋</button>
        <button class="h3sp-asset-x" data-remove-lib-kind="${tab}" data-remove-lib-id="${esc(asset.id)}" title="從素材庫刪除">×</button>
      </div>`;
    }).join("") : `<div class="h3sp-library-empty">素材庫目前沒有${LIB_LABELS[tab]}。按右側上傳，或直接將檔案拖到企劃台。</div>`;
    return `<div class="h3sp-section h3sp-library">
      <div class="h3sp-section-head">
        <span class="h3sp-section-title">📦 專案素材庫（共用）</span>
        <div class="h3sp-lib-tabs">${tabs}</div>
        <span class="h3sp-section-hint">上傳一次，拖入任一企劃卡引用；同一素材可被多張卡共用。</span>
        <button class="h3sp-btn small primary" data-upload-kind="${LIB_UPLOAD_KIND[tab]}" data-auto-assign="0">＋ 上傳${LIB_LABELS[tab]}</button>
      </div>
      <div class="h3sp-library-items">${cards}</div>
    </div>`;
  }

  videoTimelineHTML(shot) {
    const total = targetSeconds(shot);
    const carry = Math.min(total, this.carrySeconds());
    const placements = this.sortedPlacements(shot);
    const carryPct = total > 0 ? (carry / total) * 100 : 0;
    const blocks = placements.map((p, i) => {
      const asset = this.asset("videos", p.asset_id);
      if (!asset) return "";
      const left = clamp((p.start / total) * 100, 0, 100);
      const width = clamp((p.duration / total) * 100, 1, 100 - left);
      const selected = p.id === this.selectedPlacementId;
      const modeLabel = p.reference_mode === "guide" ? "Guide" : p.reference_mode === "boundary" ? "Edge" : "Ref";
      const preview = this.videoPreviewCache.get(asset.id);
      const sourceDuration = Number(preview?.duration || asset.duration || 0);
      const stripWidth = sourceDuration > 0 ? Math.max(100, (sourceDuration / Math.max(MIN_VIDEO_SECONDS, p.duration)) * 100) : 100;
      const stripLeft = sourceDuration > 0 ? -(Number(p.trim_start) / sourceDuration) * 100 : 0;
      const filmstrip = preview?.frames?.length
        ? `<div class="h3sp-tl-filmstrip" style="width:${stripWidth}%;left:${stripLeft}%">${preview.frames.map((f) => `<img src="${f.url}" alt="">`).join("")}</div>`
        : "";
      return `<div class="h3sp-tl-block mode-${esc(p.reference_mode)} ${selected ? "selected" : ""}" data-placement-block="${esc(p.id)}" style="left:${left}%;width:${width}%" title="${esc(asset.name)}">
        ${filmstrip}
        <span class="h3sp-clip-handle left" data-handle="left"></span>
        <span class="h3sp-clip-handle right" data-handle="right"></span>
        <span class="h3sp-tl-label">&lt;Video ${i + 1}&gt; ${modeLabel} · ${esc(asset.name)}</span>
        <canvas class="h3sp-tl-wave" data-wave-placement="${esc(p.id)}"></canvas>
      </div>`;
    }).join("");
    const selected = placements.find((p) => p.id === this.selectedPlacementId) || placements[0] || null;
    if (selected) this.selectedPlacementId = selected.id;
    const selAsset = selected ? this.asset("videos", selected.asset_id) : null;
    const warning = carry > 0 && placements.some((p) => p.start < carry - 1e-6)
      ? `<div class="h3sp-tl-warning">⚠ 前 ${(carry).toFixed(3)} 秒（${this.linkState.carryFrames} 幀）是父段承接的固定 latent；放在此區的參考影片不會取代父段畫面，建議把要影響新內容的影片移到 00:${carry.toFixed(3)} 之後。</div>` : "";
    const list = placements.length ? `<div class="h3sp-tl-list">${placements.map((p, i) => {
      const asset = this.asset("videos", p.asset_id);
      return `<div class="h3sp-tl-row ${p.id === this.selectedPlacementId ? "active" : ""}" data-select-placement="${esc(p.id)}" draggable="true">
        <span class="h3sp-drag-handle" title="拖曳調整 &lt;Video N&gt; 順序（交換時間軸起點）">⠿</span>
        <span class="tag">&lt;Video ${i + 1}&gt;</span>
        <span class="name">${esc(asset?.name || p.asset_id)} · 時間線 ${Number(p.start).toFixed(2)}s · 素材入點 ${Number(p.trim_start).toFixed(2)}s · 長度 ${Number(p.duration).toFixed(2)}s</span>
        <button class="h3sp-btn small danger" data-remove="video_placements|${esc(p.id)}">移除</button>
      </div>`;
    }).join("")}</div>` : "";
    const inspector = selected && selAsset ? `<div class="h3sp-tl-inspector" data-placement-id="${esc(selected.id)}">
      <span class="h3sp-tl-inspector-title">調整 ${esc(selAsset.name)}</span>
      <label>時間線起點 <input type="number" data-placement-field="start" min="0" max="${total.toFixed(3)}" step="0.01" value="${Number(selected.start).toFixed(3)}"></label>
      <label>素材入點 <input type="number" data-placement-field="trim_start" min="0" max="${Math.max(0, (selAsset.duration || 0) - MIN_VIDEO_SECONDS).toFixed(3)}" step="0.01" value="${Number(selected.trim_start).toFixed(3)}"></label>
      <label>使用長度 <input type="number" data-placement-field="duration" min="0.0417" max="${total.toFixed(3)}" step="0.01" value="${Number(selected.duration).toFixed(3)}"></label>
      <label>用途 <select data-placement-field="reference_mode">
        <option value="edit" ${selected.reference_mode === "edit" ? "selected" : ""}>可編輯參考</option>
        <option value="guide" ${selected.reference_mode === "guide" ? "selected" : ""}>固定 Guide</option>
        <option value="boundary" ${selected.reference_mode === "boundary" ? "selected" : ""}>僅固定邊界</option>
      </select></label>
      <label>參考寬 <input type="number" data-placement-field="reference_width" min="0" max="4096" step="32" value="${Number(selected.reference_width || 0)}" title="0＝自動使用目標尺寸"></label>
      <label>參考高 <input type="number" data-placement-field="reference_height" min="0" max="4096" step="32" value="${Number(selected.reference_height || 0)}" title="0＝自動使用目標尺寸"></label>
    </div>` : "";
    return `${warning}
      <div class="h3sp-timeline-wrap">
        <div class="h3sp-tl-scrub" data-role="scrub-preview" hidden></div>
        <div class="h3sp-timeline-ruler">
          <span>0.000s</span><span>${(total * 0.25).toFixed(2)}s</span><span>${(total * 0.5).toFixed(2)}s</span><span>${(total * 0.75).toFixed(2)}s</span><span>${total.toFixed(3)}s</span>
        </div>
        <div class="h3sp-timeline-track" data-drop-kind="videos">
          ${carry > 0 ? `<div class="h3sp-carry-region" style="width:${carryPct}%"><span>父段承接 ${this.linkState.carryFrames}f · ${carry.toFixed(3)}s</span></div>` : ""}
          ${blocks || `<div class="h3sp-timeline-empty">從上方「參考影片」素材庫拖到這裡，或按影片的＋加入。可放多支影片，拖動位置、拖左右邊緣裁切。</div>`}
        </div>
      </div>
      ${list}${inspector}`;
  }

  renderEditor() {
    const shot = this.activeShot;
    const frames = alignFrames(shot.generation_seconds);
    const mp = (Number(shot.width) * Number(shot.height)) / (1024 * 1024);
    const preset = shot.resolution_mode === "preset";
    const aspectOptions = Object.keys(ASPECT_RATIOS).map((label) => `<option value="${esc(label)}" ${shot.aspect_ratio === label ? "selected" : ""}>${esc(label)}</option>`).join("");
    const resolutionFields = preset
      ? `<label class="h3sp-field">畫面比例<select data-field="aspect_ratio">${aspectOptions}</select></label>
         <label class="h3sp-field num">目標百萬像素<input type="number" data-field="megapixels" min="0.1" max="16" step="0.01" value="${Number(shot.megapixels || 1)}"></label>
         <label class="h3sp-field num">對齊倍數<input type="number" data-field="multiple" min="8" max="128" step="4" value="${Number(shot.multiple || 32)}"></label>`
      : `<label class="h3sp-field num">自訂寬度<input type="number" data-field="width" min="32" max="16384" step="32" value="${Number(shot.width)}"></label>
         <label class="h3sp-field num">自訂高度<input type="number" data-field="height" min="32" max="16384" step="32" value="${Number(shot.height)}"></label>`;
    const images = this.shotImages(shot);
    const audios = this.shotAudios(shot);
    const placements = this.sortedPlacements(shot);
    const videoTag = new Map(placements.map((p, i) => [p.id, i + 1]));
    this.editorEl.innerHTML = `
      <div class="h3sp-row">
        <label class="h3sp-field name">鏡頭名稱<input type="text" data-field="name" value="${esc(shot.name)}" placeholder="G02"></label>
        <label class="h3sp-field sec">生成秒數<input type="number" data-field="generation_seconds" min="0.21" max="150" step="0.001" value="${Number(shot.generation_seconds)}"></label>
        <span class="h3sp-frames" data-role="frames-label">H3 對齊：${frames} 幀 ≈ ${(frames / FPS).toFixed(3)} 秒</span>
        <button class="h3sp-btn small" data-act="dup-shot">⧉ 複製企劃</button>
        <button class="h3sp-btn small danger" data-act="del-shot">🗑 刪除此企劃</button>
      </div>
      <div class="h3sp-row h3sp-resbar">
        <label class="h3sp-field">解析度模式<select data-field="resolution_mode">
          <option value="preset" ${preset ? "selected" : ""}>比例預設（同 Resolution Selector）</option>
          <option value="custom" ${!preset ? "selected" : ""}>自訂寬高</option>
        </select></label>
        ${resolutionFields}
        <span class="h3sp-res-preview" data-role="resolution-preview">→ <b>${Number(shot.width)} × ${Number(shot.height)}</b> px · ${mp.toFixed(2)} MP${preset ? ` · 倍數 ${shot.multiple}` : ""}</span>
      </div>
      <div class="h3sp-row">
        <label class="h3sp-check"><input type="checkbox" data-field="second_pass" ${shot.second_pass ? "checked" : ""}> 開啟 SelfLift 二採</label>
        <label class="h3sp-field name">二採升頻器<input type="text" data-field="second_pass_model" value="${esc(shot.second_pass_model || "")}" placeholder="minimax_h3_latent_upscaler_3d_bf16.safetensors"></label>
        <label class="h3sp-field num">高清步數<input type="number" data-field="second_pass_high_steps" min="1" max="99" step="1" value="${Number(shot.second_pass_high_steps || 4)}"></label>
        <label class="h3sp-check"><input type="checkbox" data-field="video_audio_enabled" ${shot.video_audio_enabled !== false ? "checked" : ""}> 參考影片原聲（啟用時採原音鎖定；v0.3 Bridge 已接上 Director 鎖音／靜音路徑）</label>
      </div>
      ${this.libraryHTML()}
      <textarea class="h3sp-prompt" data-field="prompt" spellcheck="false" placeholder="在這裡寫這一鏡的提示詞；每張鏡頭企劃卡各自保存，不會覆蓋其他鏡頭。">${esc(shot.prompt || "")}</textarea>
      <div class="h3sp-section">
        <div class="h3sp-section-head">
          <span class="h3sp-section-title">本鏡參考圖片（${images.length}）</span>
          <span class="h3sp-section-hint">從素材庫拖進來，或按＋；順序即 &lt;Picture 1&gt;…</span>
          <button class="h3sp-btn small" data-upload-kind="image" data-auto-assign="1">＋ 上傳並引用</button>
        </div>
        <div class="h3sp-assets" data-drop-kind="images">
          ${images.length ? images.map((asset, i) => `<div class="h3sp-asset" draggable="true" data-asset-kind="images" data-asset-id="${esc(asset.id)}">
            <img class="h3sp-thumb" src="${esc(assetUrl(asset.file))}" alt="${esc(asset.name)}">
            <span class="h3sp-asset-handle" title="拖曳調整 &lt;Picture N&gt; 順序">⠿</span>
            <span class="h3sp-asset-tag">&lt;Picture ${i + 1}&gt;</span>
            <span class="h3sp-asset-name" title="${esc(asset.name)}">${esc(asset.name)}</span>
            <button class="h3sp-asset-x" data-remove="images|${esc(asset.id)}" title="只從本鏡移除，不刪素材庫">×</button>
          </div>`).join("") : `<span class="h3sp-assets-empty">尚未引用圖片。可把上方素材庫縮圖拖進來，或直接把圖片檔拖到這裡上傳並引用。</span>`}
        </div>
      </div>
      <div class="h3sp-section">
        <div class="h3sp-section-head">
          <span class="h3sp-section-title">本鏡參考音訊（${audios.length}）</span>
          <span class="h3sp-section-hint">從素材庫拖進來，或按＋；參考音訊依序為 &lt;Audio 1&gt;…（reference 音色／參考）</span>
          <button class="h3sp-btn small" data-upload-kind="audio" data-auto-assign="1">＋ 上傳並引用</button>
        </div>
        <div class="h3sp-assets" data-drop-kind="audios">
          ${audios.length ? audios.map((asset, i) => {
            const mode = shot.audio_modes?.[asset.id] === "locked" ? "locked" : "reference";
            return `<div class="h3sp-asset audio ${mode === "locked" ? "locked-audio" : ""}" draggable="true" data-asset-kind="audios" data-asset-id="${esc(asset.id)}">
            <div class="h3sp-thumb placeholder">🎙 ${Number(asset.duration || 0).toFixed(2)}s</div>
            <span class="h3sp-asset-handle" title="拖曳調整 &lt;Audio N&gt; 順序">⠿</span>
            <span class="h3sp-asset-tag">&lt;Audio ${i + 1}&gt; ${mode === "locked" ? "LOCKED 原音" : "reference"}</span>
            <span class="h3sp-asset-name" title="${esc(asset.name)}">${esc(asset.name)}</span>
            <select class="h3sp-audio-mode" data-audio-mode-id="${esc(asset.id)}" draggable="false" title="reference＝音色參考；locked＝鎖定原音軌">
              <option value="reference" ${mode === "reference" ? "selected" : ""}>reference 音色參考</option>
              <option value="locked" ${mode === "locked" ? "selected" : ""}>locked 鎖定原音軌</option>
            </select>
            <button class="h3sp-asset-x" data-remove="audios|${esc(asset.id)}" title="只從本鏡移除，不刪素材庫">×</button>
          </div>`;
          }).join("") : `<span class="h3sp-assets-empty">尚未引用音訊。可從上方素材庫拖入，或把音訊檔拖到這裡上傳並引用。</span>`}
        </div>
      </div>
      <div class="h3sp-section h3sp-video-section" data-drop-kind="videos">
        <div class="h3sp-section-head">
          <span class="h3sp-section-title">本鏡參考影片時間軸（${placements.length}）</span>
          <span class="h3sp-section-hint">本地時間 0–${targetSeconds(shot).toFixed(3)}s；可放多支影片、拖動位置、拉左右邊緣裁切。</span>
          <button class="h3sp-btn small" data-upload-kind="video" data-auto-assign="1">＋ 上傳並加入時間軸</button>
        </div>
        <div class="h3sp-assets" data-drop-kind="videos" data-video-timeline-drop="1" style="padding:0;min-height:0">
          <div class="h3sp-library-empty" style="display:none">drop</div>
        </div>
        <div data-role="video-timeline">${this.videoTimelineHTML(shot)}</div>
      </div>
    `;
    this.ensurePreviewAssets();
    requestAnimationFrame(() => this.paintTimelineWaves());
  }

  updateTimelineDOM() {
    const wrap = this.root.querySelector('[data-role="video-timeline"]');
    if (wrap) wrap.innerHTML = this.videoTimelineHTML(this.activeShot);
    const title = this.root.querySelector(".h3sp-video-section .h3sp-section-title");
    if (title) title.textContent = `本鏡參考影片時間軸（${(this.activeShot.video_placements || []).length}）`;
    this.ensurePreviewAssets();
    requestAnimationFrame(() => this.paintTimelineWaves());
  }

  updateTimelineBlocks() {
    const shot = this.activeShot;
    const total = targetSeconds(shot);
    for (const block of this.root.querySelectorAll("[data-placement-block]")) {
      const p = shot.video_placements.find((x) => x.id === block.dataset.placementBlock);
      if (!p) continue;
      const left = clamp((Number(p.start) / total) * 100, 0, 100);
      const width = clamp((Number(p.duration) / total) * 100, 1, 100 - left);
      block.style.left = `${left}%`;
      block.style.width = `${width}%`;
    }
    requestAnimationFrame(() => this.paintTimelineWaves());
  }

  ensurePreviewAssets() {
    const used = new Set((this.activeShot.video_placements || []).map((p) => p.asset_id));
    for (const id of used) {
      if (this.videoPreviewCache.has(id) || this.previewLoading.has(id)) continue;
      const asset = this.asset("videos", id);
      if (!asset) continue;
      this.previewLoading.add(id);
      this.videoPreviewCache.set(id, { loading: true, frames: [], peaks: [], duration: Number(asset.duration) || 0 });
      this.loadVideoPreview(asset)
        .then((preview) => this.videoPreviewCache.set(id, preview))
        .catch((error) => {
          console.debug("[H3 Shot Planner] preview failed", asset.name, error);
          this.videoPreviewCache.set(id, { frames: [], peaks: [], duration: Number(asset.duration) || 0 });
        })
        .finally(() => {
          this.previewLoading.delete(id);
          this.updateTimelineDOM();
        });
    }
  }

  async loadVideoPreview(asset) {
    const url = assetUrl(asset.file);
    const video = document.createElement("video");
    video.preload = "auto";
    video.muted = true;
    video.playsInline = true;
    video.src = url;
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("video metadata timeout")), 8000);
      video.onloadedmetadata = () => { clearTimeout(timer); resolve(); };
      video.onerror = () => { clearTimeout(timer); reject(new Error("video load error")); };
    });
    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : (Number(asset.duration) || 0);
    const frames = [];
    const count = 12;
    const canvas = document.createElement("canvas");
    canvas.width = 160;
    canvas.height = 90;
    const ctx = canvas.getContext("2d");
    if (ctx && duration > 0) {
      for (let i = 0; i < count; i++) {
        const t = ((i + 0.5) / count) * duration;
        await new Promise((resolve) => {
          let done = false;
          const finish = () => {
            if (done) return;
            done = true;
            video.removeEventListener("seeked", finish);
            resolve();
          };
          video.addEventListener("seeked", finish);
          try { video.currentTime = Math.max(0, Math.min(t, duration - 0.02)); } catch { finish(); return; }
          setTimeout(finish, 2500);
        });
        try {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          frames.push({ time: t, url: canvas.toDataURL("image/jpeg", 0.55) });
        } catch { /* ignore a single unreadable frame */ }
      }
    }
    let peaks = [];
    try {
      const resp = await fetch(url);
      if (resp.ok) {
        const arr = await resp.arrayBuffer();
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC && arr.byteLength > 0) {
          const audioCtx = new AC();
          const audioBuf = await audioCtx.decodeAudioData(arr.slice(0));
          const buckets = 160;
          const ch0 = audioBuf.getChannelData(0);
          const step = Math.max(1, Math.floor(ch0.length / buckets));
          for (let b = 0; b < buckets; b++) {
            let peak = 0;
            const start = b * step;
            const end = Math.min(ch0.length, start + step);
            for (let i = start; i < end; i += 2) {
              const v = Math.abs(ch0[i]);
              if (v > peak) peak = v;
            }
            peaks.push(peak);
          }
          const maxPeak = Math.max(...peaks, 1e-5);
          peaks = peaks.map((v) => Math.min(1, v / maxPeak));
          audioCtx.close?.();
        }
      }
    } catch { peaks = []; }
    return { duration, frames, peaks };
  }

  paintTimelineWaves() {
    const shot = this.activeShot;
    for (const canvas of this.root.querySelectorAll("canvas.h3sp-tl-wave[data-wave-placement]")) {
      const p = (shot.video_placements || []).find((x) => x.id === canvas.dataset.wavePlacement);
      const asset = p ? this.asset("videos", p.asset_id) : null;
      const preview = asset ? this.videoPreviewCache.get(asset.id) : null;
      const rect = canvas.getBoundingClientRect();
      const cssW = Math.max(20, Math.round(rect.width || 80));
      const cssH = 18;
      const dpr = Math.min(Math.max(window.devicePixelRatio || 1, 1), 3);
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
      const ctx = canvas.getContext("2d");
      if (!ctx) continue;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cssW, cssH);
      const peaks = preview?.peaks || [];
      if (!p || !asset || !peaks.length) continue;
      const sourceDuration = Number(preview.duration || asset.duration || 0) || 1;
      const startIdx = Math.floor((Number(p.trim_start) / sourceDuration) * peaks.length);
      const endIdx = Math.max(startIdx + 1, Math.ceil(((Number(p.trim_start) + Number(p.duration)) / sourceDuration) * peaks.length));
      const slice = peaks.slice(Math.max(0, startIdx), Math.min(peaks.length, endIdx));
      if (!slice.length) continue;
      const barW = Math.max(1, cssW / slice.length);
      ctx.fillStyle = "rgba(255,255,255,.72)";
      for (let i = 0; i < slice.length; i++) {
        const h = Math.max(1, slice[i] * (cssH - 2));
        ctx.fillRect(i * barW, cssH - h, Math.max(1, barW - 0.7), h);
      }
    }
  }

  onTimelineHoverMove(event) {
    if (this.timelineDrag) {
      this.updateScrubFromDrag(event);
      return;
    }
    const track = event.target.closest?.(".h3sp-timeline-track");
    if (!track) {
      if (!event.target.closest?.(".h3sp-tl-scrub")) this.hideScrubPreview();
      return;
    }
    const rect = track.getBoundingClientRect();
    const t = clamp((event.clientX - rect.left) / Math.max(1, rect.width), 0, 1) * targetSeconds(this.activeShot);
    this.showScrubPreviewAt(t, event.clientX);
  }

  updateScrubFromDrag(event) {
    if (!this.timelineDrag) return;
    const track = this.root.querySelector(".h3sp-timeline-track");
    if (!track) return;
    const rect = track.getBoundingClientRect();
    const t = clamp((event.clientX - rect.left) / Math.max(1, rect.width), 0, 1) * targetSeconds(this.activeShot);
    this.showScrubPreviewAt(t, event.clientX);
  }

  showScrubPreviewAt(timelineTime, clientX) {
    const wrap = this.root.querySelector(".h3sp-timeline-wrap");
    const previewEl = wrap?.querySelector('[data-role="scrub-preview"]');
    if (!wrap || !previewEl) return;
    const shot = this.activeShot;
    const placements = this.sortedPlacements(shot);
    const hit = [...placements].reverse().find((p) => timelineTime >= p.start - 1e-6 && timelineTime <= p.start + p.duration + 1e-6);
    if (!hit) return this.hideScrubPreview();
    const asset = this.asset("videos", hit.asset_id);
    if (!asset) return this.hideScrubPreview();
    const cache = this.videoPreviewCache.get(asset.id);
    const srcTime = clamp(Number(hit.trim_start) + (timelineTime - Number(hit.start)), 0, Number(cache?.duration || asset.duration || 0));
    let frame = null;
    if (cache?.frames?.length) {
      frame = cache.frames.reduce((best, f) => Math.abs(f.time - srcTime) < Math.abs(best.time - srcTime) ? f : best, cache.frames[0]);
    }
    previewEl.hidden = false;
    previewEl.innerHTML = `<div class="h3sp-tl-scrub-time">時間線 ${timelineTime.toFixed(3)}s · 素材 ${srcTime.toFixed(3)}s</div>${frame ? `<img src="${frame.url}" alt="">` : `<div class="h3sp-tl-scrub-empty">縮圖擷取中…</div>`}`;
    const wrapRect = wrap.getBoundingClientRect();
    previewEl.style.left = `${clamp(clientX - wrapRect.left - 82, 4, Math.max(4, wrapRect.width - 168))}px`;
  }

  hideScrubPreview() {
    const el = this.root.querySelector('[data-role="scrub-preview"]');
    if (el) el.hidden = true;
  }

  clampShotPlacements(shot) {
    const total = targetSeconds(shot);
    for (const p of shot.video_placements || []) {
      const asset = this.asset("videos", p.asset_id);
      const maxSource = Number(asset?.duration || 0);
      p.trim_start = clamp(Number(p.trim_start) || 0, 0, Math.max(0, maxSource - MIN_VIDEO_SECONDS));
      const maxDur = Math.min(maxSource > 0 ? maxSource - p.trim_start : total, total);
      p.duration = clamp(Number(p.duration) || MIN_VIDEO_SECONDS, MIN_VIDEO_SECONDS, Math.max(MIN_VIDEO_SECONDS, maxDur));
      p.start = clamp(Number(p.start) || 0, 0, Math.max(0, total - p.duration));
    }
  }

  addLibraryToShot(kind, assetId) {
    const shot = this.activeShot;
    const asset = this.asset(kind, assetId);
    if (!asset) return;
    if (kind === "images") {
      if (shot.image_ids.includes(assetId)) return this.setStatus(`${asset.name} 已在 ${shot.name} 的參考圖片中。`);
      shot.image_ids.push(assetId);
    } else if (kind === "audios") {
      if (shot.audio_ids.includes(assetId)) return this.setStatus(`${asset.name} 已在 ${shot.name} 的參考音訊中。`);
      shot.audio_ids.push(assetId);
      shot.audio_modes[assetId] = shot.audio_modes[assetId] || "reference";
    } else {
      this.addVideoPlacement(assetId, null);
      return;
    }
    this.renderEditor();
    this.renderCards();
    this.syncState(true);
    this.setStatus(`已把 ${asset.name} 加入 ${shot.name}；素材庫仍保留原素材。`, "ok");
  }

  removeLibraryAsset(kind, assetId) {
    const asset = this.asset(kind, assetId);
    if (!asset) return;
    const used = this.state.shots.filter((s) => kind === "images" ? s.image_ids.includes(assetId) : kind === "audios" ? s.audio_ids.includes(assetId) : s.video_placements.some((p) => p.asset_id === assetId)).length;
    if (used && !confirm(`${asset.name} 正被 ${used} 張企劃卡引用，確定從素材庫刪除並移除所有引用？`)) return;
    this.library[kind] = this.library[kind].filter((a) => a.id !== assetId);
    for (const shot of this.state.shots) {
      if (kind === "images") shot.image_ids = shot.image_ids.filter((id) => id !== assetId);
      else if (kind === "audios") {
        shot.audio_ids = shot.audio_ids.filter((id) => id !== assetId);
        delete shot.audio_modes[assetId];
      }
      else shot.video_placements = shot.video_placements.filter((p) => p.asset_id !== assetId);
    }
    this.render();
    this.syncState(true);
    this.setStatus(`已從素材庫刪除 ${asset.name}（仅移除規劃引用，上傳檔仍在 input）。`);
  }

  removeShotAsset(kind, id) {
    const shot = this.activeShot;
    if (kind === "images") shot.image_ids = shot.image_ids.filter((x) => x !== id);
    else if (kind === "audios") {
      shot.audio_ids = shot.audio_ids.filter((x) => x !== id);
      delete shot.audio_modes[id];
    }
    else if (kind === "video_placements") shot.video_placements = shot.video_placements.filter((p) => p.id !== id);
    if (kind === "video_placements" && this.selectedPlacementId === id) this.selectedPlacementId = null;
    this.renderEditor();
    this.renderCards();
    this.syncState(true);
    this.setStatus(`已從 ${shot.name} 移除引用；素材庫中的原素材不受影響。`);
  }

  addVideoPlacement(assetId, dropTime = null) {
    const asset = this.asset("videos", assetId);
    const shot = this.activeShot;
    if (!asset) return;
    const total = targetSeconds(shot);
    const sourceDuration = Number(asset.duration) || 0;
    const duration = clamp(sourceDuration || Math.min(5, total), MIN_VIDEO_SECONDS, total);
    let start = dropTime == null ? 0 : snapFrame(dropTime);
    if (dropTime == null) {
      const existing = shot.video_placements.map((p) => Number(p.start) + Number(p.duration));
      start = existing.length ? Math.max(...existing) : 0;
    }
    start = clamp(start, 0, Math.max(0, total - duration));
    const placement = {
      id: uid("place"), asset_id: assetId, start, trim_start: 0, duration,
      reference_mode: "edit", reference_width: 0, reference_height: 0, has_audio: Boolean(asset.hasAudio),
    };
    shot.video_placements.push(placement);
    this.selectedPlacementId = placement.id;
    this.renderEditor();
    this.renderCards();
    this.syncState(true);
    this.setStatus(`已把 ${asset.name} 放到 ${shot.name} 的本地時間軸；可拖動位置或拉邊緣裁切。`, "ok");
  }

  async addFile(kind, file, autoAssign = false, dropTime = null) {
    if (!file || file.size <= 0) return this.setStatus("檔案是空的。", "err");
    if (this.uploading) return;
    this.uploading = true;
    try {
      this.setStatus(`正在上傳 ${file.name}…`);
      const safe = file.name.replace(/[^\w.()\-\u4e00-\u9fff]+/gu, "_");
      const serverName = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}_${safe}`;
      const data = new FormData();
      data.append("image", file, serverName);
      data.append("type", "input");
      data.append("subfolder", UPLOAD_SUBFOLDER);
      const response = await api.fetchApi("/upload/image", { method: "POST", body: data });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || `上傳失敗 HTTP ${response.status}`);
      const relative = uploadedRelativePath(payload);
      let info = null;
      try {
        const r = await api.fetchApi("/minimax_h3_timeline/media_info", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ filename: relative, kind }),
        });
        if (r.ok) info = await r.json();
      } catch { info = null; }
      info ||= await this.inspectLocally(relative, kind);
      const libKind = UPLOAD_KIND_TO_LIB[kind];
      const base = { id: uid(kind), file: info.filename || relative, name: file.name };
      let raw;
      if (kind === "image") raw = { ...base, width: Number(info.width) || 0, height: Number(info.height) || 0 };
      else if (kind === "audio") {
        if (!info.duration) throw new Error("讀不到音訊長度");
        raw = { ...base, duration: Number(info.duration) || 0 };
      } else {
        if (!info.duration && !info.hasVideo) throw new Error("讀不到影片資訊");
        raw = { ...base, duration: Math.max(MIN_VIDEO_SECONDS, Number(info.duration) || 5), hasAudio: Boolean(info.hasAudio), width: Number(info.width) || 0, height: Number(info.height) || 0 };
      }
      const assetId = ensureLibraryAsset(this.library, libKind, raw);
      this.libraryTab = libKind;
      if (autoAssign) {
        if (kind === "image") this.activeShot.image_ids.push(assetId);
        else if (kind === "audio") {
          this.activeShot.audio_ids.push(assetId);
          this.activeShot.audio_modes[assetId] = this.activeShot.audio_modes[assetId] || "reference";
        }
        else this.addVideoPlacement(assetId, dropTime);
      }
      this.renderEditor();
      this.renderCards();
      this.syncState(true);
      this.setStatus(`已上傳 ${file.name} 到共用素材庫${autoAssign ? "並加入目前鏡頭" : ""}。`, "ok");
    } catch (error) {
      console.error("[H3 Shot Planner] upload failed", error);
      this.setStatus(`上傳失敗：${error.message || error}`, "err");
    } finally {
      this.uploading = false;
    }
  }

  async inspectLocally(relative, kind) {
    const url = assetUrl(relative);
    if (kind === "image") return await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve({ filename: relative, width: img.naturalWidth, height: img.naturalHeight });
      img.onerror = () => reject(new Error("圖片無法載入"));
      img.src = url;
    });
    if (kind === "audio") return await new Promise((resolve, reject) => {
      const audio = new Audio(); audio.preload = "metadata";
      audio.onloadedmetadata = () => resolve({ filename: relative, duration: audio.duration });
      audio.onerror = () => reject(new Error("音訊無法載入")); audio.src = url;
    });
    return await new Promise((resolve, reject) => {
      const video = document.createElement("video"); video.preload = "metadata";
      video.onloadedmetadata = () => resolve({ filename: relative, duration: video.duration, width: video.videoWidth, height: video.videoHeight, hasVideo: true, hasAudio: true });
      video.onerror = () => reject(new Error("影片無法載入")); video.src = url;
    });
  }

  onPlacementFieldInput(el) {
    const wrap = el.closest("[data-placement-id]");
    const shot = this.activeShot;
    const p = shot.video_placements.find((x) => x.id === wrap?.dataset.placementId);
    if (!p) return;
    const asset = this.asset("videos", p.asset_id);
    const total = targetSeconds(shot);
    const maxSource = Number(asset?.duration || 0);
    const field = el.dataset.placementField;
    if (field === "start") {
      p.start = snapFrame(clamp(Number(el.value) || 0, 0, Math.max(0, total - p.duration)));
    } else if (field === "trim_start") {
      p.trim_start = snapFrame(clamp(Number(el.value) || 0, 0, Math.max(0, maxSource - MIN_VIDEO_SECONDS)));
      p.duration = clamp(p.duration, MIN_VIDEO_SECONDS, Math.max(MIN_VIDEO_SECONDS, Math.min(maxSource - p.trim_start, total - p.start)));
    } else if (field === "duration") {
      p.duration = snapFrame(clamp(Number(el.value) || MIN_VIDEO_SECONDS, MIN_VIDEO_SECONDS, Math.max(MIN_VIDEO_SECONDS, Math.min(maxSource - p.trim_start || total, total - p.start))));
    } else if (field === "reference_width") {
      p.reference_width = Math.max(0, Math.round(Number(el.value) || 0));
    } else if (field === "reference_height") {
      p.reference_height = Math.max(0, Math.round(Number(el.value) || 0));
    }
    this.updateTimelineBlocks();
    this.syncState(true);
  }

  onPlacementFieldChange(el) {
    const wrap = el.closest("[data-placement-id]");
    const p = this.activeShot.video_placements.find((x) => x.id === wrap?.dataset.placementId);
    if (!p) return;
    if (el.dataset.placementField === "reference_mode") p.reference_mode = el.value;
    this.updateTimelineDOM();
    this.syncState(true);
  }

  onTimelinePointerDown(event) {
    const block = event.target.closest?.("[data-placement-block]");
    if (!block) return;
    const shot = this.activeShot;
    const placement = shot.video_placements.find((p) => p.id === block.dataset.placementBlock);
    const track = block.closest(".h3sp-timeline-track");
    if (!placement || !track) return;
    const handle = event.target.closest?.("[data-handle]");
    const asset = this.asset("videos", placement.asset_id);
    this.selectedPlacementId = placement.id;
    this.timelineDrag = {
      id: placement.id,
      mode: handle ? (handle.dataset.handle === "left" ? "trim-left" : "trim-right") : "move",
      startX: event.clientX,
      trackWidth: Math.max(1, track.getBoundingClientRect().width),
      total: targetSeconds(shot),
      maxSource: Number(asset?.duration || 0),
      orig: { start: Number(placement.start), trim_start: Number(placement.trim_start), duration: Number(placement.duration) },
    };
    event.preventDefault();
    event.stopPropagation();
    this.updateTimelineDOM();
  }

  onTimelinePointerMove(event) {
    if (!this.timelineDrag) return;
    const drag = this.timelineDrag;
    const shot = this.activeShot;
    const p = shot.video_placements.find((x) => x.id === drag.id);
    if (!p) return;
    const dx = ((event.clientX - drag.startX) / drag.trackWidth) * drag.total;
    const o = drag.orig;
    if (drag.mode === "move") {
      p.start = snapFrame(clamp(o.start + dx, 0, Math.max(0, drag.total - o.duration)));
    } else if (drag.mode === "trim-right") {
      const maxDur = Math.min(drag.maxSource > 0 ? drag.maxSource - o.trim_start : drag.total, drag.total - o.start);
      p.duration = snapFrame(clamp(o.duration + dx, MIN_VIDEO_SECONDS, Math.max(MIN_VIDEO_SECONDS, maxDur)));
    } else if (drag.mode === "trim-left") {
      const maxStart = o.start + o.duration - MIN_VIDEO_SECONDS;
      let newStart = snapFrame(clamp(o.start + dx, 0, maxStart));
      let delta = newStart - o.start;
      let newTrim = o.trim_start + delta;
      if (newTrim < 0) {
        delta -= newTrim;
        newTrim = 0;
        newStart = o.start + delta;
      }
      p.start = newStart;
      p.trim_start = snapFrame(newTrim);
      p.duration = snapFrame(Math.max(MIN_VIDEO_SECONDS, o.duration - delta));
    }
    this.updateTimelineDOM();
  }

  onTimelinePointerUp() {
    if (!this.timelineDrag) return;
    this.timelineDrag = null;
    this.hideScrubPreview();
    this.syncState(true);
  }

  onDragStart(event) {
    const shotCard = event.target.closest?.(".h3sp-card[data-shot-id]");
    if (shotCard && !event.target.closest?.("button")) {
      this.dragAsset = { source: "shotcard", id: shotCard.dataset.shotId };
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", shotCard.dataset.shotId);
      shotCard.classList.add("dragging");
      return;
    }
    const videoRow = event.target.closest?.(".h3sp-tl-row[data-select-placement]");
    if (videoRow && !event.target.closest?.("button")) {
      this.dragAsset = { source: "video_row", id: videoRow.dataset.selectPlacement };
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", videoRow.dataset.selectPlacement);
      videoRow.classList.add("dragging");
      return;
    }
    const lib = event.target.closest?.(".h3sp-lib-item[data-library-kind]");
    const assigned = event.target.closest?.(".h3sp-asset[data-asset-kind]");
    if (lib) {
      this.dragAsset = { source: "library", kind: lib.dataset.libraryKind, id: lib.dataset.libraryId };
      event.dataTransfer.effectAllowed = "copy";
      event.dataTransfer.setData("text/plain", lib.dataset.libraryId);
      return;
    }
    if (assigned) {
      this.dragAsset = { source: "shot", kind: assigned.dataset.assetKind, id: assigned.dataset.assetId };
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", assigned.dataset.assetId);
      assigned.classList.add("dragging");
    }
  }

  onDragOver(event) {
    const hasFiles = Array.from(event.dataTransfer?.types || []).includes("Files");
    if (hasFiles) {
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = "copy";
      return;
    }
    if (!this.dragAsset) return;
    const d = this.dragAsset;
    if (d.source === "shotcard") {
      const card = event.target.closest?.(".h3sp-card[data-shot-id]");
      if (!card || card.dataset.shotId === d.id) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = "move";
      const rect = card.getBoundingClientRect();
      const after = event.clientY >= rect.top + rect.height / 2;
      this.clearDragMarks(true);
      card.classList.add(after ? "drop-after" : "drop-before");
      return;
    }
    if (d.source === "video_row") {
      const row = event.target.closest?.(".h3sp-tl-row[data-select-placement]");
      if (!row || row.dataset.selectPlacement === d.id) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = "move";
      const rect = row.getBoundingClientRect();
      const after = event.clientY >= rect.top + rect.height / 2;
      this.clearDragMarks(true);
      row.classList.add(after ? "drop-after" : "drop-before");
      return;
    }
    const zone = event.target.closest?.("[data-drop-kind], [data-asset-kind]");
    const kind = zone?.dataset.dropKind || zone?.dataset.assetKind;
    if (!kind) return;
    const ok = (d.kind === "videos" && kind === "videos") ||
      (d.kind === kind && ["images", "audios"].includes(kind));
    if (!ok) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = d.source === "library" ? "copy" : "move";
    if (event.target.closest?.(".h3sp-asset") && d.source === "shot") {
      const target = event.target.closest(".h3sp-asset");
      const rect = target.getBoundingClientRect();
      const after = event.clientX >= rect.left + rect.width / 2;
      this.clearDragMarks(true);
      target.classList.add(after ? "drop-after" : "drop-before");
    }
  }

  onDragLeave(event) {
    const zone = event.target.closest?.(".h3sp-assets.drop-over");
    if (zone && !zone.contains(event.relatedTarget)) zone.classList.remove("drop-over");
  }

  async onDrop(event) {
    const hasFiles = Array.from(event.dataTransfer?.types || []).includes("Files");
    if (hasFiles) {
      event.preventDefault();
      event.stopPropagation();
      const zone = event.target.closest?.("[data-drop-kind]");
      const zoneKind = zone?.dataset.dropKind;
      let dropTime = null;
      if (zoneKind === "videos") {
        const track = event.target.closest?.(".h3sp-timeline-track");
        if (track) {
          const rect = track.getBoundingClientRect();
          dropTime = clamp((event.clientX - rect.left) / rect.width, 0, 1) * targetSeconds(this.activeShot);
        }
      }
      for (const file of Array.from(event.dataTransfer.files || [])) {
        const kind = file.type.startsWith("image/") ? "image" : file.type.startsWith("audio/") ? "audio" : file.type.startsWith("video/") ? "video" : null;
        if (!kind) { this.setStatus(`不支援的檔案類型：${file.name}`, "err"); continue; }
        const libKind = UPLOAD_KIND_TO_LIB[kind];
        const autoAssign = !!zoneKind && ((zoneKind === libKind) || (zoneKind === "videos" && kind === "video"));
        await this.addFile(kind, file, autoAssign, dropTime);
      }
      return;
    }
    if (!this.dragAsset) return;
    event.preventDefault();
    event.stopPropagation();
    const d = this.dragAsset;
    const shot = this.activeShot;
    if (d.source === "shotcard") {
      const card = event.target.closest?.(".h3sp-card[data-shot-id]");
      if (card && card.dataset.shotId !== d.id) {
        const rect = card.getBoundingClientRect();
        const after = event.clientY >= rect.top + rect.height / 2;
        this.reorderShotCards(d.id, card.dataset.shotId, after);
      }
      this.clearDragMarks();
      return;
    }
    if (d.source === "video_row") {
      const row = event.target.closest?.(".h3sp-tl-row[data-select-placement]");
      if (row && row.dataset.selectPlacement !== d.id) {
        const rect = row.getBoundingClientRect();
        const after = event.clientY >= rect.top + rect.height / 2;
        this.reorderVideoRows(d.id, row.dataset.selectPlacement, after);
      }
      this.clearDragMarks();
      return;
    }
    const zone = event.target.closest?.("[data-drop-kind], [data-asset-kind]");
    const kind = zone?.dataset.dropKind || zone?.dataset.assetKind;
    if (d.source === "library") {
      if (d.kind === "videos" && kind === "videos") {
        let dropTime = null;
        const track = event.target.closest?.(".h3sp-timeline-track");
        if (track) {
          const rect = track.getBoundingClientRect();
          dropTime = clamp((event.clientX - rect.left) / rect.width, 0, 1) * targetSeconds(shot);
        }
        this.clearDragMarks();
        this.addVideoPlacement(d.id, dropTime);
      } else if (d.kind === kind && ["images", "audios"].includes(kind)) {
        this.clearDragMarks();
        this.addLibraryToShot(kind, d.id);
      } else this.clearDragMarks();
      return;
    }
    if (d.source === "shot") {
      const listName = d.kind === "images" ? "image_ids" : "audio_ids";
      const list = shot[listName];
      if (!Array.isArray(list) || kind !== d.kind) return this.clearDragMarks();
      const from = list.indexOf(d.id);
      if (from < 0) return this.clearDragMarks();
      list.splice(from, 1);
      const targetEl = event.target.closest?.(".h3sp-asset");
      let to = list.length;
      if (targetEl?.dataset.assetId && targetEl.dataset.assetId !== d.id) {
        const idx = list.indexOf(targetEl.dataset.assetId);
        if (idx >= 0) {
          const rect = targetEl.getBoundingClientRect();
          to = idx + (event.clientX >= rect.left + rect.width / 2 ? 1 : 0);
        }
      }
      list.splice(clamp(to, 0, list.length), 0, d.id);
      this.clearDragMarks();
      this.renderEditor();
      this.syncState(true);
      this.setStatus(`已更新 ${shot.name} 的參考${d.kind === "images" ? "圖片" : "音訊"}順序。`);
    }
  }

  clearDragMarks(keepDrag = false) {
    this.root.querySelectorAll(".dragging,.drop-before,.drop-after,.drop-over").forEach((el) => {
      el.classList.remove("drop-before", "drop-after", "drop-over");
      if (!keepDrag) el.classList.remove("dragging");
    });
    if (!keepDrag) this.dragAsset = null;
  }

  reorderShotCards(fromId, targetId, after) {
    const shots = this.state.shots;
    const from = shots.findIndex((s) => s.id === fromId);
    if (from < 0 || fromId === targetId) return;
    const [moved] = shots.splice(from, 1);
    let to = shots.findIndex((s) => s.id === targetId);
    if (to < 0) to = shots.length;
    else to += after ? 1 : 0;
    shots.splice(clamp(to, 0, shots.length), 0, moved);
    this.renderCards();
    this.syncState(true);
    this.setStatus(`已調整鏡頭企劃卡順序；目前編輯 ${this.activeShot.name} 不變。`, "ok");
  }

  reorderVideoRows(fromId, targetId, after) {
    const shot = this.activeShot;
    const ordered = this.sortedPlacements(shot);
    const from = ordered.findIndex((p) => p.id === fromId);
    if (from < 0 || fromId === targetId) return;
    const slots = ordered.map((p) => Number(p.start) || 0).sort((a, b) => a - b);
    const [moved] = ordered.splice(from, 1);
    let to = ordered.findIndex((p) => p.id === targetId);
    if (to < 0) to = ordered.length;
    else to += after ? 1 : 0;
    ordered.splice(clamp(to, 0, ordered.length), 0, moved);
    const total = targetSeconds(shot);
    for (let i = 0; i < ordered.length; i++) {
      const p = ordered[i];
      p.start = slots[i];
      if (i > 0 && p.start <= ordered[i - 1].start) {
        p.start = Math.min(Math.max(0, total - MIN_VIDEO_SECONDS), ordered[i - 1].start + 0.001);
      }
      const asset = this.asset("videos", p.asset_id);
      const maxSource = Number(asset?.duration || 0);
      p.duration = clamp(Number(p.duration), MIN_VIDEO_SECONDS, Math.max(MIN_VIDEO_SECONDS, Math.min(maxSource > 0 ? maxSource - p.trim_start : total, total - p.start)));
    }
    this.selectedPlacementId = fromId;
    this.renderEditor();
    this.syncState(true);
    this.setStatus(`已調整 ${shot.name} 的 <Video N> 順序（同步交換時間軸位置）。`, "ok");
  }

  async refreshLinks() {
    hideNativeStateWidget(this.node, this.stateWidget);
    try {
      const nodes = app.graph?._nodes || [];
      const pickers = nodes.filter((n) => ["MiniMaxClipBinTreePicker", "MiniMaxClipBinPicker", "PrefixStreamClipBinPicker"].includes(n.type));
      const bridge = nodes.find((n) => n.type === "MiniMaxH3BranchShotSampler");
      const carryFrames = Number(bridge?.widgets?.find?.((w) => w.name === "overlap_frames")?.value ?? 39) || 39;
      if (!pickers.length) return this.setLinkState({ carryFrames });
      const counts = {};
      let parentPlanId = "", parentPlanName = "", parentClipId = "";
      for (const picker of pickers) {
        const project = String(picker.widgets?.find((w) => w.name === "project_name")?.value || "Default_Project");
        const selection = String(picker.widgets?.find((w) => w.name === "clip_selection")?.value || "latest").trim();
        const response = await api.fetchApi(`/minimax/clip_bin/list?project=${encodeURIComponent(project)}`);
        if (!response.ok) continue;
        const data = await response.json();
        const clips = Array.isArray(data.clips) ? data.clips : [];
        for (const clip of clips) if (clip.source_plan_id) counts[clip.source_plan_id] = (counts[clip.source_plan_id] || 0) + 1;
        let parent = null;
        if (["latest", "auto", "", "0", "default"].includes(selection.toLowerCase())) parent = clips[0] || null;
        else parent = clips.find((c) => c.clip_id === selection) || clips.find((c) => String(c.clip_id).includes(selection) || String(c.shot_tag || "") === selection) || null;
        if (parent && !parentClipId) {
          parentClipId = parent.clip_id || "";
          parentPlanId = parent.source_plan_id || "";
          parentPlanName = parent.source_plan_name || "";
        }
      }
      this.setLinkState({ counts, parentPlanId, parentPlanName, parentClipId, carryFrames: parentClipId ? carryFrames : 0 });
    } catch {
      // Optional link decoration only; never break editing.
    }
  }

  setLinkState(next) {
    const normalized = {
      counts: next.counts || {}, parentPlanId: next.parentPlanId || "", parentPlanName: next.parentPlanName || "",
      parentClipId: next.parentClipId || "", carryFrames: Number(next.carryFrames || 0),
    };
    const key = JSON.stringify(normalized);
    if (key === this._linkKey) return;
    this._linkKey = key;
    this.linkState = normalized;
    window.__h3ShotPlannerLink = {
      parentClipId: normalized.parentClipId,
      parentPlanId: normalized.parentPlanId,
      parentPlanName: normalized.parentPlanName,
      counts: normalized.counts,
      timestamp: Date.now(),
    };
    this.renderCards();
    this.updateTimelineDOM();
  }

  destroy() {
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.pollTimer = null;
    document.removeEventListener("pointermove", this.onDocPointerMove);
    document.removeEventListener("pointerup", this.onDocPointerUp);
    document.removeEventListener("pointercancel", this.onDocPointerUp);
  }
}

function hideNativeStateWidget(node, widget) {
  const root = node.__h3spRoot || null;
  const hideNode = (el) => {
    if (!el || (root && (el === root || el.contains?.(root) || root.contains?.(el)))) return;
    el.classList?.add("h3sp-native-hidden");
    el.style.setProperty("display", "none", "important");
    el.style.setProperty("visibility", "hidden", "important");
    el.style.setProperty("pointer-events", "none", "important");
    el.style.setProperty("height", "0px", "important");
    el.style.setProperty("min-height", "0px", "important");
    el.style.setProperty("max-height", "0px", "important");
    el.style.setProperty("margin", "0px", "important");
    el.style.setProperty("padding", "0px", "important");
    el.style.setProperty("overflow", "hidden", "important");
  };
  if (widget) {
    widget.type = "hidden";
    widget.computeSize = () => [0, 0];
    widget.last_y = 0;
    const el = widget.element || widget.inputEl;
    if (el) {
      hideNode(el);
      const host = el.closest?.(".dom-widget") || el.parentElement;
      hideNode(host);
    }
  }
  if (!node || root === null) return;
  // ComfyUI 0.49 hide visibility via `hidden`, not just legacy `type`.
  // If the native planner_state widget stays in getLayoutWidgets(), it pushes
  // the custom DOM widget down and creates a large empty area above the UI.
  for (const w of node.widgets || []) {
    if (w.name === "shot_planner_ui") {
      w.hidden = false;
      continue;
    }
    if (w.name === "planner_state") {
      w.hidden = true;
      w.type = "hidden";
      w.computeSize = () => [0, 0];
      w.computedHeight = 0;
      w.y = 0;
    }
  }
  node.arrange?.();
  node.setDirtyCanvas?.(true, true);
  // ComfyUI 0.49's Vue/native textarea renderer may not expose widget.element.
  // Hide any textarea in this node that is outside our custom .h3sp root.
  const containers = new Set();
  for (const sel of [
    `[node-id="${node.id}"][node-type="MiniMaxH3ShotPlanner"]`,
    `[data-node-id="${node.id}"]`,
  ]) {
    document.querySelectorAll(sel).forEach((el) => containers.add(el));
  }
  // The custom DOM widget host is a sibling of the native widget host in the
  // classic renderer; hide any sibling textarea wrapper that is not our UI.
  let host = root.closest?.(".dom-widget") || root.parentElement;
  if (host?.parentElement) {
    for (const sibling of host.parentElement.children) {
      if (sibling === host || sibling.contains(root) || root.contains(sibling)) continue;
      const hasNativeText = sibling.querySelector?.("textarea, input, [contenteditable='true']");
      if (hasNativeText && !sibling.querySelector?.(".h3sp")) {
        hideNode(sibling.querySelector("textarea, input, [contenteditable='true']"));
        hideNode(sibling);
      }
    }
  }
  for (const container of containers) {
    if (container.contains(root) && container.querySelector(".h3sp") === root) {
      container.querySelectorAll("textarea, input, [contenteditable='true']").forEach((el) => {
        if (!root.contains(el)) {
          hideNode(el);
          hideNode(el.closest?.(".dom-widget") || el.parentElement);
        }
      });
      // Some frontend versions wrap each native widget in a dedicated layer.
      container.querySelectorAll(".dom-widget, .comfy-widget").forEach((el) => {
        if (el !== host && !el.contains(root) && !root.contains(el)) {
          if (el.querySelector?.("textarea") || el.textContent?.includes("planner_state") || el.textContent?.includes("Serialized independent shot cards")) {
            hideNode(el);
          }
        }
      });
    }
  }
}

app.registerExtension({
  name: EXT_NAME,
  async beforeRegisterNodeDef(nodeType, nodeData) {
    if (nodeData.name !== NODE_TYPE) return;
    installCss();
    const originalCreated = nodeType.prototype.onNodeCreated;
    nodeType.prototype.onNodeCreated = function () {
      const result = originalCreated?.apply(this, arguments);
      const stateWidget = this.widgets?.find((w) => w.name === "planner_state");
      hideNativeStateWidget(this, stateWidget);
      this.size = [Math.max(Number(this.size?.[0]) || 0, 1200), Math.max(Number(this.size?.[1]) || 0, 1080)];
      const root = document.createElement("div");
      root.className = "h3sp";
      this.__h3spRoot = root;
      const domWidget = this.addDOMWidget("shot_planner_ui", "div", root, { serialize: false, hideOnZoom: false });
      this.__h3spWidget = domWidget;
      domWidget.computeSize = (width) => [
        Math.max(820, (Number(this.size?.[0]) || width || 1200) - 20),
        PANEL_HEIGHT,
      ];
      this.__h3sp = new ShotPlannerUI(this, root, stateWidget);
      for (const delay of [0, 80, 300, 900]) setTimeout(() => hideNativeStateWidget(this, stateWidget), delay);
      requestAnimationFrame(() => {
        this.setSize?.([Math.max(1200, Number(this.size?.[0]) || 0), Math.max(1080, Number(this.size?.[1]) || 0)]);
        this.setDirtyCanvas?.(true, true);
      });
      return result;
    };
    const originalResize = nodeType.prototype.onResize;
    nodeType.prototype.onResize = function () {
      const result = originalResize?.apply(this, arguments);
      hideNativeStateWidget(this, this.widgets?.find((w) => w.name === "planner_state"));
      this.setDirtyCanvas?.(true, true);
      return result;
    };
    const originalConfigure = nodeType.prototype.onConfigure;
    nodeType.prototype.onConfigure = function () {
      const result = originalConfigure?.apply(this, arguments);
      setTimeout(() => {
        hideNativeStateWidget(this, this.widgets?.find((w) => w.name === "planner_state"));
        this.__h3sp?.reload();
      }, 0);
      return result;
    };
    const originalRemoved = nodeType.prototype.onRemoved;
    nodeType.prototype.onRemoved = function () {
      this.__h3sp?.destroy();
      return originalRemoved?.apply(this, arguments);
    };
  },
});
