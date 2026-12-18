import { uiText } from "./i18nHelper.js";

const SWATCH_COLORS = ["#2563eb", "#60a5fa", "#22d3ee", "#a78bfa", "#f472b6", "#ef4444", "#fb923c", "#facc15", "#34d399", "#ffffff"];
const MODE_PATHS = {
  steady: "M3 12h18",
  breathing: "M2 17c5 0 5-10 10-10s5 10 10 10",
  rainbow_wave: "M3 14a9 9 0 0 1 18 0M6 16a6 6 0 0 1 12 0M9 18a3 3 0 0 1 6 0",
  raindrops: "M7 3v7m5-3v10m5-6v10",
  roulette: "M8 5a8 8 0 1 1-3 13M5 5h4v4",
  windmill: "M12 12V3m0 9h9m-9 0v9m0-9H3",
  sine: "M2 12c3 0 3-6 6-6s3 12 6 12 3-6 8-6",
  stars: "M12 3v10m-5-5h10M5 14v6m-3-3h6m10-3v6m-3-3h6",
  ripple: "M7 12a5 5 0 0 1 10 0m-14 0a9 9 0 0 1 18 0m-14 1a5 5 0 0 0 10 0",
  flash_away: "M3 7h18M3 12h5m3 0h2m3 0h5M3 17h18",
  shadow: "M4 5h16v14H4zM8 9l8 6m0-6-8 6",
  reaction: "m13 3-7 10h6l-1 8 7-11h-6z",
  snake: "M2 17h5v-5h5V7h5m-2-3 4 3-4 3",
  stream: "M2 15c4-9 6-9 10 0s6 8 10-2",
  scan: "M4 8l-3 4 3 4m16-8 3 4-3 4M12 4v16",
  waterfall: "M5 3v14m7-11v14m7-17v14m-10 0 3 3 3-3",
  blossom: "M12 12C4 11 7 3 12 8c5-5 8 3 0 4 8 1 5 9 0 4-5 5-8-3 0-4Z",
  custom: "M4 4h6v6H4zm10 0h6v6h-6zM4 14h6v6H4zm10 3h6m-3-3v6",
  off: "M12 3v8m5-5a8 8 0 1 1-10 0",
};

export const FALLBACK_EFT_MODES = [
  { id: 1, zeroIndex: 0, hwMode: 1, nameSc: "常亮模式", nameEn: "Fixed On", isCustom: false, isOff: false },
  { id: 2, zeroIndex: 1, hwMode: 2, nameSc: "呼吸模式", nameEn: "Respire", isCustom: false, isOff: false },
  { id: 3, zeroIndex: 2, hwMode: 3, nameSc: "梦幻彩虹", nameEn: "Rainbow", isCustom: false, isOff: false },
  { id: 4, zeroIndex: 3, hwMode: 4, nameSc: "一触即发", nameEn: "Flash Away", isCustom: false, isOff: false },
  { id: 5, zeroIndex: 4, hwMode: 5, nameSc: "雨中漫步", nameEn: "Raindrops", isCustom: false, isOff: false },
  { id: 6, zeroIndex: 5, hwMode: 6, nameSc: "彩虹轮盘", nameEn: "Rainbow Wheel", isCustom: false, isOff: false },
  { id: 7, zeroIndex: 6, hwMode: 7, nameSc: "涟漪扩散", nameEn: "Ripples Shining", isCustom: false, isOff: false },
  { id: 8, zeroIndex: 7, hwMode: 8, nameSc: "繁星点点", nameEn: "Stars Twinkle", isCustom: false, isOff: false },
  { id: 9, zeroIndex: 8, hwMode: 9, nameSc: "踏雪无痕", nameEn: "Shadow Disappear", isCustom: false, isOff: false },
  { id: 10, zeroIndex: 9, hwMode: 10, nameSc: "川流不息", nameEn: "Endless Stream", isCustom: false, isOff: false },
  { id: 11, zeroIndex: 10, hwMode: 11, nameSc: "随波逐流", nameEn: "Neon Stream", isCustom: false, isOff: false },
  { id: 12, zeroIndex: 11, hwMode: 12, nameSc: "如影随形", nameEn: "Reaction", isCustom: false, isOff: false },
  { id: 13, zeroIndex: 12, hwMode: 13, nameSc: "正弦光波", nameEn: "Sine Wave", isCustom: false, isOff: false },
  { id: 14, zeroIndex: 13, hwMode: 14, nameSc: "左右扫描", nameEn: "Retinue Scanning", isCustom: false, isOff: false },
  { id: 15, zeroIndex: 14, hwMode: 15, nameSc: "旋转风车", nameEn: "Rotating Windmill", isCustom: false, isOff: false },
  { id: 16, zeroIndex: 15, hwMode: 16, nameSc: "七彩瀑布", nameEn: "Colorful Waterfall", isCustom: false, isOff: false },
  { id: 17, zeroIndex: 16, hwMode: 17, nameSc: "花开富贵", nameEn: "Blossoming", isCustom: false, isOff: false },
  { id: 18, zeroIndex: 17, hwMode: 18, nameSc: "自定义模式", nameEn: "Custom Per-Key", isCustom: true, isOff: false },
  { id: 19, zeroIndex: 18, hwMode: 19, nameSc: "关闭", nameEn: "LED Off", isCustom: false, isOff: true },
];

