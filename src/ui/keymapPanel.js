/**
 * KZZI M HUB Web — Key Remapping Stage Toolbar & 6-Tab Action Picker
 */

import { uiText, escapeHtml } from "./i18nHelper.js";
import { normalizePid, PRIMARY_DEVICE_PID } from "../data/devices.js";

const MODEL_SPECIFIC_LIGHTING_ACTIONS = new Set(["kbin_led_preset_2", "kbin_led_preset_3", "kbin_led_toggle"]);

// Windows-specific Consumer/App Launch usages that macOS does not support
const WIN_ONLY_MEDIA_IDS = new Set([
  "media_player",
  "media_mail",
  "media_calc",
  "media_explorer",
  "media_browser_home",
  "media_browser_search",
  "media_browser_back",
  "media_browser_forward",
  "media_browser_stop",
  "media_browser_refresh",
  "media_browser_fav",
]);

// Native hardware HID combos (type 0x09, code1 0x01, code2 = (modMask << 16) | hidUsage) for macOS
export const MAC_OFFICE_ACTIONS = Object.freeze([
  { id: "mac_cut", category: "macos", subCategory: "shortcuts", labelSc: "剪切 (⌘+X)", labelEn: "Cut (⌘+X)", shortLabel: "⌘+X", kzziTuple: [9, 1, 0x0008001b] },
  { id: "mac_copy", category: "macos", subCategory: "shortcuts", labelSc: "复制 (⌘+C)", labelEn: "Copy (⌘+C)", shortLabel: "⌘+C", kzziTuple: [9, 1, 0x00080006] },
  { id: "mac_paste", category: "macos", subCategory: "shortcuts", labelSc: "粘贴 (⌘+V)", labelEn: "Paste (⌘+V)", shortLabel: "⌘+V", kzziTuple: [9, 1, 0x00080019] },
  { id: "mac_save", category: "macos", subCategory: "shortcuts", labelSc: "保存 (⌘+S)", labelEn: "Save (⌘+S)", shortLabel: "⌘+S", kzziTuple: [9, 1, 0x00080016] },
  { id: "mac_undo", category: "macos", subCategory: "shortcuts", labelSc: "撤销 (⌘+Z)", labelEn: "Undo (⌘+Z)", shortLabel: "⌘+Z", kzziTuple: [9, 1, 0x0008001d] },
  { id: "mac_select_all", category: "macos", subCategory: "shortcuts", labelSc: "全选 (⌘+A)", labelEn: "Select All (⌘+A)", shortLabel: "⌘+A", kzziTuple: [9, 1, 0x00080004] },
  { id: "mac_spotlight", category: "macos", subCategory: "shortcuts", labelSc: "聚焦搜索 (⌘+Space)", labelEn: "Spotlight (⌘+Space)", shortLabel: "⌘+Spc", kzziTuple: [9, 1, 0x0008002c] },
  { id: "mac_switch_app", category: "macos", subCategory: "shortcuts", labelSc: "切换应用 (⌘+Tab)", labelEn: "Switch App (⌘+Tab)", shortLabel: "⌘+Tab", kzziTuple: [9, 1, 0x0008002b] },
  { id: "mac_close_window", category: "macos", subCategory: "shortcuts", labelSc: "关闭窗口 (⌘+W)", labelEn: "Close Window (⌘+W)", shortLabel: "⌘+W", kzziTuple: [9, 1, 0x0008001a] },
  { id: "mac_quit_app", category: "macos", subCategory: "shortcuts", labelSc: "退出应用 (⌘+Q)", labelEn: "Quit App (⌘+Q)", shortLabel: "⌘+Q", kzziTuple: [9, 1, 0x00080014] },
  { id: "mac_hide_app", category: "macos", subCategory: "shortcuts", labelSc: "隐藏应用 (⌘+H)", labelEn: "Hide App (⌘+H)", shortLabel: "⌘+H", kzziTuple: [9, 1, 0x0008000b] },
  { id: "mac_lock_screen", category: "macos", subCategory: "shortcuts", labelSc: "锁定屏幕 (⌃+⌘+Q)", labelEn: "Lock Screen (⌃+⌘+Q)", shortLabel: "⌃⌘Q", kzziTuple: [9, 1, 0x00090014] },
  { id: "mac_screenshot", category: "macos", subCategory: "shortcuts", labelSc: "区域截图 (⌘+⇧+4)", labelEn: "Screenshot Area (⌘+⇧+4)", shortLabel: "⌘⇧4", kzziTuple: [9, 1, 0x000a0021] },
  { id: "mac_screenshot_bar", category: "macos", subCategory: "shortcuts", labelSc: "截屏与录屏 (⌘+⇧+5)", labelEn: "Screenshot Bar (⌘+⇧+5)", shortLabel: "⌘⇧5", kzziTuple: [9, 1, 0x000a0022] },
  { id: "mac_mission_control", category: "macos", subCategory: "shortcuts", labelSc: "调度中心 (⌃+↑)", labelEn: "Mission Control (⌃+↑)", shortLabel: "⌃+↑", kzziTuple: [9, 1, 0x00010052] },
  { id: "mac_force_quit", category: "macos", subCategory: "shortcuts", labelSc: "强制退出 (⌥+⌘+Esc)", labelEn: "Force Quit (⌥+⌘+Esc)", shortLabel: "⌥⌘Esc", kzziTuple: [9, 1, 0x000c0029] },
]);

