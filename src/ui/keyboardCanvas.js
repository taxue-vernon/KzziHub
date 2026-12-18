/**
 * KZZI M HUB Web — Proportional Vector Keyboard Canvas & 60fps Live RGB Engine
 * Renders any of the 55 KZZI keyboards from normalized KB.ini layout coordinates,
 * including ISO L-shaped Enter polygons, rotary encoder virtual controls, and mini TFT screens.
 */

import { escapeHtml } from "./i18nHelper.js";

function hsvToRgb(h, s, v) {
  const hh = ((h % 360) + 360) % 360;
  const c = v * s;
  const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
  const m = v - c;
  let r = 0, g = 0, b = 0;
  if (hh < 60) { r = c; g = x; }
  else if (hh < 120) { r = x; g = c; }
  else if (hh < 180) { g = c; b = x; }
  else if (hh < 240) { g = x; b = c; }
  else if (hh < 300) { r = x; b = c; }
  else { r = c; b = x; }
  return [
    Math.round((r + m) * 255),
    Math.round((g + m) * 255),
    Math.round((b + m) * 255),
  ];
}

function hexToRgb(hex) {
  const clean = String(hex || "#00e0ff").replace("#", "");
  if (clean.length !== 6) return [0, 224, 255];
  const num = parseInt(clean, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

const wrap = (value, length = 1) => ((value % length) + length) % length;
const falloff = (distance, width) => Math.max(0, 1 - Math.abs(distance) / width);
const TAU = 2 * Math.PI;
// Calibrated KZZI K68 hardware speed multipliers (level 1 = slowest, 4 = K68 default/fastest, 5 = Fw=0 max)
const HW_SPEED_FACTORS = Object.freeze([0.35, 0.45, 0.62, 0.80, 1.00, 1.22]);
// 7-color breathing cycle stepped cleanly at the dark valley between breaths (matching K68 rainbow breathing)
const BREATH_RAINBOW_HUES = Object.freeze([0, 32, 58, 128, 185, 228, 288]);

function resolveHwSpeedFactor(speedLevel) {
  const idx = Math.max(1, Math.min(5, Math.round(Number(speedLevel ?? 4))));
  return HW_SPEED_FACTORS[idx] ?? 1.0;
}

const MODIFIER_VKS = new Set([
  0x08, 0x09, 0x0d, 0x14, 0x1b, 0x20,
  0xa0, 0xa1, 0xa2, 0xa3, 0xa4, 0xa5,
  0x5b, 0x5c, 0x5d, 0xfa, 0xfb,
]);

export class KeyboardCanvas {
  constructor(hostEl, tooltipEl, callbacks = {}) {
    this.hostEl = hostEl;
    this.tooltipEl = tooltipEl;
    this.callbacks = callbacks;
    this.decorative = Boolean(callbacks.decorative);

    this.layout = null;
    this.device = null;
    this.mode = "keymap"; // 'keymap' | 'lighting'
    this.activeLayer = 0;
    this.selectedSlotIndex = 0;

    // Painter state for Custom RGB mode
    this.painterEnabled = false;
    this.painterTool = "brush"; // 'brush' | 'box' | 'eraser'
    this.paintColorHex = "#60a5fa";
    this.paintSelectedSlots = new Set();
    this.isPointerPainting = false;
    this.marqueeStart = null;
    this.marqueeEl = null;

    // Live RGB state
    this.lightingState = {
      modeId: 1,
      effectKind: "rainbow_wave",
      brightness: 4, // 0..4
      speed: 3, // 1..5
      direction: 0, // 0:right, 1:left, 2:down, 3:up
      rainbow: true,
      colorHex: "#00e0ff",
      isCustom: false,
      isOff: false,
    };
    this.customRgbByMatrix = new Map(); // matrixIndex -> '#rrggbb'
    this.ripples = []; // [{ nx, ny, rowIdx, colIdx, slotIndex, t0, releasedAt, hue }]
    this.pressedSlots = new Set();
    this._pressHueCursor = 195;
    this._animTime = 0;
    this._lastFrameMs = null;
    this.devMode = false;

    // Key DOM element cache
    this.keyElsBySlot = new Map();
    this.renderItems = [];
    this.chassisEl = null;
    this.viewportEl = null;
    this.boardMetrics = null;

    this.reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

    this._resizeObserver = new ResizeObserver(() => this.fitToContainer());
    this._resizeObserver.observe(this.hostEl);

    if (!this.decorative) {
      window.addEventListener("pointerup", () => this.finishPainting());
      window.addEventListener("pointercancel", () => this.finishPainting());
      window.addEventListener("pointermove", (event) => this._handlePointerMove(event));
      window.addEventListener("blur", () => {
        this.finishPainting();
        this.clearPressedKeys();
      });
      document.addEventListener("visibilitychange", () => {
        if (document.hidden) this.clearPressedKeys();
      });
      window.addEventListener("keydown", (event) => this._handlePhysicalKeyDown(event), true);
      window.addEventListener("keyup", (event) => this._handlePhysicalKeyUp(event), true);
      this.startRgbLoop();
    }
  }

  setLayout(device, layout) {
    this.device = device;
    this.layout = layout;
    this.paintSelectedSlots.clear();
    this.marqueeEl = null;
    this.buildDom();
  }

  setMode(mode, painterEnabled = false) {
    this.mode = mode;
    this.painterEnabled = Boolean(painterEnabled);
    this.hostEl.classList.toggle("is-painting", this.painterEnabled);
    this.refreshSelectionStyles();
  }

  setPainterTool(tool, colorHex) {
    if (tool) this.painterTool = tool;
    if (colorHex) this.paintColorHex = colorHex;
  }

  setSelectedSlot(slotIndex) {
    this.selectedSlotIndex = slotIndex;
    this.refreshSelectionStyles();
  }

  setLightingState(next, { resetPhase = false } = {}) {
    Object.assign(this.lightingState, next);
    if (resetPhase) this.resetLightingPhase();
  }

  resetLightingPhase(now = performance.now()) {
    this._animTime = 0;
    this._lastFrameMs = now;
    this.ripples = [];
  }

  setCustomRgbMap(mapOrObj) {
    this.customRgbByMatrix.clear();
    if (!mapOrObj) return;
    if (mapOrObj instanceof Map) {
      for (const [k, v] of mapOrObj.entries()) {
        if (v) this.customRgbByMatrix.set(Number(k), v);
      }
    } else if (typeof mapOrObj === "object") {
      for (const [k, v] of Object.entries(mapOrObj)) {
        if (v) this.customRgbByMatrix.set(Number(k), v);
      }
    }
  }

  _resolveKeyByEvent(event) {
    const keys = this.layout?.keys;
    if (!keys?.length) return null;
    if (typeof this.callbacks.resolveSlotForEvent === "function") {
      const customSlot = this.callbacks.resolveSlotForEvent(event, keys);
      if (customSlot != null) {
        const hit = keys.find((entry) => entry.slotIndex === customSlot);
        if (hit) return hit;
      }
    }
    if (event.code) {
      const byCode = keys.find((entry) => entry.code === event.code);
      if (byCode) return byCode;
    }
    if (event.keyCode) {
      const byVk = keys.find((entry) => entry.vkCode === event.keyCode);
      if (byVk) return byVk;
    }
    return null;
  }

  _canTrackPhysicalEvent(event) {
    if (!this.frameVisible || this.painterEnabled) return false;
    if (event.target?.closest?.("input, select, textarea, [contenteditable]")) return false;
    if (this.callbacks.canTrackLiveKeys && !this.callbacks.canTrackLiveKeys(event)) return false;
    return true;
  }

  _handlePhysicalKeyDown(event) {
    if (event.repeat || !this._canTrackPhysicalEvent(event)) return;
    const key = this._resolveKeyByEvent(event);
    if (!key) return;
    this.setPhysicalKeyPressed(key.slotIndex, true);
  }

  _handlePhysicalKeyUp(event) {
    const key = this._resolveKeyByEvent(event);
    if (!key || !this.pressedSlots.has(key.slotIndex)) return;
    this.setPhysicalKeyPressed(key.slotIndex, false);
  }

  setPhysicalKeyPressed(slotIndex, pressed) {
    const entry = this.keyElsBySlot.get(slotIndex);
    const now = performance.now();
    if (pressed) {
      const already = this.pressedSlots.has(slotIndex);
      this.pressedSlots.add(slotIndex);
      if (entry) entry.btn.classList.add("is-pressed");
      if (!already) this.triggerRippleAtSlot(slotIndex, { held: true, now });
    } else {
      this.pressedSlots.delete(slotIndex);
      if (entry) entry.btn.classList.remove("is-pressed");
      for (let i = this.ripples.length - 1; i >= 0; i--) {
        if (this.ripples[i].slotIndex === slotIndex && this.ripples[i].releasedAt == null) {
          this.ripples[i].releasedAt = now;
        }
      }
    }
  }

  clearPressedKeys() {
    if (!this.pressedSlots.size) return;
    const now = performance.now();
    for (const slotIndex of this.pressedSlots) {
      const entry = this.keyElsBySlot.get(slotIndex);
      if (entry) entry.btn.classList.remove("is-pressed");
    }
    this.pressedSlots.clear();
    for (const press of this.ripples) {
      if (press.releasedAt == null) press.releasedAt = now;
    }
  }

  triggerRippleAtSlot(slotIndex, { held = false, now = performance.now() } = {}) {
    const item = this.renderItems.find((it) => it.key.slotIndex === slotIndex);
    if (item) {
      // Golden-angle hue stepping gives each keypress a distinct vivid color in rainbow reactive modes.
      this._pressHueCursor = (this._pressHueCursor + 137.5) % 360;
      this.ripples.push({
        nx: item.nx,
        ny: item.ny,
        rowIdx: item.rowIdx,
        colIdx: item.colIdx,
        slotIndex,
        t0: now,
        releasedAt: held ? null : now,
        hue: this._pressHueCursor,
      });
      if (this.ripples.length > 24) this.ripples.shift();
    }
  }

  buildDom() {
    this.hostEl.innerHTML = "";
    this.keyElsBySlot.clear();
    this.renderItems = [];

    if (!this.layout || !Array.isArray(this.layout.keys)) {
      return;
    }

    const visibleKeys = this.layout.keys.filter((k) => k.visible !== false && k.w > 0 && k.h > 0);
    const virtuals = Array.isArray(this.layout.virtualControls) ? this.layout.virtualControls : [];

    // Compute adaptive mechanical keycap skirt expansion (KB.ini rects measure inner top dish)
    // Guarantees snug mechanical keycap proportions with >= 4px switch-plate channel and ZERO overlaps!
    let minGapX = Infinity;
    let minGapY = Infinity;
    for (let i = 0; i < visibleKeys.length; i++) {
      const a = visibleKeys[i];
      if (Array.isArray(a.polygon)) continue;
      for (let j = i + 1; j < visibleKeys.length; j++) {
        const b = visibleKeys[j];
        if (Array.isArray(b.polygon)) continue;
        const overlapY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
        if (overlapY > 6) {
          const gx = Math.max(a.x, b.x) - Math.min(a.x + a.w, b.x + b.w);
          if (gx >= 0 && gx < minGapX) minGapX = gx;
        }
        const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
        if (overlapX > 6) {
          const gy = Math.max(a.y, b.y) - Math.min(a.y + a.h, b.y + b.h);
          if (gy >= 0 && gy < minGapY) minGapY = gy;
        }
      }
    }
    const skirtX = Number.isFinite(minGapX) ? Math.max(0, Math.min(7.5, (minGapX - 4) * 0.5)) : 0;
    const skirtY = Number.isFinite(minGapY) ? Math.max(0, Math.min(4.5, (minGapY - 4) * 0.5)) : 0;

    // Compute clean tight bounding box across all visible keys, virtual encoder controls, and screenRect
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const k of visibleKeys) {
      const hasPoly = Array.isArray(k.polygon) && k.polygon.length >= 4;
      const sx = hasPoly ? 0 : skirtX;
      const sy = hasPoly ? 0 : skirtY;
      const x1 = (k.x ?? k.rawRect?.[0] ?? 0) - sx;
      const y1 = (k.y ?? k.rawRect?.[1] ?? 0) - sy;
      const w = (k.w ?? ((k.rawRect?.[2] ?? 40) - (x1 + sx))) + sx * 2;
      const h = (k.h ?? ((k.rawRect?.[3] ?? 40) - (y1 + sy))) + sy * 2;
      minX = Math.min(minX, x1);
      minY = Math.min(minY, y1);
      maxX = Math.max(maxX, x1 + w);
      maxY = Math.max(maxY, y1 + h);
    }

    for (const vk of virtuals) {
      const r = vk.suggestedRect || vk;
      const vx = r.x ?? 0;
      const vy = r.y ?? 0;
      const vw = r.w ?? 36;
      const vh = r.h ?? 36;
      if (vw > 0 && vh > 0) {
        minX = Math.min(minX, vx);
        minY = Math.min(minY, vy);
        maxX = Math.max(maxX, vx + vw);
        maxY = Math.max(maxY, vy + vh);
      }
    }

    const sr = this.layout.screenRect;
    if (sr && sr.w > 0 && sr.h > 0) {
      minX = Math.min(minX, sr.x);
      minY = Math.min(minY, sr.y);
      maxX = Math.max(maxX, sr.x + sr.w);
      maxY = Math.max(maxY, sr.y + sr.h);
    }

    if (!Number.isFinite(minX)) {
      minX = 0; minY = 0; maxX = 920; maxY = 320;
    }

    const padX = 22;
    const padTop = 19;
    const padBottom = 16;
    const platePad = 7;

    const contentW = Math.max(120, maxX - minX);
    const contentH = Math.max(100, maxY - minY);
    const chassisW = contentW + padX * 2;
    const chassisH = contentH + padTop + padBottom;

    this.boardMetrics = {
      minX, minY, maxX, maxY,
      contentW, contentH,
      padX, padTop, padBottom,
      chassisW, chassisH,
    };

    const viewport = document.createElement("div");
    viewport.className = "kb-viewport";

    const chassis = document.createElement("div");
    chassis.className = "kb-chassis";
    chassis.style.width = `${chassisW}px`;
    chassis.style.height = `${chassisH}px`;

    // Status LED strip & Brand Plate
    const leds = document.createElement("div");
    leds.className = "kb-leds-strip";
    leds.innerHTML = `
      <span class="kb-status-led on" title="Power / Ready"></span>
      <span class="kb-status-led" title="Caps Lock"></span>
      <span class="kb-status-led on" title="Profile Active"></span>
    `;
    chassis.appendChild(leds);

    const brand = document.createElement("div");
    brand.className = "kb-brand-plate";
    brand.textContent = "KZZI";
    chassis.appendChild(brand);

    // Inner recessed switch plate
    const plate = document.createElement("div");
    plate.className = "kb-plate";
    plate.style.left = `${padX - platePad}px`;
    plate.style.top = `${padTop - platePad}px`;
    plate.style.width = `${contentW + platePad * 2}px`;
    plate.style.height = `${contentH + platePad * 2}px`;
    chassis.appendChild(plate);

    // Optional TFT screen widget for screen keyboards (i75 / i98 / K75V2Pro)
    if (sr && sr.w > 0 && sr.h > 0) {
      const tft = document.createElement("div");
      tft.className = "kb-tft-screen";
      tft.style.left = `${sr.x - minX + padX}px`;
      tft.style.top = `${sr.y - minY + padTop}px`;
      tft.style.width = `${sr.w}px`;
      tft.style.height = `${sr.h}px`;
      tft.innerHTML = `<div>M HUB</div><div style="opacity:.75;font-size:8px">TFT RGB</div>`;
      chassis.appendChild(tft);
    }

    // Create keycap elements (standard + ISO polygon + rotary encoder virtual controls)
    const allRenderable = [
      ...visibleKeys.map((k) => ({ key: k, isVirtual: false })),
      ...virtuals
        .filter((vk) => !visibleKeys.some((k) => k.slotIndex === vk.slotIndex))
        .map((vk) => ({ key: vk, isVirtual: true })),
    ];

    for (const entry of allRenderable) {
      const k = entry.key;
      const rect = entry.isVirtual && k.suggestedRect ? k.suggestedRect : k;
      const hasPoly = Array.isArray(k.polygon) && k.polygon.length >= 4;
      const sx = entry.isVirtual || hasPoly ? 0 : skirtX;
      const sy = entry.isVirtual || hasPoly ? 0 : skirtY;
      const rawX = (rect.x ?? k.rawRect?.[0] ?? 0) - sx;
      const rawY = (rect.y ?? k.rawRect?.[1] ?? 0) - sy;
      const rawW = Math.max(22, (rect.w ?? ((k.rawRect?.[2] ?? rawX + 36) - (rawX + sx))) + sx * 2);
      const rawH = Math.max(22, (rect.h ?? ((k.rawRect?.[3] ?? rawY + 36) - (rawY + sy))) + sy * 2);

      const left = rawX - minX + padX;
      const top = rawY - minY + padTop;

      const btn = document.createElement(this.decorative ? "span" : "button");
      if (!this.decorative) btn.type = "button";
      btn.className = "kb-key";
      btn.dataset.slotIndex = String(k.slotIndex);
      btn.dataset.matrixIndex = String(k.matrixIndex ?? 0);
      btn.dataset.keyId = k.id || `K${k.slotIndex + 1}`;

      const isMod =
        MODIFIER_VKS.has(k.vkCode) ||
        k.keyCategory === "modifier" ||
        ["f-row", "nav", "arrow"].includes(k.keyCategory) ||
        entry.isVirtual;
      if (isMod) btn.classList.add("is-modifier");

      if (entry.isVirtual || k.isEncoder) {
        btn.style.borderRadius = "999px";
      }

      // Handle ISO L-shaped Enter polygon clip if present
      if (Array.isArray(k.polygon) && k.polygon.length >= 4) {
        const polyMinX = Math.min(...k.polygon.map((pt) => pt[0]));
        const polyMinY = Math.min(...k.polygon.map((pt) => pt[1]));
        const polyMaxX = Math.max(...k.polygon.map((pt) => pt[0]));
        const polyMaxY = Math.max(...k.polygon.map((pt) => pt[1]));
        const pw = Math.max(28, polyMaxX - polyMinX);
        const ph = Math.max(28, polyMaxY - polyMinY);
        btn.style.left = `${polyMinX - minX + padX}px`;
        btn.style.top = `${polyMinY - minY + padTop}px`;
        btn.style.width = `${pw}px`;
        btn.style.height = `${ph}px`;
        const clipPts = k.polygon
          .map(([px, py]) => `${(((px - polyMinX) / pw) * 100).toFixed(1)}% ${(((py - polyMinY) / ph) * 100).toFixed(1)}%`)
          .join(", ");
        btn.style.clipPath = `polygon(${clipPts})`;
      } else {
        btn.style.left = `${left}px`;
        btn.style.top = `${top}px`;
        btn.style.width = `${rawW}px`;
        btn.style.height = `${rawH}px`;
      }

      const keyTop = document.createElement("div");
      keyTop.className = "kb-key-top";
      if (entry.isVirtual || k.isEncoder) {
        keyTop.style.borderRadius = "999px";
      }

      const legendEl = document.createElement("span");
      legendEl.className = "kb-key-legend";
      legendEl.textContent = k.shortLabel || k.label || k.id;

      const subEl = document.createElement("span");
      subEl.className = "kb-key-sub";
      subEl.textContent = "";

      const rgbBar = document.createElement("span");
      rgbBar.className = "kb-key-rgb-bar";

      keyTop.appendChild(legendEl);
      keyTop.appendChild(subEl);
      keyTop.appendChild(rgbBar);
      btn.appendChild(keyTop);

      if (!this.decorative) {
        btn.addEventListener("pointerdown", (event) => this._handleKeyPointerDown(event, k));
        btn.addEventListener("pointerenter", (event) => this._handleKeyPointerEnter(event, k));
        btn.addEventListener("pointermove", (event) => this._positionTooltip(event));
        btn.addEventListener("pointerleave", () => this.hideTooltip());
        btn.addEventListener("click", (event) => {
          if (event.detail !== 0) return;
          if (this.painterEnabled) this._paintKey(k);
          else this._selectKey(k);
        });
      }

      chassis.appendChild(btn);
      this.keyElsBySlot.set(k.slotIndex, { btn, legendEl, subEl, key: k });
      const nx = (rawX + rawW * 0.5 - minX) / Math.max(1, contentW);
      const ny = (rawY + rawH * 0.5 - minY) / Math.max(1, contentH);
      const hasMatrixRow = Number.isInteger(k.matrixIndex) && k.matrixIndex >= 0 && k.matrixIndex < 126;
      this.renderItems.push({
        key: k,
        btn,
        nx,
        ny,
        rowIdx: hasMatrixRow ? (k.matrixIndex % 6) : Math.round(ny * 4),
        colIdx: hasMatrixRow ? Math.floor(k.matrixIndex / 6) : Math.round(nx * 15),
      });
    }

    const rows = Map.groupBy(this.renderItems, ({ key }) => key.y);
    let snakeIndex = 0;
    [...rows.keys()].sort((a, b) => a - b).forEach((y, row) => {
      rows.get(y).sort((a, b) => (row % 2 ? -1 : 1) * (a.nx - b.nx)).forEach((item) => {
        item.snakeIndex = snakeIndex++;
      });
    });

    // Marquee selection support on chassis for box-select painter
    chassis.addEventListener("pointerdown", (ev) => {
      if (this.painterEnabled && this.painterTool === "box" && ev.button === 0 && (ev.target === chassis || ev.target === plate)) {
        this._startMarquee(ev);
      }
    });

    viewport.appendChild(chassis);
    this.hostEl.appendChild(viewport);
    this.chassisEl = chassis;
    this.viewportEl = viewport;

    this.fitToContainer();
    this.refreshSelectionStyles();
  }

  fitToContainer() {
    if (!this.chassisEl || !this.boardMetrics) return;
    const rect = this.hostEl.getBoundingClientRect();
    this.frameVisible = rect.width > 0 && rect.height > 0;
    if (!this.frameVisible) return;

    const scaleX = (rect.width - 24) / this.boardMetrics.chassisW;
    const scaleY = (rect.height - 21) / this.boardMetrics.chassisH;
    const scale = Math.max(0.1, Math.min(1.3, scaleX, scaleY));
    this.chassisEl.style.transform = `scale(${scale.toFixed(4)})`;
    this._currentScale = scale;
  }

  /**
   * Update key legends, remapped orange dots, and disabled states for the active layer.
   * @param {(keyDef: object) => { primaryLabel: string, subLabel: string, isRemapped: boolean, isDisabled: boolean, tooltipBinding: string }} resolver
   */
  updateKeyBindingsView(resolver) {
    this._bindingResolver = resolver;
    for (const [slotIndex, entry] of this.keyElsBySlot.entries()) {
      const info = resolver(entry.key, slotIndex);
      const label = info.primaryLabel || entry.key.label || entry.key.id;
      const visualLen = [...label].reduce((sum, ch) => sum + (/[\u2e80-\u9fff\uff00-\uffef]/.test(ch) ? 1.7 : 1), 0);
      const widthUnits = Math.max(1, (entry.key.w ?? 44) / 44);
      const density = visualLen / widthUnits;
      entry.legendEl.textContent = label;
      entry.legendEl.classList.toggle("is-compact", density >= 4.2 && density < 7);
      entry.legendEl.classList.toggle("is-tiny", density >= 7);
      entry.subEl.textContent = info.subLabel || "";
      entry.btn.classList.toggle("is-remapped", Boolean(info.isRemapped));
      entry.btn.classList.toggle("is-disabled", Boolean(info.isDisabled));
      entry.btn.classList.toggle("is-unassigned", Boolean(info.isUnassigned));
      entry.tooltipBinding = info.tooltipBinding || label;
      entry.btn.setAttribute("aria-label", [label, info.subLabel].filter(Boolean).join(" · "));
    }
    this.refreshSelectionStyles();
  }

  refreshSelectionStyles() {
    for (const [slotIndex, entry] of this.keyElsBySlot.entries()) {
      const isSel = !this.decorative && this.mode === "keymap" && slotIndex === this.selectedSlotIndex;
      const isPaintSel = this.painterEnabled && this.paintSelectedSlots.has(slotIndex);
      entry.btn.classList.toggle("is-selected", isSel);
      entry.btn.classList.toggle("is-paint-selected", isPaintSel);
      if (!this.decorative) entry.btn.setAttribute("aria-pressed", String(isSel || isPaintSel));
    }
  }

  selectPresetGroup(presetName) {
    this.paintSelectedSlots.clear();
    const fRowVks = new Set(Array.from({ length: 12 }, (_, i) => 0x70 + i));
    const numVks = new Set([0x30, 0x31, 0x32, 0x33, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39]);
    const wasdVks = new Set([0x57, 0x41, 0x53, 0x44]);
    const arrowVks = new Set([0x25, 0x26, 0x27, 0x28]);
    const fpsVks = new Set(this.device?.lighting?.gamePresets?.["1"] || [0x1b, 0x57, 0x41, 0x53, 0x44, 0x26, 0x28, 0x25, 0x27]);
    const mobaKeys = this.device?.lighting?.gamePresets?.["2"] ||
      [0x31, 0x32, 0x33, 0x34, 0x51, 0x57, 0x45, 0x52, 0x41, 0x53, 0x44, 0x46, 0x20];
    const leftModifierVks = { 0x10: 0xa0, 0x11: 0xa2, 0x12: 0xa4 };
    const mobaVks = new Set(mobaKeys.map((vk) => leftModifierVks[vk] ?? vk));

    if (presetName === "fps" || presetName === "moba") {
      this.customRgbByMatrix.clear();
    }

    for (const [slotIndex, entry] of this.keyElsBySlot.entries()) {
      const vk = entry.key.vkCode;
      let match = false;
      if (presetName === "all") match = true;
      else if (presetName === "wasd") match = wasdVks.has(vk);
      else if (presetName === "arrows") match = arrowVks.has(vk);
      else if (presetName === "numbers") match = numVks.has(vk);
      else if (presetName === "frow") match = fRowVks.has(vk);
      else if (presetName === "fps") match = fpsVks.has(vk);
      else if (presetName === "moba") match = mobaVks.has(vk);

      if (match) {
        this.paintSelectedSlots.add(slotIndex);
        if (entry.key.matrixIndex != null) {
          this.customRgbByMatrix.set(entry.key.matrixIndex, this.paintColorHex);
        }
      }
    }

    if (presetName === "clear") {
      this.customRgbByMatrix.clear();
      this.paintSelectedSlots.clear();
    }

    this.refreshSelectionStyles();
    if (this.callbacks.onCustomRgbChange) {
      this.callbacks.onCustomRgbChange(this.customRgbByMatrix);
    }
  }

  applyColorToSelectedPaintSlots(colorHex) {
    this.paintColorHex = colorHex;
    if (this.paintSelectedSlots.size === 0) return;
    for (const slotIndex of this.paintSelectedSlots) {
      const entry = this.keyElsBySlot.get(slotIndex);
      if (entry && entry.key.matrixIndex != null) {
        this.customRgbByMatrix.set(entry.key.matrixIndex, colorHex);
      }
    }
    if (this.callbacks.onCustomRgbChange) {
      this.callbacks.onCustomRgbChange(this.customRgbByMatrix);
    }
  }

  _paintKey(keyDef) {
    if (this.painterTool !== "box" && this.paintSelectedSlots.size) this.clearPaintSelection();
    if (keyDef.matrixIndex == null) return;
    const before = this.customRgbByMatrix.get(keyDef.matrixIndex);
    if (this.painterTool === "eraser") {
      this.customRgbByMatrix.delete(keyDef.matrixIndex);
    } else {
      this.customRgbByMatrix.set(keyDef.matrixIndex, this.paintColorHex);
    }
    if (before === this.customRgbByMatrix.get(keyDef.matrixIndex)) return;
    if (this.callbacks.onCustomRgbChange) {
      this.callbacks.onCustomRgbChange(this.customRgbByMatrix);
    }
  }

  _handleKeyPointerDown(ev, keyDef) {
    if (ev.button !== 0) return;
    this.triggerRippleAtSlot(keyDef.slotIndex);

    if (this.painterEnabled) {
      ev.preventDefault();
      if (this.painterTool === "box") {
        this._startMarquee(ev);
        return;
      }
      this.isPointerPainting = true;
      this._paintKey(keyDef);
      return;
    }

    this._selectKey(keyDef);
  }

  _selectKey(key) {
    this.setSelectedSlot(key.slotIndex);
    this.callbacks.onSelectKey?.(key);
  }

  clearPaintSelection() {
    this.paintSelectedSlots.clear();
    this.refreshSelectionStyles();
  }

  setDevMode(enabled) {
    this.devMode = Boolean(enabled);
  }

  _handleKeyPointerEnter(ev, keyDef) {
    if (this.painterEnabled && this.isPointerPainting && (this.painterTool === "brush" || this.painterTool === "eraser")) {
      this._paintKey(keyDef);
    }

    const entry = this.keyElsBySlot.get(keyDef.slotIndex);
    if (!this.tooltipEl || !entry) return;
    const bindingText = entry.tooltipBinding || keyDef.label;
    const devHead = this.devMode
      ? ` <span style="opacity:.65">(${escapeHtml(keyDef.id)})</span>`
      : "";
    const devMatrix = this.devMode
      ? `<span class="kt-matrix">Slot #${keyDef.slotIndex} · Matrix #${keyDef.matrixIndex ?? "-"}</span>`
      : "";
    this.tooltipEl.innerHTML = `
      <div class="kt-head">
        <span>${escapeHtml(keyDef.label || keyDef.id)}${devHead}</span>
        ${devMatrix}
      </div>
      <div class="kt-bind">→ ${escapeHtml(bindingText)}</div>
    `;
    this.tooltipEl.classList.remove("hidden");
    this._positionTooltip(ev);
  }

  _positionTooltip(ev) {
    if (!this.tooltipEl || this.tooltipEl.classList.contains("hidden")) return;
    const x = Math.max(8, Math.min(window.innerWidth - 250, ev.clientX + 14));
    const y = Math.max(10, ev.clientY - 56);
    this.tooltipEl.style.left = `${x}px`;
    this.tooltipEl.style.top = `${y}px`;
  }

  hideTooltip() {
    if (this.tooltipEl) this.tooltipEl.classList.add("hidden");
  }

  _startMarquee(ev) {
    if (!this.chassisEl) return;
    const rect = this.chassisEl.getBoundingClientRect();
    const scale = this._currentScale || 1;
    const sx = (ev.clientX - rect.left) / scale;
    const sy = (ev.clientY - rect.top) / scale;
    this.marqueeStart = { sx, sy, colors: new Map(this.customRgbByMatrix) };
    if (!this.marqueeEl) {
      this.marqueeEl = document.createElement("div");
      this.marqueeEl.className = "kb-marquee-box";
      this.chassisEl.appendChild(this.marqueeEl);
    }
    this.marqueeEl.style.left = `${sx}px`;
    this.marqueeEl.style.top = `${sy}px`;
    this.marqueeEl.style.width = "0px";
    this.marqueeEl.style.height = "0px";
    this.marqueeEl.classList.remove("hidden");
  }

  _handlePointerMove(ev) {
    if (this.isPointerPainting && ev.pointerType !== "mouse") {
      const key = document.elementFromPoint(ev.clientX, ev.clientY)?.closest(".kb-key");
      const entry = this.keyElsBySlot.get(Number(key?.dataset.slotIndex));
      if (entry && entry.btn === key) this._paintKey(entry.key);
    }
    if (!this.marqueeStart || !this.chassisEl || !this.marqueeEl) return;
    const rect = this.chassisEl.getBoundingClientRect();
    const scale = this._currentScale || 1;
    const cx = Math.max(0, Math.min(this.boardMetrics.chassisW, (ev.clientX - rect.left) / scale));
    const cy = Math.max(0, Math.min(this.boardMetrics.chassisH, (ev.clientY - rect.top) / scale));
    const x1 = Math.min(this.marqueeStart.sx, cx);
    const y1 = Math.min(this.marqueeStart.sy, cy);
    const w = Math.abs(cx - this.marqueeStart.sx);
    const h = Math.abs(cy - this.marqueeStart.sy);
    this.marqueeEl.style.left = `${x1}px`;
    this.marqueeEl.style.top = `${y1}px`;
    this.marqueeEl.style.width = `${w}px`;
    this.marqueeEl.style.height = `${h}px`;

    // Preview the current rectangle against the colors present when the drag began.
    this.customRgbByMatrix = new Map(this.marqueeStart.colors);
    this.paintSelectedSlots.clear();
    for (const item of this.renderItems) {
      const kx = parseFloat(item.btn.style.left) || 0;
      const ky = parseFloat(item.btn.style.top) || 0;
      const kw = parseFloat(item.btn.style.width) || 36;
      const kh = parseFloat(item.btn.style.height) || 36;
      const intersects = kx < x1 + w && kx + kw > x1 && ky < y1 + h && ky + kh > y1;
      if (intersects) {
        this.paintSelectedSlots.add(item.key.slotIndex);
        if (item.key.matrixIndex != null) {
          this.customRgbByMatrix.set(item.key.matrixIndex, this.paintColorHex);
        }
      }
    }
    this.refreshSelectionStyles();
  }

  finishPainting() {
    if (this.isPointerPainting) {
      this.isPointerPainting = false;
    }
    if (this.marqueeStart) {
      this.marqueeStart = null;
      if (this.marqueeEl) this.marqueeEl.classList.add("hidden");
      if (this.callbacks.onCustomRgbChange) {
        this.callbacks.onCustomRgbChange(this.customRgbByMatrix);
      }
    }
  }

  startRgbLoop() {
    const tick = (now) => {
      if (this.frameVisible) this._renderRgbFrame(now);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  _setRgb(item, r, g, b, intensity, tintAlpha = 0) {
    const glow = intensity > 0.005 ? `rgb(${r} ${g} ${b} / ${Math.min(1, intensity).toFixed(2)})` : "";
    const tint = tintAlpha > 0.005 ? `rgb(${r} ${g} ${b} / ${Math.min(0.56, tintAlpha).toFixed(2)})` : "";
    const key = `${glow}|${tint}`;
    if (key === item.lastRgb) return;
    item.lastRgb = key;
    item.btn.classList.toggle("has-rgb", Boolean(glow));
    item.btn.style.setProperty("--rgb-glow", glow);
    item.btn.style.setProperty("--rgb-tint", tint);
  }

  _renderRgbFrame(now) {
    if (!this.renderItems.length) return;
    const state = this.lightingState;
    const brightness = Math.max(0, Math.min(1, state.brightness / 4));
    const speedFactor = resolveHwSpeedFactor(state.speed);
    const dtSec = this._lastFrameMs == null ? 0 : Math.min(0.1, Math.max(0, (now - this._lastFrameMs) / 1000));
    this._lastFrameMs = now;
    if (!this.reducedMotion.matches) {
      this._animTime += dtSec * speedFactor;
    }
    const t = this.reducedMotion.matches ? 0 : this._animTime;
    const baseRgb = hexToRgb(state.colorHex);
    const direction = state.direction === 1 || state.direction === 3 ? -1 : 1;
    const vertical = state.direction === 2 || state.direction === 3;
    const decaySec = Math.max(0.75, 1.05 / speedFactor);
    const rowPeakSec = Math.max(0.16, 0.22 / Math.max(0.55, speedFactor));
    this.ripples = this.ripples.filter((p) => {
      if (p.releasedAt == null) return true;
      const sinceRelease = (now - p.releasedAt) / 1000;
      const sinceStart = (now - p.t0) / 1000;
      return sinceRelease < decaySec + rowPeakSec || sinceStart < decaySec + rowPeakSec;
    });

    for (let index = 0; index < this.renderItems.length; index++) {
      const item = this.renderItems[index];
      const isHeld = this.pressedSlots.has(item.key.slotIndex);
      if (state.isOff || !brightness) {
        if (isHeld) {
          this._setRgb(item, 59, 130, 246, 0.45, 0.14);
        } else {
          this._setRgb(item, 0, 0, 0, 0, 0);
        }
        continue;
      }
      if (state.isCustom) {
        const hex = this.customRgbByMatrix.get(item.key.matrixIndex);
        const rgb = hexToRgb(hex);
        const hasColor = Boolean(hex && hex.toLowerCase() !== "#000000");
        if (hasColor) {
          this._setRgb(item, ...rgb, brightness * (isHeld ? 0.92 : 0.62), isHeld ? 0.22 : 0.08);
        } else if (isHeld) {
          this._setRgb(item, 59, 130, 246, 0.52, 0.16);
        } else {
          this._setRgb(item, 0, 0, 0, 0, 0);
        }
        continue;
      }

      const { nx: x, ny: y } = item;
      const axis = vertical ? y : x;
      const distance = Math.hypot(x - 0.5, y - 0.5);
      const angle = Math.atan2(y - 0.5, x - 0.5);
      let hue = axis * 320 - t * 95 * direction;
      let energy = 1;
      let reactiveTint = 0;
      switch (state.effectKind) {
        case "steady":
          // 常亮模式 (Fixed On): calm ~14s spectrum cycle when Rainbow is on, pure solid in Single Color.
          hue = t * 26;
          break;
        case "breathing": {
          // 呼吸模式 (Respire): calm ~3.4s cycle at speed 4 (up to ~7.5s at speed 1) starting from dark inhale,
          // with a brief dark rest between breaths where rainbow mode cleanly steps to the next solid color.
          const breathPeriod = 3.4;
          const activeFrac = 0.86;
          const cyclePos = wrap(t / breathPeriod);
          const breathIdx = Math.floor(Math.max(0, t) / breathPeriod);
          hue = BREATH_RAINBOW_HUES[breathIdx % BREATH_RAINBOW_HUES.length];
          if (cyclePos < activeFrac) {
            energy = Math.sin((cyclePos / activeFrac) * Math.PI) ** 1.45;
          } else {
            energy = 0;
          }
          break;
        }
        case "rainbow_wave":
          // 梦幻彩虹 (Rainbow): smooth ~3.8s horizontal rainbow wave.
          hue = axis * 320 + y * 55 - t * 95 * direction;
          energy = 0.80 + 0.20 * Math.sin(axis * TAU - t * 1.9);
          break;
        case "flash_away":
        case "ripple":
        case "shadow":
        case "reaction": {
          const kind = state.effectKind;
          if (kind === "shadow") {
            hue = axis * 240 - t * 42 * direction;
          }
          energy = kind === "shadow" ? 1 : 0;
          let dominantWeight = 0;
          let dominantHue = hue;
          for (const press of this.ripples) {
            const elapsedSec = Math.max(0, (now - press.t0) / 1000);
            const waveAge = elapsedSec * speedFactor;
            const releaseAge = press.releasedAt == null ? 0 : Math.max(0, (now - press.releasedAt) / 1000);
            const holdFade = Math.max(0, 1 - releaseAge / decaySec);
            const waveFade = Math.max(0, 1 - waveAge / 1.35);
            const sameKey = item.key.slotIndex === press.slotIndex;

            if (kind === "shadow") {
              // 踏雪无痕 (Shadow Disappear): keyboard stays lit, pressed key dims then recovers smoothly.
              if (sameKey) {
                const dim = press.releasedAt == null ? 1 : holdFade;
                energy = Math.min(energy, 1 - dim);
              }
              continue;
            }

            let hit = 0;
            let pressHue = press.hue;
            if (kind === "flash_away") {
              // 一触即发 (Flash Away on KZZI K68): lights up the ENTIRE hardware LED row of the pressed key,
              // bursting rapidly outward from the pressed key across the full row, then fading out smoothly.
              const sameRow = item.rowIdx === press.rowIdx;
              if (sameRow) {
                const dx = Math.abs(x - press.nx);
                const reach = Math.min(1.25, elapsedSec * (5.2 * Math.max(0.55, speedFactor)));
                const frontRamp = dx <= reach ? 1 : Math.max(0, 1 - (dx - reach) / 0.14);
                const fadeStartMs = press.releasedAt == null
                  ? Infinity
                  : Math.max(press.releasedAt, press.t0 + rowPeakSec * 1000);
                const rowDecay = Number.isFinite(fadeStartMs)
                  ? Math.max(0, 1 - Math.max(0, (now - fadeStartMs) / 1000) / decaySec)
                  : 1;
                hit = frontRamp * rowDecay;
                pressHue = (press.hue + dx * 75) % 360;
              }
            } else if (kind === "ripple") {
              // 涟漪扩散 (Ripples Shining): 2D concentric wave radiating outward across all rows & columns.
              const radius = Math.hypot(x - press.nx, (y - press.ny) * 0.52);
              const ring = falloff(radius - waveAge * 1.05, 0.25) * waveFade;
              const center = sameKey ? (press.releasedAt == null ? 1 : holdFade * 0.85) : 0;
              hit = Math.max(ring, center);
              pressHue = (press.hue + radius * 210) % 360;
            } else if (kind === "reaction") {
              // 如影随形 (Reaction): pressed key lights up instantly and smoothly trails/fades after release.
              hit = sameKey ? (press.releasedAt == null ? 1 : holdFade) : 0;
            }

            if (hit > dominantWeight) {
              dominantWeight = hit;
              dominantHue = pressHue;
            }
            energy = Math.max(energy, hit);
          }
          if (kind !== "shadow" && dominantWeight > 0) {
            hue = dominantHue;
            reactiveTint = dominantWeight * 0.46;
          }
          break;
        }
        case "raindrops": {
          // 雨中漫步 (Raindrops): calm falling streaks (~2.8s drop cycle at speed 4).
          const column = Math.round(x * 15);
          const head = wrap(t * (0.48 + (column % 4) * 0.06) + column * 0.637, 1.65) - 0.3;
          energy = 0.04 + 0.96 * Math.max(0, 1 - wrap(head - y + 0.05, 1.65) / 0.46);
          hue = column * 39 + t * 22;
          break;
        }
        case "roulette":
          // 彩虹轮盘 (Rainbow Wheel): ~3.0s smooth revolution around center.
          hue = angle * 180 / Math.PI - t * 120 * direction;
          energy = 0.14 + 0.86 * falloff(wrap(hue + 180, 360) - 180, 123);
          break;
        case "stars": {
          // 繁星点点 (Stars Twinkle): calm twinkling starlight (~2.5-4.5s gentle shimmer).
          const seed = wrap(Math.sin(index * 12.9898) * 43758.5453);
          hue = seed * 360 + t * 24;
          energy = 0.06 + 0.94 * Math.max(0, Math.sin(t * (1.4 + seed * 1.8) + index * 2.41)) ** 4;
          break;
        }
        case "snake": {
          // 川流不息 (Retro Snake): ~15 keys/sec serpentine marquee (~4.5s full board).
          const size = this.renderItems.length;
          const lag = wrap(t * 15 - item.snakeIndex * direction, size);
          hue = item.snakeIndex * 15 - t * 55;
          energy = 0.03 + 0.97 * Math.max(0, 1 - lag / 12) ** 1.6;
          break;
        }
        case "stream":
          // 随波逐流 (Neon Stream): K68 factory default ~3.2s diagonal flowing wave.
          hue = axis * 300 - t * 112 * direction + y * 95 + Math.sin(y * 5 - t * 1.4) * 50;
          energy = 0.16 + 0.84 * (0.5 + 0.5 * Math.sin(axis * 8 - t * 2.6 * direction + y * 3.5)) ** 1.5;
          break;
        case "sine": {
          // 正弦光波 (Sine Wave): ~2.6s rolling sine wave ribbon.
          const center = 0.5 + Math.sin(x * TAU - t * 2.4 * direction) * 0.38;
          energy = 0.06 + 0.94 * falloff(y - center, 0.36);
          break;
        }
        case "scan": {
          // 左右扫描 (Retinue Scanning): ~2.4s smooth left-right-left scan bar.
          const head = 1 - Math.abs(wrap(t * 0.84 - 0.5, 2) - 1);
          energy = 0.06 + 0.94 * falloff(x - head, 0.22);
          hue = head * 340;
          break;
        }
        case "windmill": {
          // 旋转风车 (Rotating Windmill): ~3.4s smooth 4-blade pinwheel.
          const rotation = angle - t * 1.85 * direction;
          hue = rotation * 180 / Math.PI + distance * 180;
          energy = 0.12 + 0.88 * (0.5 + 0.5 * Math.cos(4 * rotation)) ** 2;
          break;
        }
        case "waterfall":
          // 七彩瀑布 (Colorful Waterfall): ~2.6s vertical cascading rainbow.
          hue = (y - t * 0.55) * 320 + Math.sin(x * TAU) * 28;
          energy = 0.35 + 0.65 * (0.5 + 0.5 * Math.cos(y * 10 - t * 3.0 + x * 3));
          break;
        case "blossom": {
          // 花开富贵 (Blossoming): ~2.8s expanding floral petals from center.
          const bloom = wrap(t * 0.36 + 0.05) * 0.95;
          const petals = 0.055 * Math.cos(angle * 6 + t * 1.3);
          energy = 0.08 + 0.92 * falloff(distance - bloom - petals, 0.26);
          hue = angle * 180 / Math.PI + bloom * 320;
          break;
        }
      }

      const rgb = state.rainbow ? hsvToRgb(hue, 0.89, 1) : baseRgb;
      const isReactive = ["flash_away", "ripple", "reaction"].includes(state.effectKind);
      const glowScale = isReactive ? 0.98 : (isHeld ? 0.94 : 0.62);
      const finalEnergy = isHeld && !isReactive && state.effectKind !== "shadow" ? Math.max(energy, 0.95) : energy;
      const tint = isReactive
        ? reactiveTint * brightness
        : (state.effectKind === "breathing"
            ? energy * 0.18 * brightness
            : (isHeld && state.effectKind !== "shadow" ? 0.24 * brightness : 0));
      this._setRgb(item, ...rgb, brightness * finalEnergy * glowScale, tint);
    }
  }
}
