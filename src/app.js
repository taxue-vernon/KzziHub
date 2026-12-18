import * as Catalog from "./data/index.js";
import { DEFAULT_MODE_PALETTE_7, stripLegacyFnCtrlToggle } from "./protocol/index.js";
import { uiText as L, escapeHtml } from "./ui/i18nHelper.js";
import { KeyboardCanvas } from "./ui/keyboardCanvas.js";
import { KeymapPanel, macKeyLegend, findOsActionByTuple, formatOsComboLabel } from "./ui/keymapPanel.js";
import { LightingPanel, inferModeVisualMeta } from "./ui/lightingPanel.js";
import { MacroPanel } from "./ui/macroPanel.js";
import { SettingsPanel } from "./ui/settingsPanel.js";
import { ProtocolInspector } from "./ui/protocolInspector.js";
import { ProtocolBridge } from "./ui/protocolBridge.js";
import { SnapshotStore } from "./ui/snapshotStore.js";

const STATE_KEY = "kzzi_mhub_k68_state_v2";
const THEME_KEY = "kzzi_mhub_theme_v2";
const LANG_KEY = "kzzi_mhub_lang";
const FN_CTRL_MIGRATION_KEY = "kzzi_mhub_k68_fnctrl_v3";
const FROW_CFG_BYTE_KEY = "kzzi_mhub_k68_frow_cfg_v1";
const BASELINE_CONFIRMED_KEY = "kzzi_mhub_k68_baseline_v1";
const BACKUP_NUDGE_KEY = "kzzi_mhub_k68_backup_nudge_v1";
const SINGLETON_CHANNEL = "kzzi_mhub_k68_tab_v1";
const SINGLETON_LOCK = "kzzi_mhub_k68_singleton";
const MAX_UNDO = 30;
const RETRY_BACKOFF_MS = [1500, 3500, 7000];
const TABS = ["keymap", "lighting", "macro", "settings"];
const COLOR = /^#[0-9a-f]{6}$/i;
const LCTRL = { type: 0x02, code1: 0xa2, code2: 0 };
const FN_CTRL_TOGGLE = { type: 0x09, code1: 0x01, code2: 0x07000025 };
const MAC_BASE_KEYS = { 56: 0xa4, 57: 0x5b, 59: 0x5c };
const MAC_MEDIA_KEYS = { 1: 0x70, 2: 0x6f, 7: 0xb6, 8: 0xcd, 9: 0xb5, 10: 0xe2, 11: 0xea, 12: 0xe9 };
const WRITE_LABELS = { keymap: "keymap", macro: "macro", settings: "settings", lighting: "lighting",
  palette: "lighting", customRgb: "lighting" };
const ZH_SHORT_LEGENDS = Object.freeze({
  "Num/F": "数/F",
  SideLED: "侧灯",
  SideClr: "侧色",
  WinLk: "锁Win",
  Reset: "复位",
  Bat: "电量",
  "Spd-": "速-",
  "Spd+": "速+",
  "Bri-": "亮-",
  "Bri+": "亮+",
  LED: "灯效",
  Color: "换色",
});

function localizeShortLegend(label, lang) {
  if (!label || lang === "en") return label;
  return ZH_SHORT_LEGENDS[label] ?? label;
}

