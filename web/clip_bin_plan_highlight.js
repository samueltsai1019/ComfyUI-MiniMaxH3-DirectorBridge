import { app } from "/scripts/app.js";
import { api } from "/scripts/api.js";

/**
 * Companion frontend for PrefixStream Clip Bin.
 *
 * It does not patch PrefixStream's source. It observes the existing Tree
 * canvas/Deck DOM, captures the camera translate/scale used by
 * clip_bin_picker.js, and paints a pointer-transparent overlay:
 *   cyan  = clips generated from the active Shot Planner card
 *   orange dashed = current Tree parent / continuation source
 */

const CAMERA = new WeakMap();
const CONTROLLERS = new WeakMap();
const DPR = () => Math.min(Math.max(window.devicePixelRatio || 1, 2), 3);
const TREE_CARD_W = 224;
const TREE_CARD_H = 162;
const TREE_MIN_WIDTH = 1080;
const TREE_MIN_HEIGHT = 800;
const TREE_PANEL_HEIGHT = 760;

function installCameraHook() {
  if (window.__h3spCameraHook) return;
  window.__h3spCameraHook = true;
  const proto = CanvasRenderingContext2D.prototype;
  const origTranslate = proto.translate;
  const origScale = proto.scale;
  proto.translate = function (x, y) {
    if (this.canvas?.classList?.contains("minimax-tree-canvas")) {
      const st = CAMERA.get(this.canvas) || {};
      st.camX = Number(x) || 0;
      st.camY = Number(y) || 0;
      CAMERA.set(this.canvas, st);
    }
    return origTranslate.call(this, x, y);
  };
  proto.scale = function (x, y) {
    if (this.canvas?.classList?.contains("minimax-tree-canvas")) {
      const st = CAMERA.get(this.canvas) || {};
      st.zoom = Number(x) || 1;
      CAMERA.set(this.canvas, st);
    }
    return origScale.call(this, x, y);
  };
}

function injectStyle() {
  if (document.getElementById("h3sp-plan-highlight-style")) return;
  const style = document.createElement("style");
  style.id = "h3sp-plan-highlight-style";
  style.textContent = `
    .minimax-clip-bin-tree-container { position: relative !important; }
    canvas.h3sp-plan-overlay { position:absolute; inset:0; pointer-events:none; z-index:7; }
    .minimax-clip-card.h3sp-plan-match {
      outline: 3px solid #38d6ff !important;
      outline-offset: 2px;
      box-shadow: 0 0 0 2px rgba(56,214,255,.22), 0 0 18px rgba(56,214,255,.25) !important;
    }
    .minimax-clip-card.h3sp-parent-clip {
      outline: 3px dashed #ffad42 !important;
      outline-offset: 4px;
    }
    .minimax-clip-card.h3sp-plan-match::after {
      content: attr(data-h3sp-plan);
      position: absolute; top: 5px; left: 5px; z-index: 40;
      padding: 2px 7px; border-radius: 999px;
      color: #062433; background: #38d6ff; border: 1px solid #d8f8ff;
      font: 800 10px/1.35 Inter, "Noto Sans TC", system-ui, sans-serif;
      box-shadow: 0 2px 7px rgba(0,0,0,.4); pointer-events: none;
    }
    .minimax-clip-card.h3sp-parent-clip::before {
      content: "父段";
      position: absolute; top: 5px; right: 5px; z-index: 40;
      padding: 2px 7px; border-radius: 999px;
      color: #3b2503; background: #ffad42; border: 1px solid #ffe7bd;
      font: 800 10px/1.35 Inter, "Noto Sans TC", system-ui, sans-serif;
      pointer-events: none;
    }
    .minimax-proj-popover .minimax-project-pill { position: relative !important; padding-right: 25px !important; }
    .h3sp-project-delete {
      position: absolute; right: 4px; top: 50%; transform: translateY(-50%);
      width: 17px; height: 17px; border-radius: 50%;
      display: inline-flex; align-items: center; justify-content: center;
      color: #ffd0d0; background: rgba(100, 22, 22, .75); border: 1px solid rgba(255, 120, 120, .55);
      font: 800 12px/1 Inter, system-ui, sans-serif; cursor: pointer; z-index: 5;
    }
    .h3sp-project-delete:hover { background: #b91c1c; color: #fff; border-color: #fecaca; }
  `;
  document.head.appendChild(style);
}