const MAC_ACTIONS_BY_ID = Object.freeze(Object.fromEntries(MAC_OFFICE_ACTIONS.map((a) => [a.id, a])));
const MAC_ACTIONS_BY_TUPLE = new Map(
  MAC_OFFICE_ACTIONS.map((a) => [`${a.kzziTuple[0]}:${a.kzziTuple[1]}:${a.kzziTuple[2] >>> 0}`, a])
);

const MAC_MOD_LABELS = Object.freeze({
  0x01: "⌃ LCtrl", 0x02: "⇧ LShift", 0x04: "⌥ LOpt", 0x08: "⌘ LCmd",
  0x10: "⌃ RCtrl", 0x20: "⇧ RShift", 0x40: "⌥ ROpt", 0x80: "⌘ RCmd",
});

export function findOsActionByTuple(type, code1 = 0, code2 = 0, osMode = "win") {
  if (osMode === "mac") {
    const key = `${Number(type) & 0xff}:${Number(code1) >>> 0}:${Number(code2) >>> 0}`;
    return MAC_ACTIONS_BY_TUPLE.get(key) || null;
  }
  return null;
}

export function formatOsComboLabel(binding, catalog, osMode = "win", short = false) {
  if (!binding) return null;
  const t = Number(binding.type) & 0xff;
  const c1 = Number(binding.code1) >>> 0;
  const c2 = Number(binding.code2) >>> 0;
  let modMask = 0;
  let targetAct = null;
  let fallbackCode = 0;

  if (t === 0x09 && c1 === 0x01 && (c2 >>> 24) === 0x00 && ((c2 >>> 16) & 0xff) !== 0) {
    modMask = (c2 >>> 16) & 0xff;
    fallbackCode = c2 & 0xff;
    targetAct = catalog?.getActionByHidUsage?.(fallbackCode) || catalog?.getActionByVk?.(fallbackCode);
  } else if (t === 0x02 && c1 > 0 && c2 > 0) {
    modMask = c1 & 0xff;
    fallbackCode = c2 & 0xff;
    targetAct = catalog?.getActionByVk?.(fallbackCode);
  } else {
    return null;
  }

  const mac = osMode === "mac";
  const parts = [];
  if (modMask & 0x11) parts.push(mac ? "⌃" : "Ctrl");
  if (modMask & 0x22) parts.push(mac ? "⇧" : "Shift");
  if (modMask & 0x44) parts.push(mac ? "⌥" : "Alt");
  if (modMask & 0x88) parts.push(mac ? "⌘" : "Win");
  const keyLabel = (mac && targetAct?.vkCode && macKeyLegend(targetAct.vkCode)) ||
    targetAct?.shortLabel || `0x${fallbackCode.toString(16).toUpperCase()}`;
  parts.push(keyLabel);
  return short ? parts.join(mac ? "" : "+") : parts.join(" + ");
}

const vkRange = (start, count) => Array.from({ length: count }, (_, index) => start + index);
const vkLetters = (letters) => Array.from(letters, (letter) => letter.charCodeAt(0));
const MAIN_KEYS = [
  [0x1b, [null, 4], ...vkRange(0x70, 4), [null, 2], ...vkRange(0x74, 4), [null, 2], ...vkRange(0x78, 4)],
  [0xc0, ...vkRange(0x31, 9), 0x30, 0xbd, 0xbb, [0x08, 8]],
  [[0x09, 6], ...vkLetters("QWERTYUIOP"), 0xdb, 0xdd, [0xdc, 6]],
  [[0x14, 7], ...vkLetters("ASDFGHJKL"), 0xba, 0xde, [0x0d, 9]],
  [[0xa0, 9], ...vkLetters("ZXCVBNM"), 0xbc, 0xbe, 0xbf, [0xa1, 11]],
  [[0xa2, 5], [0x5b, 5], [0xa4, 5], [0x20, 25], [0xa5, 5], [0x5c, 5], [0x5d, 5], [0xa3, 5]],
];
const NAV_KEYS = [
  [0x2c, 0x91, 0x13], [0x2d, 0x24, 0x21], [0x2e, 0x23, 0x22], [],
  [[null, 4], 0x26], [0x25, 0x28, 0x27],
];
const NUMPAD_KEYS = [
  [], [0x90, 0x6f, 0x6a, 0x6d], [0x67, 0x68, 0x69, [0x6b, 4, 2]], [0x64, 0x65, 0x66],
  [0x61, 0x62, 0x63, [0xfd, 4, 2]], [[0x60, 8], 0x6e],
];
const EXTRA_KEYS = [0xfa, 0xfb, ...vkRange(0x7c, 12), "key_disabled"];
const KEY_LEGENDS = {
  0xc0: "` ~", 0x08: "Backspace", 0xa0: "LShift", 0xa1: "RShift", 0xa2: "LCtrl", 0xa3: "RCtrl",
  0x5b: "LWin", 0x5c: "RWin", 0xa4: "LAlt", 0xa5: "RAlt", 0x20: "Space", 0xfa: "Fn1", 0xfd: "Ent",
  0x60: "0", 0x61: "1", 0x62: "2", 0x63: "3", 0x64: "4", 0x65: "5", 0x66: "6", 0x67: "7", 0x68: "8", 0x69: "9",
};
const MAC_LEGENDS = {
  0xa2: "⌃ Ctrl", 0xa3: "⌃ Ctrl", 0xa4: "⌥ Opt", 0xa5: "⌥ Opt", 0x5b: "⌘ Cmd", 0x5c: "⌘ Cmd",
  0x08: "⌫ Del", 0x0d: "⏎ Return", 0xfd: "⏎",
};
const OS_ICONS = {
  win: '<path d="M3 4l8-1v8H3zm10-1l8-1v9h-8zM3 13h8v8l-8-1zm10 0h8v9l-8-1z" fill="currentColor" stroke="none"/>',
  mac: '<path d="M9 9V6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3Z"/>',
};