const EFFECT_BY_NAME = Object.fromEntries(FALLBACK_EFT_MODES.map(({ nameSc }, index) => [nameSc, [
  "steady", "breathing", "rainbow_wave", "flash_away", "raindrops", "roulette", "ripple", "stars", "shadow",
  "snake", "stream", "reaction", "sine", "scan", "windmill", "waterfall", "blossom", "custom", "off",
][index]]));

export function inferModeVisualMeta(mode) {
  const kind = mode?.isOff ? "off" : mode?.isCustom ? "custom" : EFFECT_BY_NAME[mode?.nameSc] ?? "rainbow_wave";
  return { kind };
}

function modeGlyph(kind) {
  return `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${MODE_PATHS[kind]}"/></svg>`;
}

export class LightingPanel {
  constructor(toolbarEl, panelEl, callbacks) {
    this.toolbarEl = toolbarEl;
    this.panelEl = panelEl;
    this.callbacks = callbacks;
    this.lang = "sc";
    this.painterTool = "brush";
    this.paintColorHex = "#60a5fa";
    this.state = { modeId: 11, brightness: 4, speed: 4, direction: 0, rainbow: true, colorHex: "#60a5fa" };
  }

  setState({ lang, device, lighting }) {
    if (lang) this.lang = lang;
    if (device) this.device = device;
    if (lighting) this.state = { ...lighting };
  }

  getDeviceModes() {
    return this.device?.lighting?.modes?.filter((mode) => !mode.hidden) ?? FALLBACK_EFT_MODES;
  }

  getActiveModeDef() {
    const modes = this.getDeviceModes();
    return modes.find((mode) => mode.id === this.state.modeId) ?? modes[0];
  }

  _modeName(mode) {
    return this.lang === "en" ? mode.nameEn.replaceAll("_", " ") : mode.nameSc;
  }

  renderToolbar() {
    const L = (key) => uiText(this.lang, key);
    const mode = this.getActiveModeDef();
    if (mode.isCustom) {
      this.toolbarEl.innerHTML = `
        <div class="toolbar-group">
          <div class="seg-pills" role="group" aria-label="${L("painter_tools")}">
            ${["brush", "box", "eraser"].map((tool) => `<button type="button" class="seg-pill ${this.painterTool === tool ? "active" : ""}"
              data-tool="${tool}" aria-pressed="${this.painterTool === tool}">${L(`painter_tool_${tool}`)}</button>`).join("")}
          </div>
          <label class="hex-picker-wrap"><input type="color" id="paint-color" aria-label="${L("led_palette")}" value="${this.paintColorHex}"><span class="mono" data-paint-hex>${this.paintColorHex.toUpperCase()}</span></label>
        </div>
        <div class="toolbar-group painter-presets">
          ${["fps", "moba", "wasd", "arrows", "numbers", "all", "clear"].map((preset) =>
            `<button type="button" class="btn btn-ghost btn-xs" data-preset="${preset}">${L(`preset_${preset}`)}</button>`).join("")}
        </div>`;
      this.toolbarEl.querySelectorAll("[data-tool]").forEach((button) => {
        button.onclick = () => {
          this.painterTool = button.dataset.tool;
          this.callbacks.onPainterToolChange(this.painterTool, this.paintColorHex);
          for (const item of this.toolbarEl.querySelectorAll("[data-tool]")) {
            const active = item === button;
            item.classList.toggle("active", active);
            item.setAttribute("aria-pressed", String(active));
          }
        };
      });
      this.toolbarEl.querySelector("#paint-color").oninput = (event) => this._setPaintColor(event.target.value);
      this.toolbarEl.querySelectorAll("[data-preset]").forEach((button) => {
        button.onclick = () => this.callbacks.onPainterPreset(button.dataset.preset);
      });
    } else {
      this.toolbarEl.innerHTML = `
        <div class="toolbar-group">
          <span class="stage-caption">${L("lighting_preview")}</span>
          <span class="selected-key-chip">${modeGlyph(inferModeVisualMeta(mode).kind)}<strong>${this._modeName(mode)}</strong></span>
        </div>
        <button type="button" class="btn btn-ghost btn-xs" id="enter-painter">${L("enter_painter")}</button>`;
      this.toolbarEl.querySelector("#enter-painter").onclick = () => {
        const custom = this.getDeviceModes().find((entry) => entry.isCustom);
        if (custom) this._update({ modeId: custom.id });
      };
    }
  }