function activePlannerState() {
  const active = window.__h3ShotPlannerActive || {};
  const links = window.__h3ShotPlannerLink || {};
  return {
    planId: active.planId || "",
    planName: active.planName || "",
    parentClipId: links.parentClipId || "",
  };
}

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function findParts(node) {
  const widget = node.widgets?.find((w) => w.name === "clip_bin_gallery");
  const root = widget?.element || widget?.inputEl || null;
  if (!root?.querySelector) return null;
  const container = root.classList?.contains("minimax-clip-bin-container")
    ? root
    : root.querySelector?.(".minimax-clip-bin-container") || root;
  const deck = container.querySelector?.(".minimax-clip-bin-deck");
  const treeContainer = container.querySelector?.(".minimax-clip-bin-tree-container");
  const treeCanvas = container.querySelector?.(".minimax-tree-canvas");
  if (!deck || !treeContainer || !treeCanvas) return null;
  return { root, container, deck, treeContainer, treeCanvas };
}

function ensureOverlay(parts) {
  let overlay = parts.treeContainer.querySelector("canvas.h3sp-plan-overlay");
  if (!overlay) {
    overlay = document.createElement("canvas");
    overlay.className = "h3sp-plan-overlay";
    parts.treeContainer.appendChild(overlay);
  }
  return overlay;
}

function patchClipBinSize(node, parts) {
  // Force all native PrefixStream widgets to be layout-hidden and let
  // LiteGraph re-arrange the visible DOM widget directly below the node slots.
  // Some PrefixStream builds only changed type="hidden"; ComfyUI 0.49 checks
  // the `hidden` visibility flag when calculating widget.y.
  for (const w of node.widgets || []) {
    if (w.name === "clip_bin_gallery") {
      w.hidden = false;
      continue;
    }
    w.hidden = true;
    w.type = "hidden";
    w.computeSize = () => [0, 0];
    w.computedHeight = 0;
    w.y = 0;
  }
  node.arrange?.();
  const widget = node.widgets?.find((w) => w.name === "clip_bin_gallery");
  if (!widget) return;
  node.properties ||= {};
  const currentH = Math.max(TREE_MIN_HEIGHT, Number(node.size?.[1]) || TREE_MIN_HEIGHT);
  const currentW = Math.max(TREE_MIN_WIDTH, Number(node.size?.[0]) || TREE_MIN_WIDTH);
  if (!widget.__h3spInitialSizeSet) {
    widget.__h3spInitialSizeSet = true;
    if (Number(node.size?.[1] || 0) < TREE_MIN_HEIGHT || Number(node.size?.[0] || 0) < TREE_MIN_WIDTH) {
      node.setSize?.([currentW, currentH]);
    }
  }
  if (!widget.__h3spSizePatched) {
    widget.__h3spSizePatched = true;
    widget.computeSize = (width) => {
      const panelW = Math.max(TREE_MIN_WIDTH - 24, (Number(node.size?.[0]) || Number(width) || TREE_MIN_WIDTH) - 24);
      return [panelW, TREE_PANEL_HEIGHT];
    };
  }
  if (parts?.container) {
    parts.container.style.minHeight = "0";
    parts.container.style.maxHeight = "100%";
    parts.container.style.height = "100%";
    parts.container.style.overflow = "hidden";
  }
  if (parts?.treeContainer) {
    parts.treeContainer.style.minHeight = "0";
    parts.treeContainer.style.maxHeight = "100%";
    parts.treeContainer.style.overflow = "hidden";
  }
}

function enhanceProjectDeleteButtons(node, parts) {
  const popover = parts.container?.querySelector?.(".minimax-proj-popover");
  if (!popover) return;
  for (const pill of popover.querySelectorAll(".minimax-project-pill")) {
    if (pill.querySelector(".h3sp-project-delete")) continue;
    const nameEl = pill.querySelector(".minimax-project-pill-name");
    const project = String(nameEl?.textContent || "").trim();
    if (!project) continue;
    const countText = String(pill.querySelector(".minimax-project-pill-count")?.textContent || "").trim();
    const count = Number(countText) || 0;
    const del = document.createElement("span");
    del.className = "h3sp-project-delete";
    del.textContent = "×";
    del.title = `永久刪除專案「${project}」及其所有 Clip`;
    del.setAttribute("role", "button");
    del.addEventListener("pointerdown", (e) => e.stopPropagation());
    del.addEventListener("click", async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const msg = `確定永久刪除專案「${project}」？\n\n此操作會刪除該專案的全部 ${count} 個 Clip（latent、MP4、縮圖與 metadata），無法復原。\n\n請確認目前沒有正在生成或匯出的工作。`;
      if (!confirm(msg)) return;
      try {
        del.textContent = "…";
        const res = await api.fetchApi("/h3_shot_planner/clip_bin_projects/delete", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ project }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) throw new Error(data.error || `HTTP ${res.status}`);
        const projectWidget = node.widgets?.find((w) => w.name === "project_name");
        if (projectWidget && String(projectWidget.value || "") === project) {
          const next = data.default_project || data.remaining_projects?.[0] || "Default_Project";
          projectWidget.value = next;
          projectWidget.callback?.(next);
        }
        setTimeout(() => node._minimaxReloadClips?.(), 250);
        window.dispatchEvent(new CustomEvent("h3-shot-planner-selected", { detail: { deletedProject: project } }));
      } catch (error) {
        console.error("[H3 Shot Planner] delete project failed", error);
        alert(`刪除專案失敗：${error.message || error}`);
        del.textContent = "×";
      }
    });
    pill.appendChild(del);
  }
}