export function macKeyLegend(vk) {
  return MAC_LEGENDS[vk];
}

const WIN_QUICK_COMBOS = [
  { labelSc: "复制 (Ctrl+C)", labelEn: "Copy (Ctrl+C)", mods: 0x01, vk: 0x43, hid: 0x06 },
  { labelSc: "粘贴 (Ctrl+V)", labelEn: "Paste (Ctrl+V)", mods: 0x01, vk: 0x56, hid: 0x19 },
  { labelSc: "剪切 (Ctrl+X)", labelEn: "Cut (Ctrl+X)", mods: 0x01, vk: 0x58, hid: 0x1b },
  { labelSc: "撤销 (Ctrl+Z)", labelEn: "Undo (Ctrl+Z)", mods: 0x01, vk: 0x5a, hid: 0x1d },
  { labelSc: "保存 (Ctrl+S)", labelEn: "Save (Ctrl+S)", mods: 0x01, vk: 0x53, hid: 0x16 },
  { labelSc: "全选 (Ctrl+A)", labelEn: "Select All (Ctrl+A)", mods: 0x01, vk: 0x41, hid: 0x04 },
  { labelSc: "显示桌面 (Win+D)", labelEn: "Show Desktop (Win+D)", mods: 0x08, vk: 0x44, hid: 0x07 },
  { labelSc: "锁定电脑 (Win+L)", labelEn: "Lock PC (Win+L)", mods: 0x08, vk: 0x4c, hid: 0x0f },
  { labelSc: "区域截图 (Win+Shift+S)", labelEn: "Screenshot (Win+Shift+S)", mods: 0x0a, vk: 0x53, hid: 0x16 },
  { labelSc: "任务管理器 (Ctrl+Shift+Esc)", labelEn: "Task Mgr (Ctrl+Shift+Esc)", mods: 0x03, vk: 0x1b, hid: 0x29 },
  { labelSc: "切换窗口 (Alt+Tab)", labelEn: "Switch App (Alt+Tab)", mods: 0x04, vk: 0x09, hid: 0x2b },
  { labelSc: "关闭窗口 (Alt+F4)", labelEn: "Close App (Alt+F4)", mods: 0x04, vk: 0x73, hid: 0x3d },
];

const MAC_QUICK_COMBOS = [
  { labelSc: "复制 (⌘+C)", labelEn: "Copy (⌘+C)", mods: 0x08, vk: 0x43, hid: 0x06 },
  { labelSc: "粘贴 (⌘+V)", labelEn: "Paste (⌘+V)", mods: 0x08, vk: 0x56, hid: 0x19 },
  { labelSc: "剪切 (⌘+X)", labelEn: "Cut (⌘+X)", mods: 0x08, vk: 0x58, hid: 0x1b },
  { labelSc: "撤销 (⌘+Z)", labelEn: "Undo (⌘+Z)", mods: 0x08, vk: 0x5a, hid: 0x1d },
  { labelSc: "保存 (⌘+S)", labelEn: "Save (⌘+S)", mods: 0x08, vk: 0x53, hid: 0x16 },
  { labelSc: "全选 (⌘+A)", labelEn: "Select All (⌘+A)", mods: 0x08, vk: 0x41, hid: 0x04 },
  { labelSc: "聚焦搜索 (⌘+Space)", labelEn: "Spotlight (⌘+Space)", mods: 0x08, vk: 0x20, hid: 0x2c },
  { labelSc: "锁定屏幕 (⌃+⌘+Q)", labelEn: "Lock Screen (⌃+⌘+Q)", mods: 0x09, vk: 0x51, hid: 0x14 },
  { labelSc: "区域截图 (⌘+⇧+4)", labelEn: "Screenshot Area (⌘+⇧+4)", mods: 0x0a, vk: 0x34, hid: 0x21 },
  { labelSc: "强制退出 (⌥+⌘+Esc)", labelEn: "Force Quit (⌥+⌘+Esc)", mods: 0x0c, vk: 0x1b, hid: 0x29 },
  { labelSc: "切换应用 (⌘+Tab)", labelEn: "Switch App (⌘+Tab)", mods: 0x08, vk: 0x09, hid: 0x2b },
  { labelSc: "关闭窗口 (⌘+W)", labelEn: "Close Window (⌘+W)", mods: 0x08, vk: 0x57, hid: 0x1a },
];