  renderPanel() {
    const L = (key) => uiText(this.lang, key);
    const mode = this.getActiveModeDef();
    const flags = mode.flags ?? {};
    const color = mode.isCustom ? this.paintColorHex : this.state.colorHex;
    const showDirection = !mode.isCustom && !mode.isOff && (flags.direction ?? 0) !== 0;
    const speedMin = this.device?.lighting?.speedMin ?? 1;
    const speedMax = this.device?.lighting?.speedMax ?? (this.device?.fwType === 0 ? 5 : 4);
    const canColor = !mode.isCustom && !mode.isOff && (flags.colorCount ?? 1) > 0;
    const canRainbow = canColor && flags.randomColor !== false;
    const directions = this.device?.fwType === 1 ? [[1, "left"], [0, "right"]] :
      [[1, "left"], [0, "right"], [3, "up"], [2, "down"]];
    const pill = (active, attribute, value, label) => `<button type="button" class="seg-pill ${active ? "active" : ""}"
      data-${attribute}="${value}" aria-pressed="${active}">${label}</button>`;
    const slider = (key, field, min, max, disabled) => `
      <label class="control-row" for="led-${field}">
        <span class="control-label-line"><span>${L(key)}</span><output class="control-val" for="led-${field}"></output></span>
        <input type="range" id="led-${field}" class="mhub-slider" data-range="${field}" min="${min}" max="${max}"
          value="${this.state[field]}" ${disabled ? "disabled" : ""}>
      </label>`;

    this.panelEl.innerHTML = `
      <div class="lighting-layout">
        <section class="lighting-modes-pane">
          <h2 class="pane-section-title heading-with-icon"><img src="./assets/icons/nav-lighting.png" class="card-icon-img" alt="" width="22" height="22"><span>${L("led_modes_title")}</span></h2>
          <div class="led-modes-grid">
            ${this.getDeviceModes().map((effect) => {
              const active = mode.id === effect.id;
              const kind = inferModeVisualMeta(effect).kind;
              return `<button type="button" class="led-mode-btn ${active ? "active" : ""}" data-led-mode="${effect.id}" aria-pressed="${active}">
                <span class="led-glyph" data-effect="${kind}">${modeGlyph(kind)}</span><span class="lm-name">${this._modeName(effect)}</span></button>`;
            }).join("")}
          </div>
        </section>
        <section class="lighting-controls-pane">
          <h2 class="pane-section-title heading-with-icon"><img src="./assets/icons/cat-control.png" class="card-icon-img" alt="" width="22" height="22"><span>${L("led_params_title")}</span></h2>
          ${mode.isCustom ? `<p class="panel-note">${L("custom_led_hint")}</p>` : ""}
          ${slider("led_brightness", "brightness", 0, 4, mode.isOff)}
          ${slider("led_speed", "speed", speedMin, speedMax, mode.isOff || mode.isCustom || flags.speed === false)}
          ${showDirection ? `<div class="control-row">
            <span class="control-label-line">${L("led_direction")}</span>
            <div class="seg-pills">${directions.map(([value, name]) =>
              pill(this.state.direction === value, "direction", value, L(`dir_${name}`))).join("")}</div>
          </div>` : ""}
          ${canRainbow ? `<div class="control-row">
            <span class="control-label-line">${L("led_color_mode")}</span>
            <div class="seg-pills">${pill(this.state.rainbow, "rainbow", "true", L("color_rainbow"))}
              ${pill(!this.state.rainbow, "rainbow", "false", L("color_single"))}</div>
          </div>` : ""}
          ${canColor || mode.isCustom ? `<div class="control-row">
            <span class="control-label-line"><span>${L("led_palette")}</span><span class="control-val" data-color-label>${color.toUpperCase()}</span></span>
            <div class="swatch-row">
              ${SWATCH_COLORS.map((hex) => `<button type="button" class="color-swatch" style="--swatch:${hex}" data-swatch="${hex}"
                title="${hex}" aria-label="${hex}"></button>`).join("")}
              <label class="hex-picker-wrap color-control">
                <input type="color" id="led-color" value="${color}" aria-label="${L("led_palette")}">
              </label>
            </div>
          </div>` : ""}
        </section>
      </div>`;

    this.panelEl.querySelectorAll("[data-led-mode]").forEach((button) => {
      button.onclick = () => this._update({ modeId: Number(button.dataset.ledMode) });
    });
    this.panelEl.querySelectorAll("[data-range]").forEach((input) => {
      this._updateRange(input);
      input.oninput = () => {
        this._updateRange(input);
        this._update({ [input.dataset.range]: input.valueAsNumber }, 150);
      };
    });
    this.panelEl.querySelectorAll("[data-direction]").forEach((button) => {
      button.onclick = () => this._update({ direction: Number(button.dataset.direction) });
    });
    this.panelEl.querySelectorAll("[data-rainbow]").forEach((button) => {
      button.onclick = () => this._update({ rainbow: button.dataset.rainbow === "true" });
    });
    this.panelEl.querySelectorAll("[data-swatch]").forEach((button) => {
      button.onclick = () => {
        if (mode.isCustom) this._setPaintColor(button.dataset.swatch);
        else this._update({ colorHex: button.dataset.swatch, rainbow: false }, 150);
      };
    });
    const input = this.panelEl.querySelector("#led-color");
    if (input) input.oninput = () => mode.isCustom ? this._setPaintColor(input.value) :
      this._update({ colorHex: input.value, rainbow: false }, 150);
    this._updateColorControls(color);
  }