function deckClipIdFromCard(card) {
  const name = card.querySelector(".minimax-clip-shot-name");
  const title = String(name?.title || "");
  const m = title.match(/\(([^()]+)\)\s*$/);
  return m ? m[1] : "";
}

function updateDeck(parts, clipsById, state) {
  for (const card of parts.deck.querySelectorAll(".minimax-clip-card")) {
    if (card.classList.contains("auto-card") || card.classList.contains("initial-card") || card.classList.contains("ghost-next-card")) continue;
    const clipId = deckClipIdFromCard(card);
    const clip = clipsById.get(clipId) || null;
    const isPlan = Boolean(state.planId && clip?.source_plan_id === state.planId);
    const isParent = Boolean(state.parentClipId && clipId === state.parentClipId);
    card.classList.toggle("h3sp-plan-match", isPlan);
    card.classList.toggle("h3sp-parent-clip", isParent);
    if (isPlan) card.dataset.h3spPlan = `企劃 ${clip.source_plan_name || state.planName || ""}`.trim();
    else delete card.dataset.h3spPlan;
  }
}

function drawTreeOverlay(parts, node, state) {
  const overlay = ensureOverlay(parts);
  const cssW = parts.treeCanvas.clientWidth || parts.treeContainer.clientWidth || 0;
  const cssH = parts.treeCanvas.clientHeight || parts.treeContainer.clientHeight || 0;
  if (!cssW || !cssH) return;
  const dpr = DPR();
  const targetW = Math.round(cssW * dpr);
  const targetH = Math.round(cssH * dpr);
  if (overlay.width !== targetW || overlay.height !== targetH) {
    overlay.width = targetW;
    overlay.height = targetH;
    overlay.style.width = `${cssW}px`;
    overlay.style.height = `${cssH}px`;
  }
  const ctx = overlay.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);
  const scene = node._minimaxTreeScene;
  const cam = CAMERA.get(parts.treeCanvas);
  if (!scene || !cam || !Array.isArray(scene.placed) || !scene.placed.length) return;
  const zoom = Number(cam.zoom) || 1;
  const camX = Number(cam.camX) || 0;
  const camY = Number(cam.camY) || 0;
  let parentId = "";
  const selRaw = String(scene.currentSelection || "latest").trim();
  if (!["latest", "auto", "", "0", "default", "initial"].includes(selRaw.toLowerCase())) parentId = selRaw;
  else if (scene.latestActiveId) parentId = scene.latestActiveId;
  if (state.parentClipId) parentId = state.parentClipId;

  for (const entry of scene.placed) {
    const clip = entry.item?.clip;
    if (!clip) continue;
    const x = camX + Number(entry.x) * zoom;
    const y = camY + Number(entry.y) * zoom;
    const w = TREE_CARD_W * zoom;
    const h = TREE_CARD_H * zoom;
    if (x + w < 0 || y + h < 0 || x > cssW || y > cssH) continue;
    const isPlan = Boolean(state.planId && clip.source_plan_id === state.planId);
    const isParent = Boolean(parentId && clip.clip_id === parentId);
    if (isPlan) {
      ctx.save();
      roundRect(ctx, x - 5, y - 5, w + 10, h + 10, 16 * zoom);
      ctx.strokeStyle = "#38d6ff";
      ctx.lineWidth = 3;
      ctx.shadowColor = "rgba(56,214,255,.55)";
      ctx.shadowBlur = 12;
      ctx.stroke();
      ctx.shadowBlur = 0;
      const label = `企劃 ${clip.source_plan_name || state.planName || ""}`.trim();
      ctx.font = "800 11px Inter, 'Noto Sans TC', system-ui, sans-serif";
      const tw = ctx.measureText(label).width;
      const lx = x - 5;
      const ly = Math.max(2, y - 27);
      roundRect(ctx, lx, ly, tw + 16, 21, 10);
      ctx.fillStyle = "#38d6ff";
      ctx.fill();
      ctx.fillStyle = "#062433";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(label, lx + 8, ly + 10.5);
      ctx.restore();
    }
    if (isParent) {
      ctx.save();
      ctx.setLineDash([7, 5]);
      roundRect(ctx, x - 10, y - 10, w + 20, h + 20, 18 * zoom);
      ctx.strokeStyle = "#ffad42";
      ctx.lineWidth = 2.6;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.font = "800 10px Inter, 'Noto Sans TC', system-ui, sans-serif";
      const label = "父段";
      const tw = ctx.measureText(label).width;
      roundRect(ctx, x + w - tw - 19, y - 25, tw + 16, 19, 9);
      ctx.fillStyle = "#ffad42";
      ctx.fill();
      ctx.fillStyle = "#3b2503";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(label, x + w - tw - 11, y - 15.5);
      ctx.restore();
    }
  }
}