export class KeymapPanel {
  constructor(toolbarEl, panelEl, catalog, callbacks = {}) {
    this.toolbarEl = toolbarEl;
    this.railEl = callbacks.railEl || null;
    this.panelEl = panelEl;
    this.catalog = catalog;
    this.callbacks = callbacks;
    this._railRenderKey = "";

    this.lang = "sc";
    this.activeTab = "basic"; // 'basic' | 'combo' | 'media' | 'mouse' | 'system' | 'macro'
    this.searchQuery = "";

    this.activeLayer = 0;
    this.osLayerMode = "win";
    this.tapEnabled = false;
    this.selectedKey = null;
    this.currentBindingLabel = "";

    // Combo builder state
    this.comboModMask = 0x01; // LCtrl default
    this.comboTargetVk = 0x43; // 'C'
    this.isCapturingKey = false;

    // Macro bind state
    this.macros = [];
    this.selectedMacroId = "";
    this.macroLoopMode = 0; // 0: count, 1: until release, 2: until any key
    this.macroCycles = 1;

    this._onWindowKeyDown = this._handleCaptureKeyDown.bind(this);
    window.addEventListener("keydown", this._onWindowKeyDown, true);
  }

  setCatalog(catalog) {
    this.catalog = catalog;
    this.renderPanel();
  }

  setState({ lang, device, activeLayer, osLayerMode, tapEnabled, selectedKey, currentBindingLabel, currentBinding, macros, hardwareSynced }) {
    if (lang) this.lang = lang;
    if (device !== undefined) this.device = device;
    if (activeLayer !== undefined) this.activeLayer = activeLayer;
    const osChanged = osLayerMode && this.osLayerMode !== osLayerMode;
    if (osLayerMode) this.osLayerMode = osLayerMode;
    if (tapEnabled !== undefined) this.tapEnabled = tapEnabled;
    if (selectedKey !== undefined) this.selectedKey = selectedKey;
    if (currentBindingLabel !== undefined) this.currentBindingLabel = currentBindingLabel;
    if (currentBinding !== undefined) this.currentBinding = currentBinding;
    if (hardwareSynced !== undefined) this.hardwareSynced = Boolean(hardwareSynced);
    if (osChanged && !this.panelEl.hidden) this._renderBodyOnly();
    else if (currentBinding !== undefined) this._highlightVirtualBinding(this.panelEl);
    if (macros !== undefined) {
      this.macros = macros;
      if (!macros.some((macro) => macro.id === this.selectedMacroId)) {
        this._selectMacro(macros[0]);
      }
    }
  }

  cancelCapture() {
    this.isCapturingKey = false;
  }

  _selectMacro(macro) {
    this.selectedMacroId = macro?.id ?? "";
    this.macroLoopMode = macro?.loopMode ?? 0;
    this.macroCycles = macro?.cycles ?? 1;
  }

  renderToolbar() {
    const L = (k) => uiText(this.lang, k);
    const layers = [0, 1, 2].map((idx) => ({ idx, label: L(`layer_${this.osLayerMode}_${idx}`) }));
    layers.push({ idx: 3, label: L("layer_3") });

    const keyInfoHtml = this.selectedKey
      ? `<div class="selected-key-chip">
           <span class="skc-badge">${escapeHtml(this.selectedKey.shortLabel || this.selectedKey.label || this.selectedKey.id)}</span>
           <span class="skc-arrow">→</span>
           <span class="skc-binding">${escapeHtml(this.currentBindingLabel || this.selectedKey.label)}</span>
         </div>`
      : `<div class="selected-key-chip"><span>${L("no_key_selected")}</span></div>`;

    this.toolbarEl.innerHTML = `
      <div class="toolbar-group">
        ${keyInfoHtml}
        <span class="baseline-hint-pill${this.hardwareSynced ? " is-synced" : ""}" title="${escapeHtml(L(this.hardwareSynced ? "hw_synced_tip" : "baseline_notice"))}">${escapeHtml(L(this.hardwareSynced ? "hw_synced_notice" : "baseline_notice"))}</span>
      </div>
      <div class="toolbar-group">
        <button type="button" class="btn btn-ghost btn-xs" id="btn-reset-single-key" ${!this.selectedKey ? "disabled" : ""}>
          ${L("reset_key")}
        </button>
        <button type="button" class="btn btn-ghost btn-xs" id="btn-reset-active-layer">
          ${L("reset_layer")}
        </button>
      </div>
    `;

    const resetKeyBtn = this.toolbarEl.querySelector("#btn-reset-single-key");
    if (resetKeyBtn) {
      resetKeyBtn.addEventListener("click", () => {
        if (this.callbacks.onResetSingleKey) this.callbacks.onResetSingleKey();
      });
    }

    const resetLayerBtn = this.toolbarEl.querySelector("#btn-reset-active-layer");
    if (resetLayerBtn) {
      resetLayerBtn.addEventListener("click", () => {
        if (this.callbacks.onResetLayer) this.callbacks.onResetLayer(this.activeLayer);
      });
    }

    if (this.railEl) {
      const railKey = `${this.lang}|${this.osLayerMode}|${this.activeLayer}|${this.tapEnabled}`;
      if (this._railRenderKey !== railKey || !this.railEl.childElementCount) {
        this._railRenderKey = railKey;
        this.railEl.setAttribute("aria-label", L("keymap_layers"));
        this.railEl.innerHTML = `
          <div class="seg-pills os-switch" role="group" aria-label="${L("os_layer_mode")}">
            ${["win", "mac"].map((os) => `<button type="button" class="seg-pill ${this.osLayerMode === os ? "active" : ""}"
              data-os-mode="${os}" aria-pressed="${this.osLayerMode === os}" ${os === "mac" ? `title="${escapeHtml(L("os_mac_tip"))}"` : ""}>
              <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${OS_ICONS[os]}</svg>${L(`os_${os}`)}
            </button>`).join("")}
          </div>
          <div class="seg-pills layer-stack" id="layer-switcher-pills" role="group" aria-label="${L("keymap_layers")}">
            ${layers
              .map(
                (ly) =>
                  `<button type="button" class="seg-pill ${this.activeLayer === ly.idx ? "active" : ""}" data-layer="${ly.idx}" aria-pressed="${this.activeLayer === ly.idx}">${ly.label}</button>`
              )
              .join("")}
          </div>
          <label class="switch-inline rail-tap-toggle">
            <span class="switch-text">${L("enable_tap")}</span>
            <input type="checkbox" id="chk-enable-tap" ${this.tapEnabled ? "checked" : ""} />
            <span class="switch-track"></span>
          </label>
        `;

        this.railEl.querySelectorAll("[data-os-mode]").forEach((button) => {
          button.onclick = () => {
            const mode = button.dataset.osMode;
            if (mode !== this.osLayerMode) this.callbacks.onOsModeChange?.(mode);
            this.railEl.querySelector(`[data-os-mode="${mode}"]`)?.focus({ preventScroll: true });
          };
        });

        this.railEl.querySelectorAll("[data-layer]").forEach((btn) => {
          btn.addEventListener("click", () => {
            const idx = Number(btn.dataset.layer);
            if (this.callbacks.onLayerChange) this.callbacks.onLayerChange(idx);
            this.railEl.querySelector(`[data-layer="${idx}"]`)?.focus({ preventScroll: true });
          });
        });

        const tapChk = this.railEl.querySelector("#chk-enable-tap");
        if (tapChk) {
          tapChk.addEventListener("change", () => {
            if (this.callbacks.onTapToggle) this.callbacks.onTapToggle(tapChk.checked);
          });
        }
      }
    }
  }