  _updateRange(input) {
    const min = Number(input.min);
    const progress = 100 * (input.valueAsNumber - min) / (Number(input.max) - min);
    input.style.setProperty("--range-progress", `${progress}%`);
    input.previousElementSibling.querySelector("output").value = input.dataset.range === "brightness" ?
      `${progress}%` : `${input.value} / ${input.max}`;
  }

  _setPaintColor(color) {
    this.paintColorHex = color;
    const picker = this.toolbarEl.querySelector("#paint-color");
    if (picker && picker.value !== color) picker.value = color;
    const label = this.toolbarEl.querySelector("[data-paint-hex]");
    if (label) label.textContent = color.toUpperCase();
    this._updateColorControls(color);
    this.callbacks.onPainterColorChange(color);
  }

  _updateColorControls(color) {
    const normalizedColor = color.toLowerCase();
    const input = this.panelEl.querySelector("#led-color");
    if (input && input.value !== color) input.value = color;
    const label = this.panelEl.querySelector("[data-color-label]");
    if (label) label.textContent = color.toUpperCase();
    this.panelEl.querySelectorAll("[data-swatch], [data-rainbow]").forEach((button) => {
      const active = button.dataset.swatch ? button.dataset.swatch.toLowerCase() === normalizedColor :
        (button.dataset.rainbow === "true") === this.state.rainbow;
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", String(active));
    });
  }

  _update(patch, delay = 0) {
    if (Object.entries(patch).every(([key, value]) => this.state[key] === value)) return;
    Object.assign(this.state, patch);
    this.callbacks.onLightingChange(patch, this.getActiveModeDef(), delay);
    if ("modeId" in patch || "direction" in patch) {
      this.renderToolbar();
      this.renderPanel();
      const selector = "modeId" in patch ? `[data-led-mode="${patch.modeId}"]` : `[data-direction="${patch.direction}"]`;
      this.panelEl.querySelector(selector)?.focus({ preventScroll: true });
    } else if ("colorHex" in patch || "rainbow" in patch) {
      this._updateColorControls(this.state.colorHex);
    }
  }
}