function attach(node) {
  if (CONTROLLERS.has(node)) return;
  const ctrl = {
    node,
    parts: null,
    clipsById: new Map(),
    project: "",
    fetchedAt: 0,
    fetching: false,
    timer: null,
  };
  CONTROLLERS.set(node, ctrl);
  const tick = async () => {
    if (!ctrl.parts) ctrl.parts = findParts(node);
    if (ctrl.parts) {
      patchClipBinSize(node, ctrl.parts);
      enhanceProjectDeleteButtons(node, ctrl.parts);
      const projectWidget = node.widgets?.find((w) => w.name === "project_name");
      const project = String(projectWidget?.value || "Default_Project");
      const now = Date.now();
      if (!ctrl.fetching && (project !== ctrl.project || now - ctrl.fetchedAt > 1200)) {
        ctrl.fetching = true;
        ctrl.project = project;
        try {
          const res = await api.fetchApi(`/minimax/clip_bin/list?project=${encodeURIComponent(project)}`);
          if (res.ok) {
            const data = await res.json();
            ctrl.clipsById = new Map((data.clips || []).map((c) => [c.clip_id, c]));
          }
        } catch { /* ignore transient API errors */ }
        ctrl.fetching = false;
        ctrl.fetchedAt = Date.now();
      }
      const state = activePlannerState();
      try {
        updateDeck(ctrl.parts, ctrl.clipsById, state);
        drawTreeOverlay(ctrl.parts, node, state);
      } catch (error) {
        console.debug("[H3 planner highlight]", error);
      }
    }
  };
  ctrl.timer = setInterval(tick, 180);
  setTimeout(tick, 0);
}

function detach(node) {
  const ctrl = CONTROLLERS.get(node);
  if (!ctrl) return;
  if (ctrl.timer) clearInterval(ctrl.timer);
  const overlay = ctrl.parts?.treeContainer?.querySelector?.("canvas.h3sp-plan-overlay");
  overlay?.remove();
  CONTROLLERS.delete(node);
}

window.addEventListener("h3-shot-planner-selected", () => {
  for (const [node] of CONTROLLERS) {
    const ctrl = CONTROLLERS.get(node);
    // timer tick draws immediately enough (180 ms); this event also nudges API refresh.
    ctrl.fetchedAt = 0;
  }
});

installCameraHook();
injectStyle();

app.registerExtension({
  name: "MiniMaxH3.ClipBinPlanHighlight",
  async beforeRegisterNodeDef(nodeType, nodeData) {
    if (!["MiniMaxClipBinTreePicker", "MiniMaxClipBinPicker", "PrefixStreamClipBinPicker"].includes(nodeData.name)) return;
    const origCreated = nodeType.prototype.onNodeCreated;
    nodeType.prototype.onNodeCreated = function () {
      const result = origCreated?.apply(this, arguments);
      setTimeout(() => attach(this), 0);
      return result;
    };
    const origConfigure = nodeType.prototype.onConfigure;
    nodeType.prototype.onConfigure = function () {
      const result = origConfigure?.apply(this, arguments);
      setTimeout(() => {
        if (!CONTROLLERS.has(this)) attach(this);
        const ctrl = CONTROLLERS.get(this);
        if (ctrl) { ctrl.parts = null; ctrl.fetchedAt = 0; }
      }, 100);
      return result;
    };
    const origResize = nodeType.prototype.onResize;
    nodeType.prototype.onResize = function () {
      const result = origResize?.apply(this, arguments);
      return result;
    };
    const origRemoved = nodeType.prototype.onRemoved;
    nodeType.prototype.onRemoved = function () {
      detach(this);
      return origRemoved?.apply(this, arguments);
    };
  },
});