  renderPanel() {
    const L = (k) => uiText(this.lang, k);
    const tabs = [
      { id: "basic", label: L("tab_basic"), icon: "./assets/icons/nav-keymap.png" },
      { id: "combo", label: L("tab_combo"), icon: "./assets/icons/set-os.png" },
      { id: "media", label: L("tab_media"), icon: "./assets/icons/cat-media.png" },
      { id: "mouse", label: L("tab_mouse"), icon: "./assets/icons/cat-mouse.png" },
      { id: "system", label: L("tab_system"), icon: "./assets/icons/cat-control.png" },
      { id: "macro", label: L("tab_macro"), icon: "./assets/icons/nav-macro.png" },
    ];

    this.panelEl.innerHTML = `
      <div class="picker-header">
        <div class="picker-tabs" role="group" aria-label="${L("action_group")}">
          ${tabs
            .map(
              (tb) =>
                `<button type="button" class="picker-tab ${this.activeTab === tb.id ? "active" : ""}" data-ptab="${tb.id}" aria-pressed="${this.activeTab === tb.id}"><img src="${tb.icon}" class="tab-icon-img" alt="" width="17" height="17"><span>${tb.label}</span></button>`
            )
            .join("")}
        </div>
        <div class="picker-search-wrap">
          <button
            type="button"
            id="btn-capture-phys-key"
            class="btn btn-outline-accent btn-sm btn-capture ${this.isCapturingKey ? "capturing" : ""}"
          >
            ${this.isCapturingKey ? L("capturing_btn") : L("capture_btn")}
          </button>
          <input
            type="search"
            id="input-action-search"
            class="mhub-input"
            aria-label="${L("search_label")}"
            placeholder="${L("search_placeholder")}"
            value="${escapeHtml(this.searchQuery)}"
          />
        </div>
      </div>
      <div class="picker-body" id="picker-body-content"></div>
    `;

    this.panelEl.querySelectorAll("[data-ptab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.activeTab = btn.dataset.ptab;
        this.searchQuery = "";
        this.renderPanel();
      });
    });

    const capBtn = this.panelEl.querySelector("#btn-capture-phys-key");
    if (capBtn) {
      capBtn.addEventListener("click", () => {
        this.isCapturingKey = !this.isCapturingKey;
        this.renderPanel();
      });
      capBtn.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        this.isCapturingKey = false;
        this.renderPanel();
      });
    }

    const searchInput = this.panelEl.querySelector("#input-action-search");
    if (searchInput) {
      searchInput.addEventListener("input", () => {
        this.searchQuery = searchInput.value.trim();
        this._renderBodyOnly();
      });
    }

    this._renderBodyOnly();
  }

  _renderBodyOnly() {
    const body = this.panelEl.querySelector("#picker-body-content");
    if (!body) return;

    if (this.searchQuery) {
      this._renderSearchResults(body);
      return;
    }

    if (this.activeTab === "basic") this._renderBasicTab(body);
    else if (this.activeTab === "combo") this._renderComboTab(body);
    else if (this.activeTab === "media") this._renderActionCardsTab(body, ["media", this.osLayerMode === "mac" ? "macos" : "windows", "office"]);
    else if (this.activeTab === "mouse") this._renderActionCardsTab(body, ["mouse"]);
    else if (this.activeTab === "system") this._renderActionCardsTab(body, ["disabled", "lighting", "system", "internal"]);
    else if (this.activeTab === "macro") this._renderMacroBindTab(body);
  }

  _getActionsList() {
    const base = this.catalog?.KEY_ACTIONS || [];
    return this.osLayerMode === "mac" ? [...base, ...MAC_OFFICE_ACTIONS] : base;
  }

  _findActionById(id) {
    return MAC_ACTIONS_BY_ID[id] || this.catalog?.getActionById?.(id) || this._getActionsList().find((a) => a.id === id) || null;
  }

  _isActionSupported(action) {
    const device = this.device;
    if (this.osLayerMode === "mac") {
      if (action.category === "windows" || WIN_ONLY_MEDIA_IDS.has(action.id)) return false;
    } else if (action.category === "macos") {
      return false;
    }
    if ((action.kzziTuple?.[0] ?? action.type) === 0x0b) return Boolean(device?.features?.hasTouchKey);
    if (!MODEL_SPECIFIC_LIGHTING_ACTIONS.has(action.id)) return true;

    const gameGroupNum = device?.lighting?.gameGroupNum ?? device?.gameGroupNum ??
      Object.keys(device?.lighting?.gamePresets ?? {}).length;
    return normalizePid(device?.id ?? device?.pid) !== PRIMARY_DEVICE_PID && gameGroupNum > 1;
  }

  _getActionLabel(act) {
    if (!act) return "";
    if (this.lang === "en") return act.labelEn || act.label || act.id;
    return act.labelSc || act.label || act.labelEn || act.id;
  }

  _renderActionIcon(act) {
    if (act.category === "disabled") {
      return '<svg class="icon ac-svg" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="m6.5 6.5 11 11"/></svg>';
    }
    const src =
      act.category === "mouse" ? "./assets/icons/cat-mouse.png" :
      act.category === "media" ? "./assets/icons/cat-media.png" :
      act.category === "windows" || act.category === "macos" || act.category === "office" ? "./assets/icons/set-os.png" :
      act.category === "lighting" ? "./assets/icons/nav-lighting.png" :
      act.category === "system" || act.category === "internal" ? "./assets/icons/cat-control.png" :
      act.category === "macro" ? "./assets/icons/nav-macro.png" :
      "./assets/icons/nav-keymap.png";
    return `<img src="${src}" class="ac-icon-img" alt="" width="22" height="22">`;
  }

  _renderSearchResults(body) {
    const q = this.searchQuery.toLowerCase();
    const matches = this._getActionsList().filter((a) => {
      if (a.category === "macro" || !this._isActionSupported(a)) return false;
      const s1 = (a.labelSc || "").toLowerCase();
      const s2 = (a.labelEn || "").toLowerCase();
      const s3 = (a.label || "").toLowerCase();
      const s4 = (a.id || "").toLowerCase();
      return s1.includes(q) || s2.includes(q) || s3.includes(q) || s4.includes(q);
    });

    body.innerHTML = `
      <div class="action-card-grid">
        ${matches
          .map(
            (act) => `
          <button type="button" class="action-card" data-action-id="${act.id}">
            <span class="ac-icon">${this._renderActionIcon(act)}</span>
            <span class="ac-meta">
              <span class="ac-title">${this._getActionLabel(act)}</span>
              <span class="ac-sub">${act.labelEn || act.category || ""}</span>
            </span>
          </button>`
          )
          .join("")}
      </div>
    `;
    this._bindActionClicks(body);
  }

  _renderBasicTab(body) {
    const L = (key) => uiText(this.lang, key);
    const mac = this.osLayerMode === "mac";
    const cap = (key, placement = "") => {
      const action = typeof key === "string" ? this.catalog.getActionById(key) : this.catalog.getActionByVk(key) ??
        this._getActionsList().find(({ kzziTuple }) => kzziTuple?.[0] === 0x02 && kzziTuple[1] === key);
      if (!action) return "";
      const label = typeof key === "string" ? L("key_disable") :
        (mac && macKeyLegend(key)) || KEY_LEGENDS[key] || action.shortLabel || this._getActionLabel(action);
      return `<button type="button" class="vkb-key" data-action-id="${action.id}" aria-pressed="false"
        title="${escapeHtml(this._getActionLabel(action))}" ${placement}>${escapeHtml(label)}</button>`;
    };
    const cluster = (rows, name) => `<div class="vkb-cluster vkb-${name}">${rows.map((row, rowIndex) => {
      let column = 1;
      return row.map((entry) => {
        const [key, width = 4, height = 1] = Array.isArray(entry) ? entry : [entry];
        const placement = `style="grid-column:${column}/span ${width};grid-row:${rowIndex + 1}/span ${height}"`;
        column += width;
        return key == null ? "" : cap(key, placement);
      }).join("");
    }).join("")}</div>`;

    body.innerHTML = `
      <div class="vkb-wrap" tabindex="0" role="group" aria-label="${L("virtual_keyboard")}">
        <div class="vkb-board">
          ${cluster(MAIN_KEYS, "main")}
          ${cluster(NAV_KEYS, "nav")}
          ${cluster(NUMPAD_KEYS, "numpad")}
        </div>
      </div>
      <div class="vkb-extra-row" role="group" aria-label="${L("virtual_extra_keys")}">
        ${EXTRA_KEYS.map((key) => cap(key)).join("")}
      </div>`;
    this._highlightVirtualBinding(body);
    this._bindActionClicks(body);
  }

  _highlightVirtualBinding(container) {
    const binding = this.currentBinding;
    for (const button of container.querySelectorAll(".vkb-key")) {
      const [type, code1, code2] = this.catalog.getActionById(button.dataset.actionId).kzziTuple;
      const active = binding?.type === type && (type === 0
        ? this.activeLayer === 0 || Boolean(binding.isCustom)
        : binding.code1 === code1 && (binding.code2 >>> 0) === (code2 >>> 0));
      button.classList.toggle("is-bound", active);
      button.setAttribute("aria-pressed", String(active));
    }
  }

  _renderComboTab(body) {
    const L = (k) => uiText(this.lang, k);
    const mac = this.osLayerMode === "mac";
    const quickCombos = mac ? MAC_QUICK_COMBOS : WIN_QUICK_COMBOS;
    const mods = this.catalog?.MODIFIER_BITS?.length
      ? this.catalog.MODIFIER_BITS
      : [
          { bit: 0x01, id: "lctrl", label: "LCtrl" },
          { bit: 0x02, id: "lshift", label: "LShift" },
          { bit: 0x04, id: "lalt", label: "LAlt" },
          { bit: 0x08, id: "lwin", label: "LWin" },
          { bit: 0x10, id: "rctrl", label: "RCtrl" },
          { bit: 0x20, id: "rshift", label: "RShift" },
          { bit: 0x40, id: "ralt", label: "RAlt" },
          { bit: 0x80, id: "rwin", label: "RWin" },
        ];

    const targetCandidates = this._getActionsList().filter(
      (a) =>
        (a.kzziTuple ? a.kzziTuple[0] : a.type) === 0x02 &&
        a.category !== "modifiers"
    );

    body.innerHTML = `
      <div class="combo-builder">
        <div>
          <div style="font-weight:700;margin-bottom:4px">${L("combo_title")}</div>
          <div style="font-size:11.5px;color:var(--text-muted)">${L(mac ? "combo_desc_mac" : "combo_desc")}</div>
        </div>

        <div class="combo-row">
          ${mods
            .map((m) => {
              const checked = (this.comboModMask & m.bit) !== 0;
              const label = mac ? (MAC_MOD_LABELS[m.bit] || m.label) : m.label;
              return `
                <label class="mod-check-pill ${checked ? "checked" : ""}">
                  <input type="checkbox" data-mod-bit="${m.bit}" ${checked ? "checked" : ""} />
                  <span>${label}</span>
                </label>`;
            })
            .join("")}
        </div>

        <div class="combo-row">
          <span style="font-weight:600">${L("combo_target_label")}</span>
          <select id="combo-target-select" class="mhub-select" style="min-width:165px">
            ${targetCandidates
              .map((a) => {
                const vk = a.vkCode ?? a.kzziTuple?.[1] ?? 0;
                return `<option value="${vk}" ${vk === this.comboTargetVk ? "selected" : ""}>${this._getActionLabel(a)}</option>`;
              })
              .join("")}
          </select>
          <button type="button" id="btn-apply-combo" class="btn btn-primary" ${this.comboModMask === 0 ? "disabled" : ""}>
            ${L("combo_apply")}
          </button>
        </div>

        <div style="margin-top:4px">
          <div style="font-size:11.5px;font-weight:600;color:var(--text-secondary);margin-bottom:7px">
            ${this.lang === "en" ? "One-Click Common Shortcuts" : "常用组合快捷键一键绑定"}
          </div>
          <div class="action-card-grid">
            ${quickCombos.map(
              (qc, idx) => `
              <button type="button" class="action-card" data-quick-combo="${idx}">
                <span class="ac-icon"><img src="./assets/icons/set-os.png" class="ac-icon-img" alt="" width="22" height="22"></span>
                <span class="ac-meta">
                  <span class="ac-title">${this.lang === "en" ? qc.labelEn : qc.labelSc}</span>
                </span>
              </button>`
            ).join("")}
          </div>
        </div>
      </div>
    `;

    body.querySelectorAll("[data-mod-bit]").forEach((chk) => {
      chk.addEventListener("change", () => {
        const bit = Number(chk.dataset.modBit);
        if (chk.checked) this.comboModMask |= bit;
        else this.comboModMask &= ~bit;
        this._renderComboTab(body);
        body.querySelector(`[data-mod-bit="${bit}"]`)?.focus();
      });
    });

    const targetSel = body.querySelector("#combo-target-select");
    if (targetSel) {
      targetSel.addEventListener("change", () => {
        this.comboTargetVk = Number(targetSel.value);
      });
    }

    const applyComboBtn = body.querySelector("#btn-apply-combo");
    if (applyComboBtn) {
      applyComboBtn.addEventListener("click", () => {
        if (this.callbacks.onAssignCombo) {
          this.callbacks.onAssignCombo(this.comboModMask, this.comboTargetVk);
        }
      });
    }

    body.querySelectorAll("[data-quick-combo]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const qc = quickCombos[Number(btn.dataset.quickCombo)];
        if (qc && this.callbacks.onAssignCombo) {
          this.callbacks.onAssignCombo(qc.mods, qc.vk, qc.hid);
        }
      });
    });
  }

  _renderActionCardsTab(body, categories) {
    const catSet = new Set(categories);
    const items = this._getActionsList()
      .filter((a) => catSet.has(a.category) && this._isActionSupported(a))
      .sort((a, b) => (a.category === "disabled" ? -1 : b.category === "disabled" ? 1 : 0));

    body.innerHTML = `
      <div class="action-card-grid">
        ${items
          .map(
            (act) => `
          <button
            type="button"
            class="action-card ${act.category === "disabled" ? "danger-card" : ""}"
            data-action-id="${act.id}"
          >
            <span class="ac-icon">${this._renderActionIcon(act)}</span>
            <span class="ac-meta">
              <span class="ac-title">${this._getActionLabel(act)}</span>
              <span class="ac-sub">${this.lang === "en" ? act.labelSc || "" : act.labelEn || ""}</span>
            </span>
          </button>`
          )
          .join("")}
      </div>
    `;
    this._bindActionClicks(body);
  }

  _renderMacroBindTab(body) {
    const L = (k) => uiText(this.lang, k);
    const hasMacros = this.macros.length > 0;

    body.innerHTML = `
      <div class="combo-builder">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">
          <div style="font-weight:700">${L("macro_bind_title")}</div>
          <button type="button" id="btn-jump-macro-studio" class="btn btn-ghost btn-sm">
            ${L("macro_goto_studio")}
          </button>
        </div>

        <div class="combo-row">
          <label style="font-weight:600">${L("macro_select_label")}</label>
          <select id="bind-macro-select" class="mhub-select" style="min-width:210px" ${!hasMacros ? "disabled" : ""}>
            ${
              hasMacros
                ? this.macros
                    .map(
                      (m, idx) =>
                        `<option value="${escapeHtml(m.id)}" ${m.id === this.selectedMacroId ? "selected" : ""}>#${idx + 1} · ${escapeHtml(m.name)} (${m.events?.length || 0} events)</option>`
                    )
                    .join("")
                : `<option value="">(No macros yet)</option>`
            }
          </select>
        </div>

        <div class="combo-row">
          <span style="font-weight:600">${L("macro_loop_mode")}</span>
          <div class="seg-pills">
            ${["loop_count", "loop_release", "loop_anykey"].map((label, index) => {
              const active = this.macroLoopMode === index;
              return `<button type="button" class="seg-pill ${active ? "active" : ""}" data-mloop="${index}"
                aria-pressed="${active}" ${!hasMacros ? "disabled" : ""}>${L(label)}</button>`;
            }).join("")}
          </div>
          ${
            this.macroLoopMode === 0
              ? `<label style="display:inline-flex;align-items:center;gap:6px">
                   <span>${L("macro_cycles_label")}</span>
                   <input type="number" id="bind-macro-cycles" class="mhub-input" style="width:74px" min="1" max="255"
                     value="${this.macroCycles}" ${!hasMacros ? "disabled" : ""} />
                 </label>`
              : ""
          }
        </div>

        <div>
          <button type="button" id="btn-apply-macro-bind" class="btn btn-primary" ${!hasMacros ? "disabled" : ""}>
            ${L("macro_bind_apply")}
          </button>
        </div>
      </div>
    `;

    const jumpBtn = body.querySelector("#btn-jump-macro-studio");
    if (jumpBtn) {
      jumpBtn.addEventListener("click", () => {
        if (this.callbacks.onOpenMacroStudio) this.callbacks.onOpenMacroStudio();
      });
    }

    const macSel = body.querySelector("#bind-macro-select");
    if (macSel) {
      macSel.addEventListener("change", () => {
        this._selectMacro(this.macros.find((macro) => macro.id === macSel.value));
        this._renderMacroBindTab(body);
        body.querySelector("#bind-macro-select").focus();
      });
    }

    body.querySelectorAll("[data-mloop]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.macroLoopMode = Number(btn.dataset.mloop);
        this._renderMacroBindTab(body);
      });
    });

    const cycInput = body.querySelector("#bind-macro-cycles");
    if (cycInput) {
      cycInput.addEventListener("change", () => {
        this.macroCycles = Math.max(1, Math.min(255, Number(cycInput.value) || 1));
      });
    }

    const bindBtn = body.querySelector("#btn-apply-macro-bind");
    if (bindBtn) {
      bindBtn.addEventListener("click", () => {
        const idx = this.macros.findIndex((m) => m.id === this.selectedMacroId);
        const macro = this.macros[idx >= 0 ? idx : 0];
        if (macro && this.callbacks.onAssignMacro) {
          this.callbacks.onAssignMacro(macro, idx >= 0 ? idx : 0, this.macroLoopMode, this.macroCycles);
        }
      });
    }
  }

  _bindActionClicks(container) {
    container.querySelectorAll("[data-action-id]").forEach((el) => {
      el.addEventListener("click", () => {
        const id = el.dataset.actionId;
        const action = this._findActionById(id);
        if (action && this.callbacks.onAssignAction) {
          this.callbacks.onAssignAction(action);
        }
      });
    });
  }

  _handleCaptureKeyDown(ev) {
    if (!this.isCapturingKey || this.panelEl.hidden) return;
    ev.preventDefault();
    ev.stopPropagation();

    let action = null;
    if (this.catalog?.getActionByDomCode) {
      action = this.catalog.getActionByDomCode(ev.code);
    }
    if (!action && this.catalog?.getActionByVk && ev.keyCode) {
      action = this.catalog.getActionByVk(ev.keyCode);
    }
    this.isCapturingKey = false;
    this.renderPanel();

    if (ev.key !== "Escape" && action && this.callbacks.onAssignAction) {
      this.callbacks.onAssignAction(action);
    }
  }
}