function stored(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function profileIndex(value, fallback = 0) {
  return Number.isInteger(value) && value >= 0 && value < 4 ? value : fallback;
}

function isSafeLearnedFRowOffset(index) {
  if (!Number.isInteger(index) || index < 0 || index >= 126) return false;
  if (index === 3 || (index >= 9 && index <= 11) || index === 22 || index === 24) return false;
  if (index >= 0x38 && index <= 0x5e) return false;
  return true;
}

function loadLearnedFRowByte() {
  try {
    const parsed = JSON.parse(stored(FROW_CFG_BYTE_KEY) || "null");
    if (parsed && isSafeLearnedFRowOffset(parsed.index) &&
        Number.isInteger(parsed.lockedVal) && Number.isInteger(parsed.unlockedVal) &&
        parsed.lockedVal !== parsed.unlockedVal) {
      return parsed;
    }
  } catch {}
  return null;
}

function isFnCtrlToggleBinding(binding) {
  return binding?.type === 0x09 && binding?.code1 === 0x01 && (binding?.code2 >>> 0) === 0x07000025;
}

function normalizeLayers(source, layout, stripLegacy = false) {
  const layers = Array.from({ length: 4 }, (_, layer) => Object.fromEntries(
    Object.entries(source?.[layer] || {}).filter(([slot, binding]) =>
      /^\d+$/.test(slot) && binding && Number.isInteger(binding.type))
  ));
  if (stripLegacy) stripLegacyFnCtrlToggle(layers, layout);
  return layers;
}

function defaultMacLayers(device) {
  if (device?.id !== Catalog.PRIMARY_DEVICE_PID) return [{}, {}, {}, {}];
  return [
    Object.fromEntries(Object.entries(MAC_BASE_KEYS).map(([slot, code1]) => [slot, { type: 0x02, code1, code2: 0 }])),
    {},
    Object.fromEntries(Object.entries(MAC_MEDIA_KEYS).map(([slot, usage]) =>
      [slot, { type: 0x09, code1: 1, code2: 0x02000000 | usage }])),
    {},
  ];
}

function modeParameters(lighting, previous) {
  const { brightness, speed, direction, rainbow, colorSlot, colorHex, colorEdited } = lighting;
  const palette = previous?.palette?.slice();
  if (palette && colorEdited && colorSlot != null) palette[colorSlot] = colorHex;
  return { brightness, speed, direction, rainbow, colorSlot, colorHex, colorEdited, ...(palette && { palette }) };
}

function rememberLightingMode(profile, modes) {
  const index = modes.find((mode) => mode.id === profile.lighting.modeId)?.zeroIndex;
  if (index >= 0 && index < profile.modeConfigs.length) {
    profile.modeConfigs[index] = modeParameters(profile.lighting, profile.modeConfigs[index]);
  }
}

function normalizeSleepMinutes(settings) {
  if (Number(settings.sleepMinutes) === 30) {
    settings.sleepMinutes = 20;
    delete settings.sleepIndex;
  }
}

function createProfile(device, source = {}) {
  source ??= {};
  const meta = device?.lighting;
  const light = source.lighting || {};
  const number = (value, min, max, fallback) => Number.isInteger(value) && value >= min && value <= max ? value : fallback;
  const rgb = source.customRgb instanceof Map ? source.customRgb : Object.entries(source.customRgb || {});
  const layout = Catalog.getLayoutByPid(device?.id);
  const stripLegacy = stored(FN_CTRL_MIGRATION_KEY) !== "1";
  const winLayers = normalizeLayers(source.winLayers ?? source.layers, layout, stripLegacy);
  const macLayers = normalizeLayers(source.macLayers ?? defaultMacLayers(device), layout, stripLegacy);
  const osLayerMode = source.osLayerMode === "mac" ? "mac" : "win";
  const modeId = number(light.modeId ?? light.uiModeId, 1, meta?.modes?.length ?? 19, (meta?.defLedIndex ?? 10) + 1);
  const speedMin = meta?.speedMin ?? 1;
  const speedMax = meta?.speedMax ?? (device?.fwType === 0 ? 5 : 4);
  const profile = {
    ...(source?.profileId != null && { profileId: source.profileId }),
    ...(typeof source?.name === "string" && { name: source.name }),
    ...(typeof source?.openUrl === "string" && { openUrl: source.openUrl }),
    osLayerMode, winLayers, macLayers, layers: osLayerMode === "mac" ? macLayers : winLayers,
    modeConfigs: Array.from({ length: 18 }, (_, index) => {
      const saved = source.modeConfigs?.[index];
      if (!saved) return null;
      const colorSlot = number(saved.colorSlot, 0, 6, 0);
      const palette = Array.isArray(saved.palette) ? DEFAULT_MODE_PALETTE_7.map((hex, slot) =>
        COLOR.test(saved.palette[slot]) ? saved.palette[slot].toLowerCase() : hex) : undefined;
      return {
        brightness: number(saved.brightness, 0, 4, meta?.defBri ?? 4),
        speed: number(saved.speed, speedMin, speedMax, meta?.speedDefault ?? speedMax),
        direction: number(saved.direction, 0, 3, 0),
        rainbow: saved.rainbow !== false,
        colorSlot,
        colorHex: COLOR.test(saved.colorHex) ? saved.colorHex.toLowerCase() : palette?.[colorSlot],
        colorEdited: saved.colorEdited ?? (COLOR.test(saved.colorHex) || Boolean(palette)),
        ...(palette && { palette }),
      };
    }),
    lighting: {
      modeId,
      brightness: number(light.brightness, 0, 4, meta?.defBri ?? 4),
      speed: number(light.speed, speedMin, speedMax, meta?.speedDefault ?? speedMax),
      direction: number(light.direction, 0, 3, 0),
      rainbow: meta?.modes?.find((mode) => mode.id === modeId)?.flags?.colorCount === 0 || light.rainbow !== false,
      colorHex: COLOR.test(light.colorHex) ? light.colorHex.toLowerCase() : "#60a5fa",
      colorEdited: light.colorEdited ?? COLOR.test(light.colorHex),
      colorSlot: number(light.colorSlot, 0, 6, 0),
      ...(light.customGroup != null && { customGroup: light.customGroup }),
    },
    customRgb: new Map(Array.from(rgb, ([index, hex]) => [Number(index), hex])
      .filter(([index, hex]) => Number.isInteger(index) && index >= 0 && index < 126 && COLOR.test(hex))),
    settings: {
      gameMode: true, sleepMinutes: 5, winLock: false, wasdSwap: false,
      tapEnabled: false, tapDelay: 20, ...source.settings, osMode: osLayerMode, autoOs: false,
    },
  };
  normalizeSleepMinutes(profile.settings);
  rememberLightingMode(profile, meta?.modes ?? []);
  return profile;
}

function serializeProfile(profile) {
  return { ...profile, customRgb: Object.fromEntries(profile.customRgb) };
}

function normalizeMacros(macros) {
  return Array.isArray(macros) ? macros.filter((macro) => Array.isArray(macro?.events)).slice(0, 64)
    .map((macro, index) => ({
      ...macro, id: String(macro.id ?? `macro_${index + 1}`), name: String(macro.name ?? `Macro ${index + 1}`),
      loopMode: [0, 1, 2].includes(macro.loopMode) ? macro.loopMode : 0,
      cycles: Math.max(1, Math.min(255, Number(macro.cycles) || 1)),
      events: macro.events.filter((event) => typeof event?.kind === "string"),
    })) : [];
}

class KzziMHubApp {
  constructor() {
    this.theme = stored(THEME_KEY) === "dark" ? "dark" : "light";
    this.lang = stored(LANG_KEY) === "en" ? "en" : "sc";
    this.activePid = Catalog.PRIMARY_DEVICE_PID;
    this.activeLayer = this.activeProfileIdx = this.selectedSlotIndex = 0;
    this.activeTab = "keymap";
    this.profilesByPid = new Map();
    this.macros = [];
    this.localFiles = new Map();
    this.cached = this._restoreStorage();
    this.baselineConfirmed = this.cached || stored(BASELINE_CONFIRMED_KEY) === "1";
    this.snapshots = new SnapshotStore();
    this.snapshotList = [];
    this.autoSnapshotTimer = null;
    this.undoStack = [];
    this._lastLightUndoAt = 0;
    this.pending = new Map();
    this.inFlight = new Set();
    this.failedWrites = new Set();
    this.failedJobs = new Map();
    this.autoRetryCount = 0;
    this.autoRetryTimer = null;
    this.userDisconnected = false;
    this.hardwareSynced = false;
    this._lightingSyncSeq = 0;
    this._lightingPendingCommit = false;
    this._lightingApplyTimer = null;
    this.tabId = typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2);
    this.tabLocked = false;
    this.isPrimaryTab = false;
    this._lockRelease = null;
    this._tabChannel = null;
    this.syncState = { phase: "idle", busy: false };
    this.connectionBusy = true;
    this.baselineReady = false;

    this.$ = (id) => document.getElementById(id);
    this.landing = this.$("connect-landing");
    this.workbench = this.$("workbench");
    this.stage = this.$("keyboard-stage-section");
    this.toolbar = this.$("keyboard-stage-toolbar");
    this.stageRail = this.$("keyboard-stage-rail");
    this.dialog = this.$("modal-card");
    this.inspector = new ProtocolInspector(this.$("protocol-drawer"), {
      onToast: (message) => this.showToast(message),
      onCloseDrawer: () => this.toggleProtocolDrawer(false, true),
      onProbeReadback: () => void this._probeExperimentalReadback(),
    });
    this.protocol = new ProtocolBridge(this.getActiveDevice(), this.getActiveLayout(),
      (packet) => this.inspector.addPacket(packet));
    this.protocol.onSyncState((state) => this._onSyncState(state));
    this.protocol.onNotify((event) => this._onNotify(event));
    this._initComponents();
    this._bindEvents();
  }

  _initComponents() {
    this.landingKeyboard = new KeyboardCanvas(this.$("landing-keyboard"), null, { decorative: true });
    this.landingKeyboard.setLayout(this.getActiveDevice(), this.getActiveLayout());
    this.kbCanvas = new KeyboardCanvas(this.$("keyboard-canvas-host"), this.$("key-tooltip"), {
      canTrackLiveKeys: () => !this.workbench.hidden && !this.dialog.open &&
        !this.macroPanel?.isRecording && !this.keymapPanel?.isCapturingKey,
      resolveSlotForEvent: (event, keys) => {
        const act = event.code ? Catalog.getActionByDomCode(event.code) : null;
        const vk = act?.vkCode ?? event.keyCode ?? 0;
        const profile = this.getActiveProfile();
        const l0 = profile?.layers?.[0] || {};
        if (vk) {
          for (const [slotStr, binding] of Object.entries(l0)) {
            if (binding?.type === 0x02 && binding.code1 === vk) return Number(slotStr);
          }
        }
        if (event.code) {
          const factory = keys.find((k) => k.code === event.code);
          if (factory) return factory.slotIndex;
        }
        if (vk) {
          const byVk = keys.find((k) => k.vkCode === vk);
          if (byVk) return byVk.slotIndex;
          const fn1Hit = keys.find((k) => {
            const b = profile?.layers?.[1]?.[k.slotIndex] ?? k.fn1Action;
            return b?.type === 0x02 && b.code1 === vk;
          });
          if (fn1Hit) return fn1Hit.slotIndex;
        }
        return null;
      },
      onSelectKey: (key) => {
        this.selectedSlotIndex = key.slotIndex;
        if (this.activeTab === "keymap") this._refreshKeymapToolbar();
      },
      onCustomRgbChange: (rgb) => {
        const device = this.getActiveDevice();
        const snapshot = new Map(rgb);
        const profile = this.getActiveProfile();
        const group = profile.lighting.customGroup;
        profile.customRgb = snapshot;
        this._persist();
        this._queueSave("rgb", () => this.protocol.writeCustomRgb(snapshot, device, group), 200);
      },
    });
    this.keymapPanel = new KeymapPanel(this.toolbar, this.$("panel-keymap"), Catalog, {
      railEl: this.stageRail,
      onOsModeChange: (osMode) => this._changeSettings({ osMode }),
      onLayerChange: (layer) => {
        this.activeLayer = layer;
        this._refreshAllKeyViews();
      },
      onTapToggle: (tapEnabled) => this._changeSettings({ tapEnabled }),
      onResetSingleKey: () => this._resetSelectedKey(),
      onResetLayer: (layer) => this._resetLayer(layer),
      onAssignAction: (action) => this._assignAction(action),
      onAssignCombo: (mods, vk, usage) => this._commitKeyBinding({
        type: 0x09, code1: 1, code2: ((mods & 0xff) << 16) | ((usage ?? Catalog.VK_TO_HID_MAP[vk] ?? 4) & 0xff),
      }),
      onAssignMacro: (macro, index, loop, cycles) => {
        this._queueMacroTable(true);
        this._commitKeyBinding(this._macroBinding(macro, index, loop, cycles));
      },
      onOpenMacroStudio: () => this.switchTab("macro"),
    });
    this.lightingPanel = new LightingPanel(this.toolbar, this.$("panel-lighting"), {
      onLightingChange: (patch, mode, delay) => this._changeLighting(patch, mode, delay),
      onPainterToolChange: (tool, hex) => this.kbCanvas.setPainterTool(tool, hex),
      onPainterColorChange: (hex) => this.kbCanvas.applyColorToSelectedPaintSlots(hex),
      onPainterPreset: (preset) => this.kbCanvas.selectPresetGroup(preset),
    });
    this.macroPanel = new MacroPanel(this.$("panel-macro"), Catalog, {
      onMacrosChange: (macros, change) => this._changeMacros(macros, change),
      onPromptRename: (macro, done) => this._prompt(L(this.lang, "macro_rename"), macro.name, "text", done),
      onToast: (message, kind) => this.showToast(message, kind),
    });
    this.settingsPanel = new SettingsPanel(this.$("panel-settings"), {
      onSettingsChange: (delta) => this._changeSettings(delta),
      onToggleFnCtrl: (enabled) => void this._handleFnCtrlToggle(enabled),
      onRecoverFRow: () => void this._recoverFromFRowLock(),
      onCheckMacFw: () => this._openMacFwCheckModal(),
      onRestoreSnapshot: (id) => void this._restoreSnapshot(id),
      onRequestFactoryReset: () => this._factoryReset(),
      onImport: () => this.$("file-import-input").click(),
      onExport: (format) => this._export(format),
      onLocalImport: () => this._importLocal(),
    });
  }

  async boot() {
    this._applyLanguage(this.lang);
    this._registerServiceWorker();
    await this._initSingletonLock();
    void this._refreshSnapshots();
    try {
      if (!this.tabLocked) {
        const snapshot = await this.protocol.tryAutoReconnect(Catalog.WEBHID_FILTERS);
        if (snapshot) await this._finishConnection(snapshot);
      }
    } catch (error) {
      if (this.protocol.client.device) await this.protocol.disconnectWebHid().catch(() => {});
      console.debug("M HUB auto-reconnect:", error);
    } finally {
      this.connectionBusy = false;
      this._renderSync();
      if (location.protocol === "file:") this._landingMessage(L(this.lang, "serve_hint"));
    }
  }

  _registerServiceWorker() {
    if (!("serviceWorker" in navigator)) return;
    if (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1") {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    }
  }

  async _initSingletonLock() {
    try {
      if (typeof BroadcastChannel !== "undefined") {
        this._tabChannel = new BroadcastChannel(SINGLETON_CHANNEL);
        this._tabChannel.onmessage = (event) => {
          const msg = event.data;
          if (!msg || msg.tabId === this.tabId) return;
          if (msg.type === "hello" && this.isPrimaryTab && !this.tabLocked) {
            this._tabChannel.postMessage({ type: "occupied", tabId: this.tabId });
          } else if (msg.type === "occupied" && !this.isPrimaryTab) {
            this._setTabLocked(true);
          } else if (msg.type === "takeover") {
            this._releaseSingletonLock();
            this.isPrimaryTab = false;
            this._setTabLocked(true);
            if (this.protocol.isLiveHid) {
              void this._disconnect(true).then(() => this.showToast(L(this.lang, "singleton_taken_over"), "warn"));
            }
          }
        };
      }
    } catch {}

    await this._tryAcquireSingletonLock();
    try { this._tabChannel?.postMessage({ type: "hello", tabId: this.tabId }); } catch {}
  }

  _tryAcquireSingletonLock() {
    if (!navigator.locks?.request) {
      this.isPrimaryTab = true;
      this._setTabLocked(false);
      return Promise.resolve(true);
    }
    return new Promise((resolve) => {
      navigator.locks.request(SINGLETON_LOCK, { ifAvailable: true }, (lock) => {
        if (!lock) {
          this.isPrimaryTab = false;
          this._setTabLocked(true);
          resolve(false);
          return;
        }
        this.isPrimaryTab = true;
        this._setTabLocked(false);
        resolve(true);
        return new Promise((release) => {
          this._lockRelease = release;
        });
      }).catch(() => {
        this.isPrimaryTab = true;
        this._setTabLocked(false);
        resolve(true);
      });
    });
  }

  _releaseSingletonLock() {
    if (this._lockRelease) {
      const release = this._lockRelease;
      this._lockRelease = null;
      release();
    }
  }

  _setTabLocked(locked) {
    this.tabLocked = Boolean(locked);
    const banner = this.$("singleton-banner");
    if (banner) banner.hidden = !this.tabLocked;
    this._renderSync();
  }

  async _takeoverTab() {
    try { this._tabChannel?.postMessage({ type: "takeover", tabId: this.tabId }); } catch {}
    await new Promise((r) => setTimeout(r, 120));
    await this._tryAcquireSingletonLock();
    if (!this.tabLocked && !this.protocol.isLiveHid && !this.connectionBusy) {
      this.userDisconnected = false;
      void this._autoReconnectOnPlug();
    }
  }

  getActiveDevice() {
    return Catalog.getDeviceByPid(this.activePid) ?? Catalog.DEVICES[0];
  }

  getActiveLayout() {
    return Catalog.getLayoutByPid(this.activePid) ?? Object.values(Catalog.LAYOUTS)[0];
  }

  getProfilesForPid(pid) {
    if (!this.profilesByPid.has(pid)) {
      this.profilesByPid.set(pid, Array.from({ length: 4 }, () => createProfile(Catalog.getDeviceByPid(pid))));
    }
    return this.profilesByPid.get(pid);
  }

  getActiveProfile() {
    return this.getProfilesForPid(this.activePid)[this.activeProfileIdx];
  }

  _restoreStorage() {
    try {
      const data = JSON.parse(stored(STATE_KEY));
      if (!data) return false;
      const groups = data.profilesByPid ?? { [data.pid ?? this.activePid]: data.profiles ?? (data.layers ? [data] : null) };
      for (const [pid, profiles] of Object.entries(groups)) {
        const device = Catalog.getDeviceByPid(pid);
        if (!device || !Array.isArray(profiles) || !profiles.length) continue;
        this.profilesByPid.set(device.id, Array.from({ length: 4 }, (_, index) => createProfile(device, profiles[index])));
      }
      this.activeProfileIdx = profileIndex(data.activeProfileIndex ?? data.activeProfileIdx);
      this.macros = normalizeMacros(data.macros);
      return this.profilesByPid.has(this.activePid);
    } catch { return false; }
  }

  _persist() {
    try {
      localStorage.setItem(STATE_KEY, JSON.stringify({
        activeProfileIndex: this.activeProfileIdx,
        profilesByPid: Object.fromEntries(Array.from(this.profilesByPid, ([pid, profiles]) => [pid, profiles.map(serializeProfile)])),
        macros: this.macros,
      }));
      this.cached = true;
    } catch {
      if (!this.storageError) this.showToast(L(this.lang, "storage_error"), "warn");
      this.storageError = true;
    }
  }

  async _connect() {
    if (this.connectionBusy || this.transitionBusy) return;
    if (this.tabLocked) await this._takeoverTab();
    this.userDisconnected = false;
    this.macroPanel.stopRecordingIfActive();
    this.kbCanvas.finishPainting();
    this._flushSaves();
    this.connectionBusy = true;
    this._renderSync();
    try {
      const snapshot = await this.protocol.connectWebHid(Catalog.WEBHID_FILTERS);
      if (snapshot) await this._finishConnection(snapshot);
    } catch (error) {
      const message = error.message === "WEBHID_UNSUPPORTED" ? L(this.lang, "toast_webhid_unsupported") : error.message;
      if (this.workbench.hidden) this._landingMessage(message);
      else this.showToast(message, "warn");
      if (!this.protocol.client.isConnected && !this.workbench.hidden) {
        await this.protocol.connectPreview().catch((failure) => this.showToast(failure.message, "error"));
      }
    } finally {
      this.connectionBusy = false;
      this._renderSync();
    }
  }

  async _autoReconnectOnPlug() {
    if (this.tabLocked || this.protocol.isLiveHid || this.connectionBusy || this.transitionBusy || this.userDisconnected) return;
    this.connectionBusy = true;
    this._renderSync();
    try {
      const snapshot = await this.protocol.tryAutoReconnect(Catalog.WEBHID_FILTERS);
      if (snapshot) {
        await this._finishConnection(snapshot);
        this.showToast(L(this.lang, "auto_reconnected"));
      }
    } catch (error) {
      console.debug("M HUB auto-reconnect on plug:", error);
    } finally {
      this.connectionBusy = false;
      this._renderSync();
    }
  }

  async _finishConnection(snapshot) {
    const device = Catalog.getDeviceByPid(snapshot.matchedPid ?? snapshot.productId) ??
      (snapshot.psd && Catalog.getDeviceByPsd(snapshot.psd)) ?? this.getActiveDevice();
    await this.protocol.setDeviceMeta(device, Catalog.getLayoutByPid(device.id));
    this.activePid = device.id;
    this.hardwareSynced = false;
    if (snapshot.hidDevice !== this.protocol.hidDevice) return;
    this.failedWrites.clear();
    this.failedJobs.clear();
    this.autoRetryCount = 0;
    clearTimeout(this.autoRetryTimer);
    this.baselineReady = Boolean(this.protocol.telemetry.online &&
      (snapshot.validSignature || snapshot.online && device.fwType === 0));
    this._mergeSnapshot(snapshot);
    this.protocol.syncCachedLayers(this.getActiveProfile().layers, this.getActiveLayout());
    if (this.baselineReady && this.baselineConfirmed) this._persist();
    this._showWorkbench();

    let hwReadOk = false;
    if (this.baselineReady && device.fwType !== 0) {
      hwReadOk = await this._syncHardwareProfileOnConnect(
        snapshot.hidDevice,
        snapshot.lighting?.customGroup ?? this.getActiveProfile().lighting.customGroup ?? 0
      );
    }
    if (snapshot.hidDevice !== this.protocol.hidDevice) return;

    if (!hwReadOk) {
      const needsBaselineConfirm = !this.baselineConfirmed;
      if (needsBaselineConfirm) {
        await this._discoverLocal().catch(() => {});
        if (snapshot.hidDevice !== this.protocol.hidDevice) return;
        this._openBaselineConfirmModal();
      } else {
        await this._migrateFnCtrl();
      }
    }
    if (!this.baselineReady && !snapshot.online && this.protocol.client.online) void this._readOnWake();
  }

  async _syncHardwareProfileOnConnect(hidDevice, customGroup = 0) {
    if (!this.protocol.isLiveHid || !this.protocol.telemetry.online) return false;
    this.wakeReading = true;
    this._renderSync();
    try {
      const hw = await this.protocol.readHardwareProfile({
        layout: this.getActiveLayout(),
        customGroup,
      });
      if (hidDevice !== this.protocol.hidDevice) return false;
      if (!hw?.supported) return false;
      this._applyHardwareProfile(hw);
      this.switchTab(this.activeTab);
      if (this.snapshotList.length === 0) {
        void this._saveSnapshot("hw", this.getActiveProfile().name || "K68");
      }
      const macroCount = Array.isArray(hw.macros) ? hw.macros.length : 0;
      const msg = L(this.lang, "hw_readback_synced")
        .replace("{layers}", String(hw.layersRead ?? 4))
        .replace("{macros}", String(macroCount));
      this.showToast(msg, "info", { duration: 4200 });
      return true;
    } catch (error) {
      console.debug("KzziHub hardware profile readback:", error);
      return false;
    } finally {
      this.wakeReading = false;
      this._drainSaves();
      this._renderSync();
    }
  }

  _applyHardwareProfile(hw) {
    if (!hw?.supported) return false;
    const profile = this.getActiveProfile();
    const device = this.getActiveDevice();
    const layout = this.getActiveLayout();
    const modes = device.lighting?.modes ?? [];

    if (Array.isArray(hw.layers) && !this.pending.has("profile") && !this.pending.has("osLayers")) {
      const normalized = normalizeLayers(hw.layers, layout, false);
      const l0 = normalized[0] || {};
      const isMacHw =
        l0[56]?.type === 0x02 && l0[56]?.code1 === 0xa4 &&
        l0[57]?.type === 0x02 && l0[57]?.code1 === 0x5b;
      if (isMacHw) {
        profile.osLayerMode = profile.settings.osMode = "mac";
        profile.macLayers = normalized;
        profile.layers = profile.macLayers;
      } else {
        profile.osLayerMode = profile.settings.osMode = "win";
        profile.winLayers = normalized;
        profile.layers = profile.winLayers;
      }
    }

    if (hw.customRgb instanceof Map && !this.pending.has("customRgb") && !this.pending.has("profile")) {
      profile.customRgb = new Map(hw.customRgb);
    }

    if (Array.isArray(hw.macros) && !this.pending.has("macros") && !this.pending.has("profile")) {
      const prevByName = new Map(this.macros.map((m) => [m.name, m]));
      const hydrated = hw.macros.map((m, index) => {
        const prev = prevByName.get(m.name);
        return {
          ...m,
          id: prev?.id ?? m.id ?? `macro_hw_${index + 1}`,
          loopMode: prev?.loopMode ?? m.loopMode ?? 0,
          cycles: prev?.cycles ?? m.cycles ?? 1,
        };
      });
      this.macros = normalizeMacros(hydrated);
      // Link any decoded hardware macro key bindings (`type === 0x0a`) to their hydrated macro IDs
      for (const layerMap of profile.layers) {
        for (const binding of Object.values(layerMap)) {
          if (binding?.type === 0x0a) {
            const idx0 = (((binding.code2 ?? 0) & 0xff) || binding.code1 || 1) - 1;
            if (this.macros[idx0]) binding.macroId = this.macros[idx0].id;
          }
        }
      }
    }

    if (Array.isArray(hw.modePalettes) && !this.pending.has("lighting") && !this.pending.has("profile")) {
      const speedMax = device.lighting?.speedMax ?? (device.fwType === 0 ? 5 : 4);
      for (let i = 0; i < profile.modeConfigs.length; i++) {
        const hwPal = hw.modePalettes[i];
        if (!Array.isArray(hwPal) || hwPal.length < 7) continue;
        const existing = profile.modeConfigs[i] || {
          brightness: device.lighting?.defBri ?? 4,
          speed: device.lighting?.speedDefault ?? speedMax,
          direction: 0,
          rainbow: true,
          colorSlot: 0,
        };
        const slot = Number.isInteger(existing.colorSlot) && existing.colorSlot >= 0 && existing.colorSlot < 7
          ? existing.colorSlot : 0;
        const hex = COLOR.test(hwPal[slot]) ? hwPal[slot].toLowerCase() : existing.colorHex;
        profile.modeConfigs[i] = {
          ...existing,
          palette: hwPal.slice(0, 7).map((c, idx) => COLOR.test(c) ? c.toLowerCase() : DEFAULT_MODE_PALETTE_7[idx]),
          colorHex: hex,
          colorEdited: COLOR.test(hex),
        };
      }
      const activeIdx = modes.find((m) => m.id === profile.lighting.modeId)?.zeroIndex;
      const activeCfg = activeIdx != null ? profile.modeConfigs[activeIdx] : null;
      if (activeCfg && COLOR.test(activeCfg.colorHex)) {
        profile.lighting.colorHex = activeCfg.colorHex;
        profile.lighting.colorEdited = true;
      }
    }

    this.hardwareSynced = true;
    this.baselineConfirmed = true;
    this.fnCtrlMigrated = true;
    try {
      localStorage.setItem(BASELINE_CONFIRMED_KEY, "1");
      localStorage.setItem(FN_CTRL_MIGRATION_KEY, "1");
    } catch {}
    this._persist();
    return true;
  }

  _confirmBaseline(showNotice = true) {
    this.baselineConfirmed = true;
    try { localStorage.setItem(BASELINE_CONFIRMED_KEY, "1"); } catch {}
    this._persist();
    void this._saveSnapshot("auto", this.getActiveProfile().name || "");
    this._drainSaves();
    if (showNotice) this.showToast(L(this.lang, "baseline_confirmed_factory"));
  }

  _openBaselineConfirmModal() {
    if (this.dialog.open) return;
    const hasLocal = Boolean(this.localFiles.get(this.activePid)?.["pro.dct"]);
    this.dialog.innerHTML = `
      <div>
        <h2 id="modal-title">${escapeHtml(L(this.lang, "baseline_modal_title"))}</h2>
        <p class="modal-desc">${escapeHtml(L(this.lang, "baseline_modal_desc"))}</p>
        <div class="baseline-modal-actions">
          ${hasLocal ? `<button type="button" class="btn btn-primary" data-baseline="local">${escapeHtml(L(this.lang, "baseline_use_local"))}</button>` : ""}
          <button type="button" class="btn ${hasLocal ? "btn-outline-accent" : "btn-primary"}" data-baseline="import">${escapeHtml(L(this.lang, "baseline_use_import"))}</button>
          <button type="button" class="btn btn-ghost" data-baseline="factory">${escapeHtml(L(this.lang, "baseline_use_factory"))}</button>
        </div>
      </div>`;
    this.dialog.querySelector('[data-baseline="factory"]').onclick = () => {
      this.dialog.close();
      this._confirmBaseline(true);
      void this._migrateFnCtrl();
    };
    this.dialog.querySelector('[data-baseline="import"]').onclick = () => {
      this.dialog.close();
      this.$("file-import-input").click();
    };
    const localBtn = this.dialog.querySelector('[data-baseline="local"]');
    if (localBtn) {
      localBtn.onclick = () => {
        this.dialog.close();
        this._importLocal();
      };
    }
    this.dialog.showModal();
  }

  async _preview() {
    if (this.connectionBusy) return;
    this.connectionBusy = true;
    this.hardwareSynced = false;
    try {
      await this.protocol.connectPreview();
      this.protocol.syncCachedLayers(this.getActiveProfile().layers, this.getActiveLayout());
      this._showWorkbench();
    } catch (error) {
      this._landingMessage(error.message);
    } finally {
      this.connectionBusy = false;
      this._renderSync();
    }
  }

  async _disconnect(removed = false) {
    if (!this.protocol.isLiveHid || (!removed && (this.connectionBusy || this.transitionBusy))) return;
    if (!removed) this.userDisconnected = true;
    this.macroPanel.stopRecordingIfActive();
    this.kbCanvas.finishPainting();
    this.connectionBusy = true;
    if (!removed) this._flushSaves();
    this._clearSaves();
    clearTimeout(this.autoRetryTimer);
    this.baselineReady = false;
    this.hardwareSynced = false;
    this._lightingPendingCommit = false;
    clearTimeout(this._lightingApplyTimer);
    this.writeConfirmation = null;
    clearTimeout(this.confirmationTimer);
    this._renderSync();
    try {
      await this.protocol.disconnectWebHid();
    } catch (error) {
      if (!removed) this.showToast(error.message, "warn");
    } finally {
      this.failedWrites.clear();
      this.failedJobs.clear();
      this.connectionBusy = false;
      this._renderSync();
    }
    this.toggleProtocolDrawer(false);
    if (removed) await this._preview();
    else {
      this.workbench.hidden = true;
      this.landing.hidden = false;
      this.$("btn-connect-hid").focus();
    }
  }

  _onNotify(event) {
    if (!this.protocol.isLiveHid) return;
    if (event.online === false) this.baselineReady = false;
    if (event.online === true && !this.baselineReady && !this.connectionBusy) void this._readOnWake();
    this._renderSync();
  }

  async _readOnWake() {
    if (this.wakeReading) return;
    this.wakeReading = true;
    this._renderSync();
    try {
      const snapshot = await this.protocol.readFromDevice({ skipPsd: true });
      if (!snapshot) return;
      this.baselineReady = Boolean(snapshot.validSignature && this.protocol.telemetry.online);
      if (this.baselineReady) {
        this._mergeSnapshot(snapshot);
        if (this.baselineConfirmed) this._persist();
        this.switchTab(this.activeTab);
        if (!this.hardwareSynced && this.getActiveDevice().fwType !== 0) {
          const hidDevice = this.protocol.hidDevice;
          const customGroup = snapshot.lighting?.customGroup ?? this.getActiveProfile().lighting.customGroup ?? 0;
          const hw = await this.protocol.readHardwareProfile({ layout: this.getActiveLayout(), customGroup }).catch(() => null);
          if (hidDevice === this.protocol.hidDevice && hw?.supported) {
            this._applyHardwareProfile(hw);
            this.switchTab(this.activeTab);
          }
        }
        if (this.baselineConfirmed && !this.hardwareSynced) await this._migrateFnCtrl();
      }
    } catch (error) {
      if (this.protocol.isLiveHid) this.showToast(error.message, "warn");
    } finally {
      this.wakeReading = false;
      if (this.baselineReady && this.failedJobs.size) this._retryFailedWrites(false);
      this._drainSaves();
      this._renderSync();
    }
  }

  _mergeSnapshot(snapshot) {
    if (!snapshot.online || this.pending.has("profile")) return;
    const profile = this.getActiveProfile();
    const modes = this.getActiveDevice().lighting?.modes ?? [];
    const pendingLighting = this.pending.get("lighting");
    const pendingIndex = modes.find((mode) => mode.id === profile.lighting.modeId)?.zeroIndex;
    if (Array.isArray(snapshot.modeConfigs)) {
      profile.modeConfigs = profile.modeConfigs.map((saved, index) => {
        if (pendingLighting && index === pendingIndex) return saved;
        const config = snapshot.modeConfigs[index];
        if (!config) return saved;
        const color = (saved?.colorSlot === config.colorSlot && saved?.colorEdited ? saved.colorHex : null) ??
          saved?.palette?.[config.colorSlot];
        return { ...saved, ...config, colorHex: COLOR.test(color) ? color : DEFAULT_MODE_PALETTE_7[config.colorSlot],
          colorEdited: COLOR.test(color) };
      });
    }
    if (snapshot.lighting && !pendingLighting) {
      const { modeId, brightness, speed, direction, rainbow, colorSlot, customGroup } = snapshot.lighting;
      const mode = modes.find((entry) => entry.id === modeId);
      const saved = profile.modeConfigs[mode?.zeroIndex];
      Object.assign(profile.lighting, {
        modeId, brightness, speed, direction, colorSlot, customGroup,
        rainbow: mode?.flags?.colorCount === 0 || rainbow,
        colorHex: saved?.colorHex ?? DEFAULT_MODE_PALETTE_7[colorSlot] ?? profile.lighting.colorHex,
        colorEdited: saved?.colorEdited ?? false,
      });
      rememberLightingMode(profile, modes);
    }
    const sleepMinutes = profile.settings.sleepMinutes;
    const { tapDelay, ...settings } = snapshot.settings ?? {};
    // Hardware reports no delay when Tap is off. Keep the one saved for re-enabling it.
    Object.assign(profile.settings, settings, settings.tapEnabled !== false && tapDelay !== undefined && { tapDelay },
      this.pending.get("settings")?.patch);
    normalizeSleepMinutes(profile.settings);
    profile.settings.osMode = profile.osLayerMode;
    if (profile.settings.sleepMinutes !== sleepMinutes) delete profile.settings.sleepIndex;
  }

  _isFnCtrlToggleEnabled() {
    const layout = this.getActiveLayout();
    const key = layout?.keys?.find((k) => k.slotIndex === 55);
    if (!key) return false;
    return isFnCtrlToggleBinding(this._getEffectiveBinding(key, 1)) ||
      isFnCtrlToggleBinding(this._getEffectiveBinding(key, 2));
  }

  _setFnCtrlToggle(enabled, toastKey = null) {
    if (this.activePid !== Catalog.PRIMARY_DEVICE_PID) return;
    if (!this._ensureBaselineBeforeKeyEdit()) return;
    this._pushUndo("undo_fnctrl", { syncKind: "fnCtrl" });
    const layout = this.getActiveLayout();
    const profile = this.getActiveProfile();
    const binding = enabled ? { ...FN_CTRL_TOGGLE } : { ...LCTRL };
    for (const layer of [1, 2]) {
      profile.winLayers[layer][55] = { ...binding };
      profile.macLayers[layer][55] = { ...binding };
    }
    this.fnCtrlMigrated = true;
    try { localStorage.setItem(FN_CTRL_MIGRATION_KEY, "1"); } catch {}
    this._persist();
    this._refreshAllKeyViews();
    this._renderSettings();
    const snapshot = structuredClone(profile.layers);
    this._queueSave("fnCtrlLayers", () => this.protocol.writeLayers(snapshot, layout, [1, 2], { force: true }));
    this.showToast(L(this.lang, toastKey || (enabled ? "fnctrl_enabled" : "fnctrl_disabled")));
  }

  async _handleFnCtrlToggle(enabled) {
    if (enabled || !this.protocol.isLiveHid || !this.baselineReady || !this.protocol.telemetry.online) {
      this._setFnCtrlToggle(enabled);
      return;
    }
    // Keep switch visually ON until we ensure the keyboard is not stuck in F-row mode.
    this._renderSettings();
    const learned = loadLearnedFRowByte();
    if (learned) {
      try {
        const cfg = await this.protocol.readConfig128Raw();
        if (cfg) {
          if (cfg[learned.index] === learned.lockedVal) {
            await this.protocol.patchConfig128Byte(learned.index, learned.unlockedVal, "K68_EXIT_FROW_LOCK");
            const verified = await this.protocol.readConfig128Raw();
            if (verified && verified[learned.index] === learned.unlockedVal) {
              this._setFnCtrlToggle(false, "fnctrl_auto_unlocked");
              return;
            }
            try { localStorage.removeItem(FROW_CFG_BYTE_KEY); } catch {}
          } else if (cfg[learned.index] === learned.unlockedVal) {
            this._setFnCtrlToggle(false);
            return;
          }
        }
      } catch (error) {
        console.debug("M HUB learned F-row check:", error);
      }
    }
    this._openFnCtrlDisableGuard({ recoverMode: false });
  }

  async _recoverFromFRowLock() {
    if (!this.protocol.isLiveHid || !this.baselineReady || !this.protocol.telemetry.online) return;
    const learned = loadLearnedFRowByte();
    if (learned) {
      try {
        const cfg = await this.protocol.readConfig128Raw();
        if (cfg && cfg[learned.index] === learned.lockedVal) {
          await this.protocol.patchConfig128Byte(learned.index, learned.unlockedVal, "K68_EXIT_FROW_LOCK");
          const verified = await this.protocol.readConfig128Raw();
          if (verified && verified[learned.index] === learned.unlockedVal) {
            this.showToast(L(this.lang, "fnctrl_auto_unlocked"));
            return;
          }
          try { localStorage.removeItem(FROW_CFG_BYTE_KEY); } catch {}
        }
      } catch (error) {
        console.debug("M HUB learned F-row recover:", error);
      }
    }
    // Temporarily write 0x07000025 to FN1/FN2 so the user can press Fn+Left Ctrl to exit F-row lock,
    // then automatically restore Left Ctrl once pressing `1` confirms number-row mode.
    const layout = this.getActiveLayout();
    const tempLayers = structuredClone(this.getActiveProfile().layers);
    tempLayers[1][55] = { ...FN_CTRL_TOGGLE };
    tempLayers[2][55] = { ...FN_CTRL_TOGGLE };
    try {
      await this.protocol.writeLayers(tempLayers, layout, [1, 2], { force: true });
    } catch (error) {
      this.showToast(`${L(this.lang, "sync_error")} · ${error.message}`, "error");
      return;
    }
    this._openFnCtrlDisableGuard({ recoverMode: true });
  }

  _tryLearnFRowByte(cfgLocked, cfgUnlocked) {
    if (!cfgLocked || !cfgUnlocked || cfgLocked.length < 128 || cfgUnlocked.length < 128) return null;
    const diffs = [];
    for (let i = 0; i < 126; i++) {
      if (isSafeLearnedFRowOffset(i) && cfgLocked[i] !== cfgUnlocked[i]) {
        diffs.push({ index: i, lockedVal: cfgLocked[i], unlockedVal: cfgUnlocked[i] });
      }
    }
    if (diffs.length === 1) {
      try { localStorage.setItem(FROW_CFG_BYTE_KEY, JSON.stringify(diffs[0])); } catch {}
      return diffs[0];
    }
    return null;
  }

  _openFnCtrlDisableGuard({ recoverMode = false } = {}) {
    let cfgLocked = null;
    let capturingLocked = false;
    let settled = false;

    const title = L(this.lang, recoverMode ? "fnctrl_recover_title" : "fnctrl_guard_title");
    const initialMsg = L(this.lang, recoverMode ? "fnctrl_recover_wait" : "fnctrl_guard_wait");

    this.dialog.innerHTML = `
      <div class="frow-guard">
        <h2 id="modal-title">${escapeHtml(title)}</h2>
        <p id="frow-guard-status" class="frow-guard-status" data-state="waiting" role="status">${escapeHtml(initialMsg)}</p>
        <div class="modal-actions">
          <button type="button" class="btn btn-ghost" data-cancel>${L(this.lang, "confirm_cancel")}</button>
          <button type="button" class="btn btn-primary" data-force-close>${L(this.lang, "fnctrl_guard_force")}</button>
        </div>
      </div>`;

    const statusEl = this.dialog.querySelector("#frow-guard-status");
    const finish = (disableNow) => {
      if (settled) return;
      settled = true;
      window.removeEventListener("keydown", onKeyDown, true);
      if (this.dialog.open) this.dialog.close();
      if (disableNow) {
        this._setFnCtrlToggle(false);
      } else if (recoverMode) {
        // Restore Left Ctrl if user canceled temporary recovery mode.
        const layout = this.getActiveLayout();
        const snapshot = structuredClone(this.getActiveProfile().layers);
        this._queueSave("fnCtrlLayers", () => this.protocol.writeLayers(snapshot, layout, [1, 2], { force: true }));
      } else {
        this._renderSettings();
      }
    };

    const onKeyDown = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        finish(false);
        return;
      }
      if (/^F([1-9]|1[0-2])$/.test(event.key) || /^F([1-9]|1[0-2])$/.test(event.code)) {
        event.preventDefault();
        event.stopPropagation();
        if (event.key === "F1" || event.code === "F1") {
          statusEl.dataset.state = "locked";
          statusEl.textContent = L(this.lang, "fnctrl_guard_locked");
          if (!cfgLocked && !capturingLocked && this.protocol.isLiveHid) {
            capturingLocked = true;
            void this.protocol.readConfig128Raw().then((cfg) => { cfgLocked = cfg; }).catch(() => {})
              .finally(() => { capturingLocked = false; });
          }
        }
        return;
      }
      if ((event.key === "1" || event.code === "Digit1") && !event.ctrlKey && !event.altKey && !event.metaKey) {
        event.preventDefault();
        event.stopPropagation();
        if (cfgLocked && this.protocol.isLiveHid) {
          void this.protocol.readConfig128Raw()
            .then((cfgUnlocked) => this._tryLearnFRowByte(cfgLocked, cfgUnlocked))
            .catch(() => {})
            .finally(() => finish(true));
        } else {
          finish(true);
        }
      }
    };

    this.dialog.querySelector("[data-cancel]").onclick = () => finish(false);
    this.dialog.querySelector("[data-force-close]").onclick = () => finish(true);
    this.dialog.oncancel = (event) => { event.preventDefault(); finish(false); };
    this.dialog.onclose = () => {
      window.removeEventListener("keydown", onKeyDown, true);
      this.dialog.oncancel = null;
      this.dialog.onclose = null;
    };
    window.addEventListener("keydown", onKeyDown, true);
    this.dialog.showModal();
  }

  async _migrateFnCtrl() {
    if (stored(FN_CTRL_MIGRATION_KEY) === "1" || this.fnCtrlMigrated || !this.baselineReady ||
        !this.protocol.isLiveHid || this.activePid !== Catalog.PRIMARY_DEVICE_PID) return;
    try { await this._repairFnCtrl(false); }
    catch (error) { this.showToast(`${L(this.lang, "sync_error")} · ${error.message}`, "error"); }
  }

  async _repairFnCtrl(restoreCtrl = true) {
    if (!this.protocol.isLiveHid || !this.baselineReady || !this.protocol.telemetry.online ||
        this.activePid !== Catalog.PRIMARY_DEVICE_PID) return;
    const hidDevice = this.protocol.hidDevice;
    const layout = this.getActiveLayout();
    for (const profile of this.getProfilesForPid(this.activePid)) {
      stripLegacyFnCtrlToggle(profile.winLayers, layout);
      stripLegacyFnCtrlToggle(profile.macLayers, layout);
    }
    const profile = this.getActiveProfile();
    if (restoreCtrl) {
      for (const layer of [1, 2]) {
        profile.winLayers[layer][55] = { ...LCTRL };
        profile.macLayers[layer][55] = { ...LCTRL };
      }
    }
    this._persist();
    this._refreshAllKeyViews();
    if (this.activeTab === "settings") this._renderSettings();
    await this.protocol.writeLayers(profile.layers, layout, [1, 2], { force: restoreCtrl });
    if (hidDevice !== this.protocol.hidDevice) return;
    this.fnCtrlMigrated = true;
    try { localStorage.setItem(FN_CTRL_MIGRATION_KEY, "1"); } catch {}
    this.showToast(L(this.lang, "fnctrl_disabled"));
  }

  _queueSave(domain, run, delay = 0, patch) {
    clearTimeout(this.pending.get(domain)?.timer);
    this.failedWrites.delete(domain);
    this.failedJobs.delete(domain);
    const job = { run, patch, ready: !delay };
    this.pending.set(domain, job);
    if (delay) job.timer = setTimeout(() => {
      job.ready = true;
      this._drainSaves();
    }, delay);
    this._drainSaves();
  }

  _isKeymapOrMacroDomain(domain) {
    return domain === "profile" || domain === "macros" || domain === "osLayers" ||
      domain === "fnCtrlLayers" || domain.startsWith("key:") || domain.startsWith("layer:");
  }

  _drainSaves() {
    if (this.tabLocked || this.wakeReading || (this.protocol.isLiveHid && (!this.protocol.telemetry.online || !this.baselineReady))) {
      this._renderSync();
      return;
    }
    for (const [domain, job] of this.pending) {
      if (!job.ready) continue;
      if (this.protocol.isLiveHid && !this.baselineConfirmed && this._isKeymapOrMacroDomain(domain)) continue;
      this.pending.delete(domain);
      const task = (async () => job.run())().then(() => {
        this.failedWrites.delete(domain);
        this.failedJobs.delete(domain);
        if (domain === "profile") {
          this.failedWrites.clear();
          this.failedJobs.clear();
        }
        if (this.failedJobs.size === 0) {
          this.autoRetryCount = 0;
          clearTimeout(this.autoRetryTimer);
        }
      }).catch((error) => {
        this.failedWrites.add(domain);
        this.failedJobs.set(domain, { run: job.run, patch: job.patch });
        this.showToast(`${L(this.lang, "sync_error")} · ${error.message}`, "error");
        this._scheduleAutoRetry();
      }).finally(() => {
        this.inFlight.delete(task);
        this._renderSync();
      });
      this.inFlight.add(task);
    }
    this._renderSync();
  }

  _scheduleAutoRetry() {
    if (!this.protocol.isLiveHid || !this.protocol.telemetry.online || this.tabLocked) return;
    if (this.autoRetryCount >= RETRY_BACKOFF_MS.length || this.failedJobs.size === 0) return;
    clearTimeout(this.autoRetryTimer);
    const waitMs = RETRY_BACKOFF_MS[this.autoRetryCount++];
    this.autoRetryTimer = setTimeout(() => {
      if (this.failedJobs.size > 0 && this.protocol.isLiveHid && this.protocol.telemetry.online && !this.tabLocked) {
        this._retryFailedWrites(false);
      }
    }, waitMs);
  }

  _retryFailedWrites(manual = false) {
    if (this.failedJobs.size === 0) return;
    clearTimeout(this.autoRetryTimer);
    if (manual) {
      this.autoRetryCount = 0;
      this.showToast(L(this.lang, "retrying_writes"));
    }
    const entries = [...this.failedJobs.entries()];
    this.failedJobs.clear();
    this.failedWrites.clear();
    for (const [domain, saved] of entries) {
      this._queueSave(domain, saved.run, 0, saved.patch);
    }
  }

  _flushSaves() {
    for (const job of this.pending.values()) {
      clearTimeout(job.timer);
      job.ready = true;
    }
    this._drainSaves();
    return Promise.all(this.inFlight);
  }

  _clearSaves() {
    for (const job of this.pending.values()) clearTimeout(job.timer);
    this.pending.clear();
  }

  _changeLighting(patch, mode, delay) {
    const profile = this.getActiveProfile();
    const device = this.getActiveDevice();
    const modes = device.lighting?.modes ?? [];
    const switching = patch.modeId !== undefined;
    const now = Date.now();
    if (switching || now - this._lastLightUndoAt > 800) {
      this._pushUndo("undo_lighting", { syncKind: "lighting" });
      this._lastLightUndoAt = now;
    }
    if (switching) {
      rememberLightingMode(profile, modes);
      const prior = this.pending.get("lighting");
      if (prior && (!this.protocol.isLiveHid || this.baselineReady)) {
        clearTimeout(prior.timer);
        prior.ready = true;
        this._drainSaves();
      }
      const saved = profile.modeConfigs[mode.zeroIndex];
      Object.assign(profile.lighting, {
        modeId: patch.modeId,
        brightness: saved?.brightness ?? device.lighting?.defBri ?? 4,
        speed: saved?.speed ?? device.lighting?.speedDefault ?? (device.fwType === 0 ? 5 : 4),
        direction: saved?.direction ?? 0,
        rainbow: mode.flags?.colorCount === 0 || saved?.rainbow !== false,
        colorSlot: saved?.colorSlot ?? 0,
        colorHex: saved?.colorHex ?? saved?.palette?.[saved?.colorSlot] ?? "#60a5fa",
        colorEdited: saved?.colorEdited ?? COLOR.test(saved?.palette?.[saved?.colorSlot]),
      });
      const { brightness, speed, direction, rainbow, colorSlot, colorHex, colorEdited } = profile.lighting;
      patch = { ...patch, brightness, speed, direction, rainbow, colorSlot,
        ...(!rainbow && colorEdited && { colorHex }) };
    } else {
      if (patch.rainbow === false) patch = { colorHex: profile.lighting.colorHex, ...patch };
      Object.assign(profile.lighting, patch);
    }
    if (patch.colorHex) Object.assign(profile.lighting, { colorEdited: true, colorSlot: 0 });
    rememberLightingMode(profile, modes);
    const liveReady = this.protocol.isLiveHid && this.protocol.telemetry.online && this.baselineReady;
    const resetPhase = switching || patch.rainbow !== undefined || patch.direction !== undefined;
    const reqId = ++this._lightingSyncSeq;
    clearTimeout(this._lightingApplyTimer);
    if (liveReady) {
      // Keep UI controls responsive immediately, but hold canvas animation switch until HID packets
      // finish ACK'ing so the webpage starts in phase with the physical keyboard lighting up!
      this._lightingPendingCommit = true;
      this._syncCanvasLighting({ panelOnly: true });
    } else {
      this._lightingPendingCommit = false;
      this._syncCanvasLighting({ resetPhase });
    }
    this._persist();
    const combined = { ...(!switching && this.pending.get("lighting")?.patch), ...patch };
    if (combined.colorHex) combined.colorSlot = 0;
    if (switching && mode.isCustom) combined.customRgb = new Map(profile.customRgb);
    this._queueSave("lighting", async () => {
      await this.protocol.writeLighting(combined, mode);
      if (this.protocol.isLiveHid && reqId === this._lightingSyncSeq) {
        const hwApplyMs = this.protocol.transportType === "usb" ? 18 : 28;
        clearTimeout(this._lightingApplyTimer);
        this._lightingApplyTimer = setTimeout(() => {
          if (reqId !== this._lightingSyncSeq) return;
          this._lightingPendingCommit = false;
          this._syncCanvasLighting({ resetPhase });
        }, hwApplyMs);
      }
    }, delay, combined);
  }

  _changeSettings(delta) {
    const profile = this.getActiveProfile();
    const { osMode, ...settings } = delta;
    const switching = (osMode === "win" || osMode === "mac") && osMode !== profile.osLayerMode;
    if (switching && !this._ensureBaselineBeforeKeyEdit()) return;
    this._pushUndo("undo_settings", { syncKind: switching ? "osLayers" : "settings" });
    Object.assign(profile.settings, settings);
    if ("sleepMinutes" in delta) delete profile.settings.sleepIndex;
    if ("gameMode" in delta) delete profile.settings.debounceIndex;
    if (switching) {
      profile.osLayerMode = profile.settings.osMode = osMode;
      profile.settings.autoOs = false;
      profile.layers = osMode === "mac" ? profile.macLayers : profile.winLayers;
    }
    this.settingsPanel.setState({ settings: profile.settings });
    this._refreshAllKeyViews();
    this._persist();
    const { fwType, layers, features } = this.getActiveDevice();
    const layout = this.getActiveLayout();
    if (switching) {
      const indices = fwType === 0 ? [0, 1] : [0, 1, 2];
      if (fwType !== 0 && layers?.supportsTap && profile.settings.tapEnabled) indices.push(3);
      for (const domain of this.pending.keys()) {
        if (domain.startsWith("key:") || domain.startsWith("layer:")) this.pending.delete(domain);
      }
      const snapshot = structuredClone(profile.layers);
      this._queueSave("osLayers", () => this.protocol.writeLayers(snapshot, layout, indices));
    } else if (delta.tapEnabled === true && layers?.supportsTap) {
      this._queueSave("layer:3", () => this.protocol.writeFullLayer(3, profile.layers[3], layout, profile.layers[0]));
    }
    const hardwareKeys = ["sleepMinutes", "tapEnabled", "tapDelay"];
    if (features?.debounceHW?.length) hardwareKeys.push("debounceIndex", "debounceLevel", "gameMode");
    const hardware = Object.fromEntries(hardwareKeys.filter((key) => settings[key] !== undefined)
      .map((key) => [key, settings[key]]));
    if (delta.tapEnabled === true) hardware.tapDelay = profile.settings.tapDelay;
    if (Object.keys(hardware).length) {
      const patch = { ...this.pending.get("settings")?.patch, ...hardware };
      this._queueSave("settings", () => this.protocol.writeSettings(patch), 0, patch);
    }
  }

  _getFactoryDefaultBinding(keyDef, layerIdx) {
    if (layerIdx === 0) {
      return keyDef.defaultAction || { type: 0x02, code1: keyDef.vkCode || 0, code2: 0 };
    }
    // Fn1 (0xFA) & Fn2 (0xFB) mirror across upper layers (FnNotToSet)
    const defCode1 = keyDef.defaultAction?.code1 ?? keyDef.vkCode ?? 0;
    const isFnKey =
      keyDef.vkCode === 0xfa ||
      keyDef.vkCode === 0xfb ||
      ((keyDef.defaultAction?.type ?? 0x02) === 0x02 && (defCode1 === 0xfa || defCode1 === 0xfb));
    if (isFnKey) {
      return keyDef.defaultAction || { type: 0x02, code1: defCode1, code2: 0 };
    }
    if (layerIdx === 1) {
      return keyDef.fn1Action || { type: 0x00, code1: 0x00, code2: 0x00 };
    }
    if (layerIdx === 2) {
      return keyDef.fn2Action || { type: 0x00, code1: 0x00, code2: 0x00 };
    }
    // Tap layer (layerIdx === 3) defaults to unassigned (0x00000000)
    return { type: 0x00, code1: 0x00, code2: 0x00 };
  }

  _getEffectiveBinding(keyDef, layerIdx) {
    const prof = this.getActiveProfile();
    const custom = prof.layers[layerIdx]?.[keyDef.slotIndex];
    if (custom) return { ...custom, isCustom: true };
    return { ...this._getFactoryDefaultBinding(keyDef, layerIdx), isCustom: false };
  }

  _formatBindingDisplay(binding, short = false) {
    if (!binding) return "";
    if (binding.customLabel) return binding.customLabel;
    const osMode = this.getActiveProfile().osLayerMode;
    if (binding.type === 0x00) {
      if (!binding.isCustom && this.activeLayer > 0) {
        return short ? "" : this.lang === "en" ? "Unassigned" : "未设置 (空)";
      }
      return short ? (this.lang === "en" ? "OFF" : "禁用") : this.lang === "en" ? "Disabled" : "禁用按键";
    }
    if (binding.type === 0x0a) {
      const mIdx = ((binding.code2 ?? 0) & 0xff) || binding.code1 || 1;
      const m = this.macros[mIdx - 1];
      return short ? `M#${mIdx}` : m ? m.name : `Macro #${mIdx}`;
    }
    if (osMode === "mac" && binding.type === 0x02) {
      const legend = macKeyLegend(binding.code1);
      if (legend) return legend;
    }
    const osAct = findOsActionByTuple(binding.type, binding.code1, binding.code2, osMode);
    const act = osAct || Catalog.getActionByTuple(binding.type, binding.code1, binding.code2);
    if (act) {
      if (short) {
        const s = act.shortLabel || (this.lang === "en" ? act.labelEn : act.labelSc);
        return localizeShortLegend(s === "`" ? "` ~" : s, this.lang);
      }
      const full = this.lang === "en" ? act.labelEn : act.labelSc;
      return full === "`" ? "` ~ (波浪号)" : full;
    }
    const combo = formatOsComboLabel(binding, Catalog, osMode, short);
    if (combo) return combo;
    return Catalog.formatActionLabel(binding, this.lang);
  }

  _refreshAllKeyViews() {
    const layout = this.getActiveLayout();
    if (!layout) return;
    const mac = this.getActiveProfile().osLayerMode === "mac";

    this.kbCanvas.updateKeyBindingsView((keyDef) => {
      const eff = this._getEffectiveBinding(keyDef, this.activeLayer);
      const factory = this._getFactoryDefaultBinding(keyDef, this.activeLayer);
      const isRemapped =
        eff.isCustom &&
        (eff.type !== factory.type ||
          eff.code1 !== factory.code1 ||
          (eff.code2 >>> 0) !== (factory.code2 >>> 0));
      const isDisabled = eff.type === 0x00 && (this.activeLayer === 0 || eff.isCustom);
      const isUnassigned = this.activeLayer > 0 && eff.type === 0x00 && !isDisabled;

      const base = mac ? this._getEffectiveBinding(keyDef, 0) : null;
      const baseLabel = (base?.type === 0x02 && macKeyLegend(base.code1)) ||
        keyDef.shortLabel || keyDef.label || keyDef.id;

      let primaryLabel = baseLabel;
      let subLabel = "";

      if (isUnassigned) {
        primaryLabel = baseLabel;
      } else if (isDisabled) {
        primaryLabel = this.lang === "en" ? "OFF" : "禁用";
      } else if (this.activeLayer === 0 && !isRemapped) {
        primaryLabel = baseLabel;
        subLabel = (mac && base?.type === 0x02 && macKeyLegend(base.code1)) ? "" : (keyDef.subLabel || "");
      } else if (!isRemapped && this.activeLayer === 1 && keyDef.fn1Label) {
        primaryLabel = (mac && eff.type === 0x02 && macKeyLegend(eff.code1)) ||
          localizeShortLegend(keyDef.fn1Label, this.lang);
      } else if (!isRemapped && this.activeLayer === 2 && keyDef.fn2Label) {
        primaryLabel = (mac && eff.type === 0x02 && macKeyLegend(eff.code1)) ||
          localizeShortLegend(keyDef.fn2Label, this.lang);
      } else {
        primaryLabel = this._formatBindingDisplay(eff, true) || baseLabel;
      }

      return {
        primaryLabel,
        subLabel: subLabel === primaryLabel ? "" : subLabel,
        isRemapped,
        isDisabled,
        isUnassigned,
        tooltipBinding: this._formatBindingDisplay(eff, false),
      };
    });

    this._refreshKeymapToolbar();
  }

  _refreshKeymapToolbar() {
    const layout = this.getActiveLayout();
    const selectedKey =
      layout?.keys?.find((k) => k.slotIndex === this.selectedSlotIndex) ||
      layout?.virtualControls?.find((k) => k.slotIndex === this.selectedSlotIndex) ||
      layout?.keys?.[0] ||
      null;

    const eff = selectedKey ? this._getEffectiveBinding(selectedKey, this.activeLayer) : null;
    const bindingLabel = eff ? this._formatBindingDisplay(eff, false) : "";
    const prof = this.getActiveProfile();

    this.keymapPanel.setState({
      lang: this.lang,
      device: this.getActiveDevice(),
      activeLayer: this.activeLayer,
      osLayerMode: prof.osLayerMode,
      tapEnabled: prof.settings.tapEnabled,
      selectedKey,
      currentBindingLabel: bindingLabel,
      currentBinding: eff,
      macros: this.macros,
      hardwareSynced: this.protocol.isLiveHid && this.hardwareSynced,
    });

    if (this.activeTab === "keymap") {
      this.keymapPanel.renderToolbar();
    }
  }

  _syncCanvasLighting({ resetPhase = false, panelOnly = false } = {}) {
    const prof = this.getActiveProfile();
    this.lightingPanel.setState({ device: this.getActiveDevice(), lighting: prof.lighting });
    this.kbCanvas.setPainterTool(this.lightingPanel.painterTool, this.lightingPanel.paintColorHex);
    const modeDef = this.lightingPanel.getActiveModeDef();
    if (panelOnly) {
      this.kbCanvas.setMode(
        this.activeTab === "lighting" ? "lighting" : "keymap",
        this.activeTab === "lighting" && Boolean(modeDef.isCustom)
      );
      return;
    }
    const vis = inferModeVisualMeta(modeDef);

    this.kbCanvas.setCustomRgbMap(prof.customRgb);
    this.kbCanvas.setLightingState({
      modeId: modeDef.id,
      effectKind: vis.kind,
      brightness: prof.lighting.brightness,
      speed: prof.lighting.speed,
      direction: prof.lighting.direction,
      rainbow: modeDef.flags?.colorCount === 0 || prof.lighting.rainbow,
      colorHex: prof.lighting.colorHex,
      isCustom: Boolean(modeDef.isCustom),
      isOff: Boolean(modeDef.isOff) || prof.lighting.brightness <= 0,
    }, { resetPhase });
    this.kbCanvas.setMode(
      this.activeTab === "lighting" ? "lighting" : "keymap",
      this.activeTab === "lighting" && Boolean(modeDef.isCustom)
    );
  }

  _selectedKey() {
    const layout = this.getActiveLayout();
    return [...layout.keys, ...(layout.virtualControls ?? [])].find((key) => key.slotIndex === this.selectedSlotIndex);
  }

  _assignAction(action) {
    const [type, code1, code2] = action.kzziTuple ?? [0x02, action.vkCode || 0, 0];
    const binding = { type, code1, code2: code2 >>> 0 };
    if (type === 0x0b) {
      this._prompt(L(this.lang, "url_title"), "", "url", (url) => {
        if (!/^https?:\/\//i.test(url)) {
          this.showToast(L(this.lang, "url_invalid"), "warn");
          return;
        }
        this._commitKeyBinding({ ...binding, url, customLabel: url.replace(/^https?:\/\//i, "").slice(0, 18) });
      });
    } else {
      this._commitKeyBinding(binding);
    }
  }

  _queueKey(layer, key, binding) {
    this._queueSave(`key:${layer}:${key.slotIndex}`, () => this.protocol.writeSingleKey(layer, key, binding));
  }

  _ensureBaselineBeforeKeyEdit() {
    if (!this.protocol.isLiveHid || this.baselineConfirmed) return true;
    this._openBaselineConfirmModal();
    return false;
  }

  _commitKeyBinding(binding) {
    const key = this._selectedKey();
    if (!key) return;
    if (!this._ensureBaselineBeforeKeyEdit()) return;
    const layer = this.activeLayer;
    this._pushUndo("undo_key", { syncKind: "layer", layer });
    const profile = this.getActiveProfile();
    profile.layers[layer][key.slotIndex] = binding;
    if (binding.url) profile.openUrl = binding.url;
    this._persist();
    this._scheduleAutoSnapshot(key.shortLabel || key.id);
    this._maybeNudgeBackup();
    this._refreshAllKeyViews();
    this._queueKey(layer, key, binding);
  }

  _resetSelectedKey() {
    const key = this._selectedKey();
    if (!key) return;
    if (!this._ensureBaselineBeforeKeyEdit()) return;
    const layer = this.activeLayer;
    this._pushUndo("undo_reset_key", { syncKind: "layer", layer });
    const profile = this.getActiveProfile();
    const macDefault = profile.osLayerMode === "mac" ? defaultMacLayers(this.getActiveDevice())[layer][key.slotIndex] : null;
    if (macDefault) profile.layers[layer][key.slotIndex] = macDefault;
    else delete profile.layers[layer][key.slotIndex];
    this._persist();
    this._scheduleAutoSnapshot(key.shortLabel || key.id);
    this._refreshAllKeyViews();
    this._queueKey(layer, key, macDefault ?? this._getFactoryDefaultBinding(key, layer));
  }

  _resetLayer(layer) {
    if (!this._ensureBaselineBeforeKeyEdit()) return;
    void this._saveSnapshot("layer", L(this.lang, `layer_${this.getActiveProfile().osLayerMode}_${layer}`, `L${layer}`));
    this._pushUndo("undo_reset_layer", { syncKind: "layer", layer });
    const profile = this.getActiveProfile();
    const layout = this.getActiveLayout();
    profile.layers[layer] = profile.osLayerMode === "mac" ? defaultMacLayers(this.getActiveDevice())[layer] : {};
    const bindings = { ...profile.layers[layer] };
    const defaults = { ...profile.layers[0] };
    for (const domain of this.pending.keys()) {
      if (domain.startsWith(`key:${layer}:`)) this.pending.delete(domain);
    }
    this._persist();
    this._refreshAllKeyViews();
    this._queueSave(`layer:${layer}`, () => this.protocol.writeFullLayer(layer, bindings, layout, defaults));
    this.showToast(L(this.lang, "toast_layer_reset"), "info", {
      actionLabel: L(this.lang, "undo_btn"),
      onAction: () => this._undo(),
      duration: 5500,
    });
  }

  _macroBinding(macro, index, loopMode, cycles) {
    const slot = index + 1;
    return {
      type: 0x0a, code1: slot, macroId: macro.id, loopMode, cycles,
      code2: ((cycles & 0xff) << 16) | ((loopMode & 0xff) << 8) | slot,
    };
  }

  _queueMacroTable(immediate = false) {
    const snapshot = structuredClone(this.macros);
    this._queueSave("macros", () => this.protocol.writeMacro(snapshot), immediate ? 0 : 700);
  }

  _changeMacros(macros, { loopId } = {}) {
    if (!this._ensureBaselineBeforeKeyEdit()) return;
    this._pushUndo("undo_macro", { syncKind: "macros" });
    const previous = this.macros;
    this.macros = normalizeMacros(macros);
    this.macroPanel.setState({ macros: this.macros, fwType: this.getActiveDevice().fwType });
    const keys = new Map(this.getActiveLayout().keys.map((key) => [String(key.slotIndex), key]));
    const changes = [];
    for (const profiles of this.profilesByPid.values()) {
      for (const profile of profiles) {
        for (const layers of [profile.winLayers, profile.macLayers]) layers.forEach((bindings, layer) => {
          for (const [slot, binding] of Object.entries(bindings)) {
            if (binding.type !== 0x0a) continue;
            const oldIndex = ((binding.code2 & 0xff) || binding.code1) - 1;
            const id = binding.macroId ?? previous[oldIndex]?.id;
            if (!id) continue;
            const index = this.macros.findIndex((macro) => macro.id === id);
            const macro = this.macros[index];
            if (index === oldIndex && id !== loopId) continue;
            if (macro) {
              bindings[slot] = this._macroBinding(macro, index,
                id === loopId ? macro.loopMode : binding.loopMode ?? ((binding.code2 >> 8) & 0xff),
                id === loopId ? macro.cycles : binding.cycles ?? ((binding.code2 >> 16) & 0xff));
            } else {
              delete bindings[slot];
            }
            const key = keys.get(slot);
            if (key && profile === this.getActiveProfile() && layers === profile.layers) {
              changes.push([layer, key, bindings[slot] ?? this._getFactoryDefaultBinding(key, layer)]);
            }
          }
        });
      }
    }
    this._persist();
    this._scheduleAutoSnapshot(`${this.macros.length} macros`);
    this._maybeNudgeBackup();
    this._queueMacroTable(false);
    for (const change of changes) this._queueKey(...change);
    this._refreshAllKeyViews();
  }

  _showWorkbench() {
    this.landing.hidden = true;
    this.workbench.hidden = false;
    const device = this.getActiveDevice();
    this.$("sidebar-model").textContent = device.isPrimaryUserDevice ? "KZZI K68" : device.name;
    this.kbCanvas.setLayout(device, this.getActiveLayout());
    this.kbCanvas.setSelectedSlot(this.selectedSlotIndex);
    this.switchTab(this.activeTab);
  }

  switchTab(tab) {
    if (!TABS.includes(tab)) return;
    const changed = this.activeTab !== tab;
    if (changed) {
      this.macroPanel.stopRecordingIfActive();
      this.kbCanvas.finishPainting();
      this.kbCanvas.clearPressedKeys();
    }
    if (tab !== "keymap") this.keymapPanel.cancelCapture();
    this.activeTab = tab;
    this.$("module-title").textContent = L(this.lang, `nav_${tab}`);
    this.stage.hidden = tab !== "keymap" && tab !== "lighting";
    this.stageRail.hidden = tab !== "keymap";
    this.kbCanvas.hideTooltip();
    for (const button of this.$("sidebar-nav").querySelectorAll("[data-tab]")) {
      const active = button.dataset.tab === tab;
      button.classList.toggle("active", active);
      if (active) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    }
    for (const panel of TABS) this.$(`panel-${panel}`).hidden = panel !== tab;
    for (const button of this.$("profile-pills").querySelectorAll("[data-profile]")) {
      const index = Number(button.dataset.profile);
      button.textContent = `${L(this.lang, "profile_label")} ${index + 1}`;
      const active = index === this.activeProfileIdx;
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", String(active));
    }
    this._syncCanvasLighting({ panelOnly: this._lightingPendingCommit });
    this._refreshAllKeyViews();
    if (tab === "keymap") this.keymapPanel.renderPanel();
    if (tab === "lighting") {
      this.lightingPanel.renderToolbar();
      this.lightingPanel.renderPanel();
    }
    if (tab === "macro") {
      this.macroPanel.setState({ macros: structuredClone(this.macros), fwType: this.getActiveDevice().fwType });
      this.macroPanel.render();
    }
    if (tab === "settings") {
      this._renderSettings();
      if (changed) {
        void this._discoverLocal().then(() => {
          if (this.activeTab === "settings") this._renderSettings();
        });
        void this._refreshSnapshots();
      }
    }
    if (changed) this.$("workbench-section").scrollTop = 0;
    this._renderSync();
  }

  _renderSettings() {
    this.settingsPanel.setState({
      device: this.getActiveDevice(), settings: this.getActiveProfile().settings,
      telemetry: this.protocol.telemetry, transport: this.protocol.transportType, hidDevice: this.protocol.hidDevice,
      localAvailable: Boolean(this.localFiles.get(this.activePid)?.["pro.dct"]),
      fnCtrlToggleEnabled: this._isFnCtrlToggleEnabled(),
      isLiveHid: this.protocol.isLiveHid,
      snapshots: this.snapshotList,
    });
    this.settingsPanel.render();
  }

  _onSyncState(state) {
    if (this.protocol.isLiveHid && state.lastCompletedAt != null &&
        state.lastCompletedAt !== this.syncState.lastCompletedAt) {
      this.writeConfirmation = state;
      clearTimeout(this.confirmationTimer);
      this.confirmationTimer = setTimeout(() => {
        this.writeConfirmation = null;
        this._renderSync();
      }, Math.max(0, 1500 - (Date.now() - state.lastCompletedAt)));
    }
    this.syncState = state;
    this._renderSync();
  }

  _renderUploadProgress(state, pct) {
    const bar = this.$("upload-progress-bar");
    const sync = this.syncState;
    const confirmation = state === "synced" ? this.writeConfirmation : null;
    const phase = confirmation ? "complete" : state === "reading" || state === "writing" ? state : "idle";
    bar.dataset.phase = phase;
    bar.setAttribute("aria-hidden", String(phase === "idle"));
    if (phase === "idle") return;

    let label;
    if (confirmation) {
      label = `✓ ${L(this.lang, "upload_done")} (${confirmation.lastDurationMs} ms)`;
    } else if (phase === "reading") {
      if (sync.op === "profile_read" && pct !== null) {
        label = `${L(this.lang, "sync_reading_hw")} · ${sync.sent} / ${sync.total} (${pct}%)`;
      } else {
        label = L(this.lang, "sync_reading");
      }
    } else {
      const operation = WRITE_LABELS[sync.label] ?? WRITE_LABELS[sync.op] ?? "general";
      label = L(this.lang, `upload_${operation}`);
      if (pct !== null) label += ` · ${sync.sent} / ${sync.total} (${pct}%)`;
      const queued = this.pending.size + Math.max(0, this.inFlight.size - Number(sync.phase === "writing"));
      if (queued) label += ` · ${L(this.lang, "upload_queued").replace("{count}", queued)}`;
    }
    const text = this.$("upload-progress-label");
    if (text.textContent !== label) text.textContent = label;
    const track = this.$("upload-progress-track");
    track.hidden = Boolean(confirmation);
    bar.dataset.indeterminate = String(!confirmation && pct === null);
    track.setAttribute("aria-label", label);
    if (pct === null) track.removeAttribute("aria-valuenow");
    else track.setAttribute("aria-valuenow", pct);
    bar.style.setProperty("--upload-progress", `${pct ?? 0}%`);
  }

  _renderSync() {
    const live = this.protocol.isLiveHid;
    const telemetry = this.protocol.telemetry;
    const sleeping = live && !telemetry.online;
    const sync = this.syncState;
    const liveWrite = live && sync.busy && sync.phase === "writing";
    const reading = this.connectionBusy || this.wakeReading || (sync.busy && sync.phase !== "writing");
    let state = "synced";
    if (liveWrite) state = "writing";
    else if (reading) state = "reading";
    else if (!live) state = "preview";
    else if (sleeping) state = "sleeping";
    else if (!this.baselineReady) state = "read_error";
    else if (this.inFlight.size || this.pending.size) state = "writing";
    else if (this.failedWrites.size || sync.phase === "error") state = "error";
    const pct = sync.total > 0 && Number.isFinite(sync.progress) && sync.phase === state
      ? Math.round(Math.min(1, Math.max(0, sync.progress)) * 100) : null;
    const text = state === "writing" && pct !== null
      ? L(this.lang, "sync_percent").replace("{percent}", pct)
      : state === "reading" && sync.op === "profile_read" && pct !== null
        ? L(this.lang, "sync_reading_percent").replace("{percent}", pct)
        : L(this.lang, state === "reading" ? "sync_reading_short" : `sync_${state}`);
    const syncPill = this.$("sync-status");
    syncPill.dataset.state = state;
    if (state === "error" && this.failedJobs.size) {
      syncPill.title = L(this.lang, "retry_click_hint");
      syncPill.setAttribute("aria-label", `${text} · ${L(this.lang, "retry_click_hint")}`);
    } else {
      syncPill.removeAttribute("title");
      syncPill.removeAttribute("aria-label");
    }
    if (this.$("sync-label").textContent !== text) this.$("sync-label").textContent = text;
    this._renderUploadProgress(state, pct);
    const fnCtrlSwitch = this.$("panel-settings").querySelector("#chk-fnctrl-toggle");
    if (fnCtrlSwitch) fnCtrlSwitch.disabled = live && (!this.baselineReady || sleeping);
    const recoverBtn = this.$("panel-settings").querySelector('[data-action="recover-frow"]');
    if (recoverBtn) recoverBtn.disabled = !live || !this.baselineReady || sleeping;
    this.$("sleep-banner").hidden = !sleeping;
    this.$("btn-connect-preview").hidden = live;
    this.$("btn-connect-preview").disabled = this.connectionBusy;
    this.$("btn-connect-hid").disabled = this.connectionBusy;
    this.$("btn-preview").disabled = this.connectionBusy;
    this.$("device-transport").textContent = L(this.lang, `transport_${this.protocol.transportType}`);
    const battery = live ? telemetry.battery : null;
    const batteryRow = this.$("device-battery-row");
    const batteryMeter = this.$("device-battery");
    const batteryValue = this.$("device-battery-value");
    batteryRow.hidden = !live;
    batteryMeter.hidden = !battery;
    batteryMeter.value = battery?.level ?? 0;
    batteryValue.textContent = battery
      ? `${battery.level}%${battery.charging ? " ↗" : ""}`
      : L(this.lang, "battery_unsupported");
    if (live && !battery) batteryRow.title = L(this.lang, "battery_unsupported_tip");
    else batteryRow.removeAttribute("title");
    const connectionTool = this.$("btn-connection-tool");
    connectionTool.title = L(this.lang, live ? "disconnect" : "connect_short");
    connectionTool.setAttribute("aria-label", connectionTool.title);
    this.workbench.inert = Boolean(this.connectionBusy || this.transitionBusy);
    if (this.connectionBusy && !this.landing.hidden) this._landingMessage(L(this.lang, "sync_reading"));
    else if (this.$("landing-status").textContent === L(this.lang, "sync_reading")) this._landingMessage("");
  }

  _landingMessage(message) {
    this.$("landing-status").textContent = message;
    this.$("landing-status").hidden = !message;
  }

  _queueProfile() {
    this._clearSaves();
    const device = this.getActiveDevice();
    const layout = this.getActiveLayout();
    const mode = this.lightingPanel.getActiveModeDef();
    const profile = structuredClone(this.getActiveProfile());
    const macros = structuredClone(this.macros);
    this._queueSave("profile", () => this.protocol.applyFullProfile(profile, device, layout, mode, macros));
  }

  _switchProfile(index) {
    if (index === this.activeProfileIdx) return;
    void this._transition(() => {
      this.activeProfileIdx = index;
      this.kbCanvas.clearPaintSelection();
      this._persist();
      this.switchTab(this.activeTab);
      this._queueProfile();
      this.showToast(`${L(this.lang, "profile_loaded")} ${index + 1}`);
    });
  }

  async _transition(task) {
    if (this.transitionBusy || this.connectionBusy) return;
    this.macroPanel.stopRecordingIfActive();
    this.kbCanvas.finishPainting();
    this.transitionBusy = true;
    this._renderSync();
    try {
      await this._flushSaves();
      await task();
    } catch (error) {
      this.showToast(error.message, "error");
    } finally {
      this.transitionBusy = false;
      this._renderSync();
    }
  }

  async _discoverLocal() {
    if (location.hostname !== "localhost" && location.hostname !== "127.0.0.1") return;
    try {
      const response = await fetch("/api/local-profiles", { signal: AbortSignal.timeout(2400) });
      if (!response.ok) return;
      const data = await response.json();
      this.localFiles = new Map((data.profiles ?? []).map((entry) => [entry.pid, entry.files]));
    } catch {
      // Static hosting has no local-client endpoint.
    }
  }

  async _loadLocalBaseline() {
    await this._discoverLocal();
    const pid = this.activePid;
    const files = this.localFiles.get(pid);
    if (!files?.["pro.dct"]) return false;
    const read = async (name) => {
      const response = await fetch(`/api/local-profile/${pid}/${name}`, { signal: AbortSignal.timeout(2400) });
      if (!response.ok) throw new Error(`HTTP ${response.status} · ${name}`);
      return response.arrayBuffer();
    };
    const [dct, curId, effect] = await Promise.all([
      read("pro.dct"),
      files["curid.dct"] ? read("curid.dct").then((bytes) => this.protocol.parseCurId(bytes)).catch(() => null) : null,
      files["effect.dse"] ? read("effect.dse").catch(() => null) : null,
    ]);
    this._useProfiles(this.protocol.parseDctBuffer(dct, this.getActiveLayout(), {
      curId,
      stripLegacyFnCtrl: stored(FN_CTRL_MIGRATION_KEY) !== "1",
    }));
    if (effect && !this.getActiveProfile().customRgb.size) {
      try {
        const imported = this.protocol.parseEffectDseBuffer(effect, this.getActiveLayout());
        if (imported.customRgb?.size) this.getActiveProfile().customRgb = new Map(imported.customRgb);
      } catch (error) { console.debug("M HUB effect.dse:", error); }
    }
    return true;
  }

  _useProfiles(data) {
    const device = this.getActiveDevice();
    if (Array.isArray(data.profiles) && data.profiles.length) {
      this.profilesByPid.set(this.activePid, Array.from({ length: 4 }, (_, index) =>
        createProfile(device, data.profiles[index])));
      this.activeProfileIdx = profileIndex(data.activeProfileIndex, this.activeProfileIdx);
    } else if ([data.layers, data.winLayers, data.macLayers].some(Array.isArray)) {
      const base = serializeProfile(this.getActiveProfile());
      if (Array.isArray(data.layers) && !data.winLayers) base.winLayers = data.layers;
      this.getProfilesForPid(this.activePid)[this.activeProfileIdx] = createProfile(device, {
        ...base, ...data,
      });
    } else {
      throw new Error(L(this.lang, "invalid_profile"));
    }
    if (Array.isArray(data.macros)) this.macros = normalizeMacros(data.macros);
  }

  _importLocal() {
    void this._transition(async () => {
      if (!await this._loadLocalBaseline()) throw new Error(L(this.lang, "local_missing"));
      this._finishImport("pro.dct");
    });
  }

  _importFile(file) {
    void this._transition(async () => {
      await this._saveSnapshot("import", file.name);
      const name = file.name.toLowerCase();
      if (name.endsWith(".dct")) {
        this._useProfiles(this.protocol.parseDctBuffer(await file.arrayBuffer(), this.getActiveLayout()));
      } else if (name.endsWith(".dse")) {
        const effect = this.protocol.parseEffectDseBuffer(await file.arrayBuffer(), this.getActiveLayout());
        const profile = this.getActiveProfile();
        if (effect.lighting) Object.assign(profile.lighting, effect.lighting);
        rememberLightingMode(profile, this.getActiveDevice().lighting?.modes ?? []);
        profile.customRgb = new Map(effect.customRgb);
      } else {
        const data = JSON.parse(await file.text());
        if (data?.pid && Catalog.normalizePid(data.pid) !== this.activePid) throw new Error(L(this.lang, "invalid_profile"));
        this._useProfiles(data ?? {});
      }
      this._finishImport(file.name);
    });
  }

  _finishImport(name) {
    this.baselineConfirmed = true;
    try { localStorage.setItem(BASELINE_CONFIRMED_KEY, "1"); } catch {}
    this.kbCanvas.clearPaintSelection();
    this._persist();
    this.switchTab(this.activeTab);
    this._queueProfile();
    this.showToast(`${L(this.lang, "toast_imported")}${name}`);
  }

  _export(format) {
    const profiles = this.getProfilesForPid(this.activePid);
    const payload = format === "dct" ? this.protocol.exportDctBuffer(profiles, this.getActiveLayout()) :
      JSON.stringify({
        app: "KzziHub", version: 2, pid: this.activePid,
        activeProfileIndex: this.activeProfileIdx, profiles: profiles.map(serializeProfile), macros: this.macros,
      }, null, 2);
    const url = URL.createObjectURL(new Blob([payload], { type: format === "dct" ? "application/octet-stream" : "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = format === "dct" ? "pro.dct" : `KzziHub-${this.activePid}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  _bindEvents() {
    this.$("btn-connect-hid").onclick = () => this._connect();
    this.$("btn-connect-preview").onclick = () => this._connect();
    this.$("btn-preview").onclick = () => this._preview();
    this.$("btn-connection-tool").onclick = () => this.protocol.isLiveHid ? this._disconnect() : this._connect();
    this.$("btn-toggle-drawer").onclick = () => this.toggleProtocolDrawer();
    this.$("btn-theme-toggle").onclick = () => this._applyTheme(this.theme === "light" ? "dark" : "light");
    this.$("btn-lang-toggle").onclick = () => this._applyLanguage(this.lang === "en" ? "sc" : "en");
    this.$("sync-status").onclick = () => {
      if (this.failedJobs.size) this._retryFailedWrites(true);
    };
    this.$("btn-singleton-takeover").onclick = () => void this._takeoverTab();
    this.$("sidebar-nav").onclick = (event) => {
      const button = event.target.closest("[data-tab]");
      if (button) this.switchTab(button.dataset.tab);
    };
    this.$("profile-pills").onclick = (event) => {
      const button = event.target.closest("[data-profile]");
      if (button) this._switchProfile(Number(button.dataset.profile));
    };
    this.$("file-import-input").onchange = (event) => {
      const file = event.target.files[0];
      event.target.value = "";
      if (file) this._importFile(file);
    };
    navigator.hid?.addEventListener("disconnect", (event) => {
      if (event.device === this.protocol.hidDevice) void this._disconnect(true);
    });
    navigator.hid?.addEventListener("connect", () => {
      void this._autoReconnectOnPlug();
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && this.drawerOpen && !this.dialog.open && !this.macroPanel.isRecording) {
        this.toggleProtocolDrawer(false, true);
        return;
      }
      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey &&
          event.key.toLowerCase() === "z" && !this.workbench.hidden &&
          !this.dialog.open && !this.macroPanel.isRecording && !this.keymapPanel.isCapturingKey &&
          !event.target?.closest?.("input, textarea, select, [contenteditable]")) {
        event.preventDefault();
        this._undo();
      }
    });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden && !this.workbench.hidden) this._flushSaves();
    });
    window.addEventListener("beforeunload", (event) => {
      if (this.pending.size || this.inFlight.size || (this.protocol.isLiveHid && this.syncState.busy)) {
        this._flushSaves();
        event.preventDefault();
        event.returnValue = "";
      }
    });
  }

  toggleProtocolDrawer(open = !this.drawerOpen, restoreFocus = false) {
    this.drawerOpen = open;
    this.$("btn-toggle-drawer").setAttribute("aria-expanded", String(open));
    this.kbCanvas.setDevMode(open);
    this.inspector.setOpen(open);
    if (restoreFocus) this.$("btn-toggle-drawer").focus();
  }

  _applyTheme(theme) {
    this.theme = theme;
    document.documentElement.dataset.theme = theme;
    const button = this.$("btn-theme-toggle");
    button.title = L(this.lang, theme === "light" ? "theme_dark" : "theme_light");
    button.setAttribute("aria-label", button.title);
    const icon = button.querySelector("img");
    if (icon) icon.src = theme === "light" ? "./assets/icons/set-sleep.png" : "./assets/icons/nav-lighting.png";
    try { localStorage.setItem(THEME_KEY, theme); } catch {}
  }

  _applyLanguage(lang) {
    this.lang = lang;
    document.documentElement.lang = lang === "en" ? "en" : "zh-CN";
    for (const element of document.querySelectorAll("[data-i18n]")) element.textContent = L(lang, element.dataset.i18n);
    for (const element of document.querySelectorAll("[data-i18n-label]")) {
      const label = L(lang, element.dataset.i18nLabel);
      element.setAttribute("aria-label", label);
      if (element.tagName === "BUTTON") element.title = label;
    }
    const button = this.$("btn-lang-toggle");
    button.textContent = lang === "en" ? "中" : "EN";
    button.title = lang === "en" ? "切换为中文" : "Switch to English";
    button.setAttribute("aria-label", button.title);
    this.$("profile-pills").title = L(lang, "profile_web_tip");
    this.keymapPanel.setState({ lang });
    this.lightingPanel.setState({ lang });
    this.macroPanel.setState({ lang });
    this.settingsPanel.setState({ lang });
    this.inspector.setLang(lang);
    this._applyTheme(this.theme);
    if (!this.workbench.hidden) this.switchTab(this.activeTab);
    try { localStorage.setItem(LANG_KEY, lang); } catch {}
  }

  _factoryReset() {
    this._prompt(L(this.lang, "factory_reset_title"), "", null, () => {
      void this._transition(async () => {
        if (this.protocol.isLiveHid && !this.protocol.telemetry.online) throw new Error(L(this.lang, "sleep_banner"));
        await this._saveSnapshot("factory", "K68");
        this._clearSaves();
        await this.protocol.factoryReset();
        this.macros = [];
        this.profilesByPid.delete(this.activePid);
        this.activeProfileIdx = this.activeLayer = 0;
        this.kbCanvas.clearPaintSelection();
        const snapshot = await this.protocol.readFromDevice().catch(() => null);
        if (snapshot) {
          this._mergeSnapshot(snapshot);
          this.baselineReady = snapshot.validSignature;
        } else if (this.protocol.isLiveHid) this.baselineReady = false;
        this.protocol.syncCachedLayers(this.getActiveProfile().layers, this.getActiveLayout());
        this.failedWrites.clear();
        this._persist();
        this.switchTab(this.activeTab);
        this.showToast(L(this.lang, "toast_factory_reset"));
      });
    }, L(this.lang, "factory_reset_confirm_msg"));
  }

  _prompt(title, value, type, done, description = "") {
    this.dialog.innerHTML = `
      <form>
        <h2 id="modal-title">${escapeHtml(title)}</h2>
        ${type ? `<input class="mhub-input" type="${type}" aria-labelledby="modal-title" required maxlength="80" autofocus>` :
          `<p class="modal-desc">${escapeHtml(description)}</p>`}
        <div class="modal-actions">
          <button type="button" class="btn btn-ghost" data-cancel>${L(this.lang, "confirm_cancel")}</button>
          <button type="submit" class="btn ${type ? "btn-primary" : "btn-danger"}">${L(this.lang, type ? "confirm_save" : "confirm_yes")}</button>
        </div>
      </form>`;
    const input = this.dialog.querySelector("input");
    if (input) input.value = value;
    this.dialog.querySelector("[data-cancel]").onclick = () => this.dialog.close();
    this.dialog.querySelector("form").onsubmit = (event) => {
      event.preventDefault();
      this.dialog.close();
      done(input?.value.trim());
    };
    this.dialog.showModal();
    input?.select();
  }

  _snapshotStatePayload() {
    return {
      activeProfileIndex: this.activeProfileIdx,
      profilesByPid: Object.fromEntries(Array.from(this.profilesByPid, ([pid, profiles]) => [pid, profiles.map(serializeProfile)])),
      macros: structuredClone(this.macros),
    };
  }

  async _refreshSnapshots() {
    this.snapshotList = await this.snapshots.listSnapshots();
    if (this.activeTab === "settings") this._renderSettings();
  }

  async _saveSnapshot(reason = "auto", summary = "") {
    const saved = await this.snapshots.saveSnapshot({
      reason,
      pid: this.activePid,
      summary,
      payload: this._snapshotStatePayload(),
    });
    if (saved) await this._refreshSnapshots();
  }

  _scheduleAutoSnapshot(summary = "") {
    clearTimeout(this.autoSnapshotTimer);
    this.autoSnapshotTimer = setTimeout(() => {
      void this._saveSnapshot("auto", summary);
    }, 3500);
  }

  async _restoreSnapshot(id) {
    const record = await this.snapshots.getSnapshot(id);
    if (!record?.payload) return;
    this._pushUndo("snapshot_restore", { syncKind: "profile" });
    const data = record.payload;
    const groups = data.profilesByPid ?? {};
    for (const [pid, profiles] of Object.entries(groups)) {
      const device = Catalog.getDeviceByPid(pid);
      if (!device || !Array.isArray(profiles) || !profiles.length) continue;
      this.profilesByPid.set(device.id, Array.from({ length: 4 }, (_, index) => createProfile(device, profiles[index])));
    }
    this.activeProfileIdx = profileIndex(data.activeProfileIndex, this.activeProfileIdx);
    this.macros = normalizeMacros(data.macros);
    this.baselineConfirmed = true;
    try { localStorage.setItem(BASELINE_CONFIRMED_KEY, "1"); } catch {}
    this._persist();
    this.switchTab(this.activeTab);
    this._queueProfile();
    this.showToast(L(this.lang, "snapshot_restored"), "info", {
      actionLabel: L(this.lang, "undo_btn"),
      onAction: () => this._undo(),
      duration: 5000,
    });
  }

  _maybeNudgeBackup() {
    if (stored(BACKUP_NUDGE_KEY) === "1") return;
    try { localStorage.setItem(BACKUP_NUDGE_KEY, "1"); } catch {}
    this.showToast(L(this.lang, "backup_nudge"), "info", {
      actionLabel: L(this.lang, "backup_nudge_action"),
      onAction: () => this._export("json"),
      duration: 7500,
    });
  }

  _pushUndo(labelKey, meta = {}) {
    const entry = {
      labelKey,
      pid: this.activePid,
      activeProfileIdx: this.activeProfileIdx,
      activeLayer: this.activeLayer,
      syncKind: meta.syncKind || "profile",
      layer: meta.layer ?? this.activeLayer,
      profiles: this.getProfilesForPid(this.activePid).map((p) => structuredClone(serializeProfile(p))),
      macros: structuredClone(this.macros),
    };
    this.undoStack.push(entry);
    if (this.undoStack.length > MAX_UNDO) this.undoStack.shift();
  }

  _undo() {
    const entry = this.undoStack.pop();
    if (!entry) {
      this.showToast(L(this.lang, "undo_empty"), "info", { duration: 1800 });
      return;
    }
    const device = Catalog.getDeviceByPid(entry.pid) ?? this.getActiveDevice();
    this.activePid = device.id;
    this.activeProfileIdx = entry.activeProfileIdx;
    this.activeLayer = entry.activeLayer;
    this.profilesByPid.set(device.id, entry.profiles.map((saved) => createProfile(device, saved)));
    this.macros = normalizeMacros(entry.macros);
    this._persist();
    this.switchTab(this.activeTab);
    const profile = this.getActiveProfile();
    const layout = this.getActiveLayout();
    if (entry.syncKind === "layer") {
      const bindings = { ...profile.layers[entry.layer] };
      const defaults = { ...profile.layers[0] };
      this._queueSave(`layer:${entry.layer}`, () => this.protocol.writeFullLayer(entry.layer, bindings, layout, defaults));
    } else if (entry.syncKind === "fnCtrl") {
      const snapshot = structuredClone(profile.layers);
      this._queueSave("fnCtrlLayers", () => this.protocol.writeLayers(snapshot, layout, [1, 2], { force: true }));
    } else if (entry.syncKind === "macros") {
      this._queueMacroTable(true);
    } else if (entry.syncKind === "lighting") {
      const mode = this.lightingPanel.getActiveModeDef();
      this._queueSave("lighting", () => this.protocol.writeLighting({ ...profile.lighting }, mode));
    } else if (entry.syncKind === "settings") {
      this._queueSave("settings", () => this.protocol.writeSettings({
        sleepMinutes: profile.settings.sleepMinutes,
        tapEnabled: profile.settings.tapEnabled,
        tapDelay: profile.settings.tapDelay,
      }));
    } else {
      this._queueProfile();
    }
    this.showToast(L(this.lang, "undo_done").replace("{label}", L(this.lang, entry.labelKey)));
  }

  async _probeExperimentalReadback() {
    if (!this.protocol.isLiveHid || !this.protocol.telemetry.online) {
      this.showToast(L(this.lang, "insp_probe_offline"), "warn");
      return;
    }
    this.inspector.setProbeState({ busy: true, result: L(this.lang, "insp_probe_running") });
    try {
      const res = await this.protocol.probeExperimentalReadback();
      const fmtItem = (label, item, baseTag = null) => {
        if (!item) return null;
        const head = `${label} (${item.cmdHex} ${item.argDesc || ""})`.trim();
        if (item.error) return `${head}: ✕ ${item.error}`;
        const meta = [];
        if (item.totalPkts != null) meta.push(`${item.totalPkts}p`);
        if (item.attempts > 1) meta.push(`try=${item.attempts}`);
        if (item.rxSubCmd != null) meta.push(`rxSub=${item.rxSubCmd}`);
        if (item.nonZeroDwords != null) meta.push(`${item.nonZeroDwords} keys`);
        else meta.push(`nz=${item.nonZeroCount}`);
        if (item.ffCount > 0) meta.push(`ff=${item.ffCount}`);
        if (item.sameAsBase === true && baseTag) meta.push(`=${baseTag}`);
        if (item.sameAsBase === false && baseTag) {
          meta.push(item.diffDwords != null ? `≠${baseTag}(${item.diffDwords}diff)` : `≠${baseTag}`);
        }
        if (item.macroCount != null) {
          meta.push(`macros=${item.macroCount}${item.macroNames?.length ? `[${item.macroNames.join(",")}]` : ""}`);
        }
        const parts = [`${head}: ${item.supported ? "✓" : "○"} ${item.bytesLen}B (${meta.join(", ")})`];
        if (item.sampleKeys) parts.push(`keys: ${item.sampleKeys}`);
        if (!item.sampleKeys || item.sameAsBase !== true) {
          if (item.sampleHex) parts.push(`hex: ${item.sampleHex}`);
        }
        return parts.join(" | ");
      };
      const lines = [
        `[${(res?.transport || "").toUpperCase()} Readback Probe]`,
        fmtItem("Keymap L0", res?.keymap),
        fmtItem("Keymap Hi", res?.keymapHi, "L0"),
        fmtItem("Keymap Lo", res?.keymapLo, "L0"),
        fmtItem("Keymap B5", res?.keymapB5, "L0"),
        fmtItem("CustomRGB", res?.customRgb),
        fmtItem("Macro  B0", res?.macro),
        fmtItem("Macro  B1", res?.macroB1, "B0"),
        fmtItem("Palette  ", res?.palette),
      ].filter(Boolean);
      const report = lines.join("\n");
      this.inspector.setProbeState({ busy: false, result: report });
      const shortSummary = `${(res?.transport || "").toUpperCase()} · Keymap ${res?.keymap?.supported ? "✓" : "✕"} · RGB ${res?.customRgb?.supported ? "✓" : "✕"} · Macro ${res?.macro?.supported ? "✓" : "✕"}`;
      this.showToast(L(this.lang, "insp_probe_done").replace("{summary}", shortSummary), "info", { duration: 5000 });
    } catch (error) {
      const msg = error?.message || String(error);
      this.inspector.setProbeState({ busy: false, result: msg });
      this.showToast(msg, "error");
    }
  }

  _openMacFwCheckModal() {
    this.dialog.innerHTML = `
      <div class="frow-guard">
        <h2 id="modal-title">${escapeHtml(L(this.lang, "mac_fw_modal_title"))}</h2>
        <p id="mac-fw-status" class="frow-guard-status" data-state="waiting" role="status">${escapeHtml(L(this.lang, "mac_fw_modal_desc"))}</p>
        <div class="modal-actions">
          <button type="button" class="btn btn-primary" data-close>${escapeHtml(L(this.lang, "mac_fw_close"))}</button>
        </div>
      </div>`;
    const statusEl = this.dialog.querySelector("#mac-fw-status");
    const onKeyDown = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        this.dialog.close();
        return;
      }
      if (event.code === "AltLeft") {
        event.preventDefault();
        statusEl.dataset.state = "locked";
        statusEl.textContent = L(this.lang, "mac_fw_modal_detected_swapped");
      } else if (event.code === "MetaLeft") {
        event.preventDefault();
        statusEl.dataset.state = "waiting";
        statusEl.textContent = L(this.lang, "mac_fw_modal_detected_ok");
      }
    };
    this.dialog.querySelector("[data-close]").onclick = () => this.dialog.close();
    this.dialog.onclose = () => {
      window.removeEventListener("keydown", onKeyDown, true);
      this.dialog.onclose = null;
    };
    window.addEventListener("keydown", onKeyDown, true);
    this.dialog.showModal();
  }

  showToast(message, kind = "info", { actionLabel = "", onAction = null, duration = 3400 } = {}) {
    const toast = document.createElement("div");
    toast.className = `toast-item glass toast-${kind}`;
    const span = document.createElement("span");
    span.className = "toast-text";
    span.textContent = message;
    toast.append(span);
    if (actionLabel && typeof onAction === "function") {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "toast-action";
      btn.textContent = actionLabel;
      btn.onclick = () => {
        toast.remove();
        onAction();
      };
      toast.append(btn);
    }
    this.$("toast-stack").append(toast);
    setTimeout(() => toast.remove(), duration);
  }
}

const app = new KzziMHubApp();
window.__KZZI_MHUB__ = app;
void app.boot();
