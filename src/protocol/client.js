/**
 * KZZI RGB Keyboard (M HUB Web) — Unified WebHID + Virtual Simulator Protocol Client (`KzziHidClient`)
 *
 * Supports:
 *  - Physical **KZZI K68 (`PID 0x0108`, `Fw=1`)** over:
 *      1. **2.4G / BT Wireless** (`0x3554:0xFA09` 2.4G Receiver, `0x3554:0xFA07` BLE, `0x05AC:0x024F` BT,
 *         `0x258A` Sino Wealth dongles — `UsagePage 0xFF02, Usage 0x0002`, 20-Byte Report ID `0x13`,
 *         `cmd=0x07` online/sleep check, `cmd=0x05` 6-byte `Psd=[3,0,0,0,0,2]` handshake, `cmd=0x4A` battery).
 *      2. **Wired USB** (`0x258A:0x0108` — `UsagePage 0xFF00/0xFF02`, 520-Byte Feature Report).
 *  - Extensible support for all `Fw=1`, `Fw=2` (`FillCfg_LowDaly`), and `Fw=0` (`CDevRKKB` 65B Report `0x0A`) models.
 *  - Offline **Cycle-Accurate Virtual Simulator** (`VirtualKzziDevice`) when no physical USB/2.4G hardware is connected.
 */

import {
  ALL_WEBHID_FILTERS,
  G5_CMD,
  W3632_CMD,
  RKKB_HEADER,
  K68_PSD,
  K68_RGB_ORDER,
  HW_MATRIX_KEY_COUNT,
  HW_MATRIX_BYTE_LENGTH,
  HW_CUSTOM_RGB_BYTE_LENGTH,
  HW_CONFIG128_BYTE_LENGTH,
  HW_MACRO_MAX_BYTE_LENGTH,
  DEFAULT_MODE_PALETTE_7,
  resolvePidFromPsd,
  isWirelessVidPid,
  isBluetoothVidPid,
} from "./constants.js";
import {
  encodeBindingToHwDword,
  decodeHwDwordToBinding,
  buildLayerMatrixBuffer,
  parseLayerMatrixBuffer,
} from "./actions.js";
import {
  compileMacroBufferG5,
  decompileMacroBufferG5,
  compileMacroBufferRkkb,
} from "./macro.js";
import {
  createDefaultConfig128,
  hasValidConfig128Signature,
  buildConfig128,
  parseConfig128,
  buildPaletteBuffer,
  parsePaletteBuffer,
  buildCustomRgbBuffer,
  parsePlanarCustomRgb,
  buildRealtimeRgbPayload,
  buildRkkbLedPacket,
  hexToRgb,
  rgbToHex,
  resolveLightingMeta,
} from "./lighting.js";
import {
  G5WiredTransport,
  Wireless3632Transport,
  RkkbWiredTransport,
  inspectHidDeviceTransport,
  selectVendorControlDevice,
} from "./transport.js";
import { VirtualKzziDevice } from "./virtualDevice.js";

function equalBytes(a, b) {
  return a != null && b != null && a.length === b.length && a.every((byte, i) => byte === b[i]);
}

function formatProbeBindingShort(binding, dword) {
  const u = dword >>> 0;
  if (u === 0) return "—";
  if (!binding) return `0x${u.toString(16).toUpperCase().padStart(8, "0")}`;
  if (binding.type === 0x02) {
    const vk = binding.code1 & 0xff;
    const named = {
      0x1b: "Esc", 0x08: "Bksp", 0x09: "Tab", 0x0d: "Enter", 0x20: "Space",
      0x2d: "Ins", 0x2e: "Del", 0x21: "PgUp", 0x22: "PgDn", 0x23: "End", 0x24: "Home",
      0xa0: "LShift", 0xa1: "RShift", 0xa2: "LCtrl", 0xa3: "RCtrl",
      0xa4: "LAlt", 0xa5: "RAlt", 0x5b: "LWin", 0x5c: "RWin",
      0xfa: "FN1", 0xfb: "FN2", 0xc0: "`~",
    };
    if (named[vk]) return named[vk];
    if (vk >= 0x30 && vk <= 0x39) return String.fromCharCode(vk);
    if (vk >= 0x41 && vk <= 0x5a) return String.fromCharCode(vk);
    if (vk >= 0x70 && vk <= 0x87) return `F${vk - 0x6f}`;
    return `VK:0x${vk.toString(16).toUpperCase().padStart(2, "0")}`;
  }
  if (binding.type === 0x09 && binding.code1 === 0x01) {
    const c2 = binding.code2 >>> 0;
    const sys = {
      0x07000001: "WinLk", 0x07000004: "Reset", 0x07000005: "BT1", 0x07000006: "BT2",
      0x07000007: "BT3", 0x07000008: "2.4G", 0x07000020: "Win", 0x07000021: "Mac",
      0x07000022: "SideLED", 0x07000023: "SideClr", 0x07000024: "Bat", 0x07000025: "Num/F",
    };
    if (sys[c2]) return sys[c2];
    return `0x${c2.toString(16).toUpperCase().padStart(8, "0")}`;
  }
  if (binding.type === 0x0a) {
    const idx = ((binding.code2 ?? 0) & 0xff) || binding.code1 || 1;
    return `M#${idx}`;
  }
  if (binding.type === 0x01) return `Mouse:0x${(binding.code1 & 0xff).toString(16).toUpperCase()}`;
  return `0x${u.toString(16).toUpperCase().padStart(8, "0")}`;
}

function summarizeProbeMatrix(bytes, layout, fwType = 1, compareTo = null) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let nonZeroDwords = 0;
  let diffDwords = compareTo ? 0 : null;
  const cmpView = compareTo ? new DataView(compareTo.buffer, compareTo.byteOffset, compareTo.byteLength) : null;
  const maxEntries = Math.min(HW_MATRIX_KEY_COUNT, Math.floor(bytes.length / 4));
  for (let i = 0; i < maxEntries; i++) {
    const dw = view.getUint32(i * 4, true);
    if (dw !== 0) nonZeroDwords++;
    if (cmpView && dw !== cmpView.getUint32(i * 4, true)) diffDwords++;
  }
  const sampleSlots = [0, 1, 14, 15, 55, 60];
  const sampleKeys = [];
  for (const slotIdx of sampleSlots) {
    const keyDef = layout?.keys?.[slotIdx];
    if (!keyDef || keyDef.matrixIndex * 4 + 4 > bytes.length) continue;
    const dw = view.getUint32(keyDef.matrixIndex * 4, true);
    const decoded = decodeHwDwordToBinding(dw, fwType);
    const keyTag = keyDef.shortLabel || keyDef.label || `K${slotIdx + 1}`;
    sampleKeys.push(`${keyTag}=${formatProbeBindingShort(decoded, dw)}`);
  }
  return {
    nonZeroDwords,
    sameAsBase: compareTo ? diffDwords === 0 : null,
    diffDwords,
    sampleKeys: sampleKeys.join(" "),
  };
}

const LIGHTING_SELECTION_FIELDS = [
  "zeroIndex", "modeId", "hwMode", "mode", "isOff", "isCustom", "rainbow", "colorHex", "colorChanged",
];

/**
 * Built-in verified KZZI K68 (`Dev\0108\KB.ini`) 67-key factory default table:
 * `[slotIndex, matrixIndex, defaultVk, fn1TupleOrNull, fn2TupleOrNull]`
 * Guarantees that single-key writes (`writeKeyBinding`) NEVER zero out unedited keys
 * even if `layout` was not explicitly passed to `KzziHidClient`!
 */
const K68_FACTORY_KEYS = Object.freeze([
  [0, 1, 0x1b, [2, 0xc0, 0], [2, 0xc0, 0]],
  [1, 7, 0x31, [2, 0x70, 0], [9, 1, 0x02000194]],
  [2, 13, 0x32, [2, 0x71, 0], [9, 1, 0x02000223]],
  [3, 19, 0x33, [2, 0x72, 0], [9, 1, 0x0200018a]],
  [4, 25, 0x34, [2, 0x73, 0], [9, 1, 0x02000192]],
  [5, 31, 0x35, [2, 0x74, 0], [9, 1, 0x02000183]],
  [6, 37, 0x36, [2, 0x75, 0], [9, 1, 0x020000b7]],
  [7, 43, 0x37, [2, 0x76, 0], [9, 1, 0x020000b6]],
  [8, 49, 0x38, [2, 0x77, 0], [9, 1, 0x020000cd]],
  [9, 55, 0x39, [2, 0x78, 0], [9, 1, 0x020000b5]],
  [10, 61, 0x30, [2, 0x79, 0], [9, 1, 0x020000e2]],
  [11, 67, 0xbd, [2, 0x7a, 0], [9, 1, 0x020000ea]],
  [12, 73, 0xbb, [2, 0x7b, 0], [9, 1, 0x020000e9]],
  [13, 79, 0x08, [2, 0x2e, 0], [2, 0x2e, 0]],
  [14, 2, 0x09, null, null],
  [15, 8, 0x51, [9, 1, 0x07000005], [9, 1, 0x07000005]],
  [16, 14, 0x57, [9, 1, 0x07000006], [9, 1, 0x07000006]],
  [17, 20, 0x45, [9, 1, 0x07000007], [9, 1, 0x07000007]],
  [18, 26, 0x52, null, null],
  [19, 32, 0x54, null, null],
  [20, 38, 0x59, null, null],
  [21, 44, 0x55, null, null],
  [22, 50, 0x49, null, null],
  [23, 56, 0x4f, [9, 1, 0x07000022], [9, 1, 0x07000022]],
  [24, 62, 0x50, [9, 1, 0x07000008], [9, 1, 0x07000008]],
  [25, 68, 0xdb, [2, 0x24, 0], [2, 0x24, 0]],
  [26, 74, 0xdd, [2, 0x23, 0], [2, 0x23, 0]],
  [27, 80, 0xdc, [9, 1, 0x08000000], [9, 1, 0x08000000]],
  [28, 92, 0x2e, [2, 0x2d, 0], [2, 0x2d, 0]],
  [29, 3, 0x14, null, null],
  [30, 9, 0x41, [9, 1, 0x07000020], [9, 1, 0x07000020]],
  [31, 15, 0x53, [9, 1, 0x07000021], [9, 1, 0x07000021]],
  [32, 21, 0x44, null, null],
  [33, 27, 0x46, null, null],
  [34, 33, 0x47, [9, 1, 0x0700000a], [9, 1, 0x0700000a]],
  [35, 39, 0x48, null, null],
  [36, 45, 0x4a, null, null],
  [37, 51, 0x4b, null, null],
  [38, 57, 0x4c, [9, 1, 0x07000023], [9, 1, 0x07000023]],
  [39, 63, 0xba, null, null],
  [40, 69, 0xde, [2, 0x2c, 0], [2, 0x2c, 0]],
  [41, 81, 0x0d, [9, 1, 0x07000024], [9, 1, 0x07000024]],
  [42, 4, 0xa0, null, null],
  [43, 10, 0x5a, null, null],
  [44, 16, 0x58, null, null],
  [45, 22, 0x43, null, null],
  [46, 28, 0x56, null, null],
  [47, 34, 0x42, null, null],
  [48, 40, 0x4e, null, null],
  [49, 46, 0x4d, null, null],
  [50, 52, 0xbc, [9, 1, 0x08020000], [9, 1, 0x08020000]],
  [51, 58, 0xbe, null, null],
  [52, 64, 0xbf, null, null],
  [53, 82, 0xa1, null, null],
  [54, 88, 0x26, [9, 1, 0x08030100], [9, 1, 0x08030100]],
  [55, 5, 0xa2, [2, 0xa2, 0], [2, 0xa2, 0]],
  [56, 11, 0x5b, [9, 1, 0x07000001], [9, 1, 0x07000001]],
  [57, 17, 0xa4, null, null],
  [58, 35, 0x20, [9, 1, 0x07000004], [9, 1, 0x07000004]],
  [59, 59, 0xa5, null, null],
  [60, 65, 0xfa, null, null], // Fn (K61, matrixIndex 65)
  [61, 77, 0xa3, null, null],
  [62, 83, 0x25, [9, 1, 0x08040200], [9, 1, 0x08040200]],
  [63, 89, 0x28, [9, 1, 0x08030200], [9, 1, 0x08030200]],
  [64, 93, 0x21, [2, 0x13, 0], [2, 0x13, 0]],
  [65, 94, 0x22, [2, 0x91, 0], [2, 0x91, 0]],
  [66, 95, 0x27, [9, 1, 0x08040100], [9, 1, 0x08040100]],
]);

const K68_BUILTIN_LAYOUT = Object.freeze({
  pid: "0108",
  keys: K68_FACTORY_KEYS.map(([slotIndex, matrixIndex, vkCode, fn1, fn2]) => ({
    id: `K${slotIndex + 1}`,
    slotIndex,
    matrixIndex,
    vkCode,
    defaultAction: { type: 0x02, code1: vkCode, code2: 0 },
    fn1Action: fn1 ? { type: fn1[0], code1: fn1[1], code2: fn1[2] } : null,
    fn2Action: fn2 ? { type: fn2[0], code1: fn2[1], code2: fn2[2] } : null,
  })),
});

const EMPTY_SYNC_PROGRESS = { sent: 0, total: 0, progress: 0, label: null, op: null, elapsedMs: 0 };

export class KzziHidClient {
  constructor(options = {}) {
    this.deviceMeta = options.deviceMeta || null;
    this.layout = options.layout || null;
    this.fwType = options.fwType ?? this.deviceMeta?.fwType ?? 1;
    this.pid = options.pid ?? this.deviceMeta?.pid ?? 0x0108;
    this.psd = options.psd ?? this.deviceMeta?.psd ?? K68_PSD;

    // Deduplicated packet & notification listeners (`Set` prevents double registration!)
    this._packetListeners = new Set();
    this._notifyListeners = new Set();
    this._syncListeners = new Set();
    for (const fn of [options.onPacket, options.onLog, options.logger]) {
      if (typeof fn === "function") this._packetListeners.add(fn);
    }
    if (typeof options.onNotify === "function") {
      this._notifyListeners.add(options.onNotify);
    }
    if (typeof options.onSyncState === "function") {
      this._syncListeners.add(options.onSyncState);
    }

    this.device = null;
    this.virtualDevice = null;
    this.transport = null;
    this.isConnected = false;
    this.isVirtual = false;
    this.isWireless = false;
    this.isBluetooth = false;
    this.online = true;
    this.battery = null;
    this._verifiedPsd = null;
    this._verifiedPsdDevice = null;

    this._queue = Promise.resolve();
    this._pendingWrites = new Map();
    this._syncWork = 0;
    this._syncState = Object.freeze({
      busy: false, phase: "idle", detail: undefined, ...EMPTY_SYNC_PROGRESS,
      lastCompletedAt: null, lastDurationMs: null,
    });
    this._syncStartTime = null;
    this.writeStartTime = null;
    this._writeHadProgress = false;
    this._cachedMacros = [];
    this._cachedLayers = [null, null, null, null];
    this._invalidateDeviceCaches();
    this._seedDefaultLayerMatrices();
  }

  onPacket(listener) {
    if (typeof listener === "function") {
      this._packetListeners.add(listener);
    }
    return () => this._packetListeners.delete(listener);
  }

  addPacketListener(listener) {
    return this.onPacket(listener);
  }

  onNotify(listener) {
    if (typeof listener === "function") {
      this._notifyListeners.add(listener);
    }
    return () => this._notifyListeners.delete(listener);
  }

  onSyncState(listener) {
    if (typeof listener === "function") this._syncListeners.add(listener);
    return () => this._syncListeners.delete(listener);
  }

  _setSyncState(phase, detail, fields = {}) {
    const busy = phase === "connecting" || phase === "reading" || phase === "writing";
    const next = { ...this._syncState, ...EMPTY_SYNC_PROGRESS, busy, phase, detail, ...fields };
    if (Object.keys(next).every((key) => next[key] === this._syncState[key])) return;
    this._syncState = Object.freeze(next);
    for (const fn of this._syncListeners) {
      try {
        fn(this._syncState);
      } catch {
        // UI observers do not control HID I/O.
      }
    }
  }

  _handleTransportProgress({ direction, cmdId, sent, total, progress }) {
    const { busy, phase, detail, op } = this._syncState;
    if (!busy || this._syncStartTime == null) return;

    let label = direction === "read" ? "read" : op;
    if (direction === "write") {
      if (sent > 0) this._writeHadProgress = true;
      if (this.transport?.mode === "rkkb") {
        if (cmdId === RKKB_HEADER.KEY_MATRIX_DEFAULT[0] || cmdId === RKKB_HEADER.KEY_MATRIX_FN1[0]) label = "keymap";
        if (cmdId === RKKB_HEADER.MACRO_BUFFER[0]) label = "macro";
        if (cmdId === RKKB_HEADER.CUSTOM_RGB[0]) label = "customRgb";
      } else {
        const commands = this.isWireless ? W3632_CMD : G5_CMD;
        if (cmdId === commands.WRITE_KEY_MATRIX || cmdId === commands.WRITE_OPEN_URL) label = "keymap";
        if (cmdId === commands.WRITE_LED_CONFIG && op !== "settings") label = "lighting";
        if (cmdId === commands.WRITE_PALETTE) label = "palette";
        if (cmdId === commands.WRITE_CUSTOM_RGB) label = "customRgb";
        if (cmdId === commands.WRITE_MACRO) label = "macro";
      }
    }
    this._setSyncState(phase, detail, {
      op, label, sent, total, progress, elapsedMs: Math.round(performance.now() - this._syncStartTime),
    });
  }

  _emitPacket(pkt) {
    for (const fn of this._packetListeners) {
      try {
        fn(pkt);
      } catch {
        // Never allow UI logger errors to interrupt HID I/O
      }
    }
  }

  _handleAsyncNotify(ev) {
    if (ev.online !== undefined) {
      this.online = Boolean(ev.online);
      if (this.online && ev.subEvent === 0x02) this._cachedConfig128 = null;
      if (!this._syncWork) this._setSyncState(this.online ? "idle" : "sleeping");
    }
    if (ev.subEvent === 0x05 && ev.arg1 >= 0 && ev.arg1 <= 100 && !(ev.arg1 === 0 && ev.arg2 === 0)) {
      this.battery = {
        level: ev.arg1,
        percent: ev.arg1,
        charging: (ev.arg2 & 0xf0) === 0x10,
        statusByte: ev.arg2,
      };
    }
    for (const fn of this._notifyListeners) {
      try {
        fn(ev);
      } catch {
        // Ignore listener error
      }
    }
  }

  _enqueue(taskFn, { phase, op = phase === "reading" ? "read" : null, coalesced = false } = {}) {
    // Reads, device changes and explicit operations keep their place between write batches.
    if (!coalesced) this._pendingWrites.clear();
    if (phase) this._syncWork++;
    const next = this._queue.then(async () => {
      if (phase) {
        const label = typeof op === "function" ? op() : op;
        this._syncStartTime = performance.now();
        this.writeStartTime = phase === "writing" ? this._syncStartTime : null;
        this._writeHadProgress = false;
        this._setSyncState(phase, undefined, { op: label, label });
      }
      let completion = {};
      try {
        const result = await taskFn();
        if (this.writeStartTime != null && this._writeHadProgress) {
          completion = {
            lastCompletedAt: Date.now(),
            lastDurationMs: Math.round(performance.now() - this.writeStartTime),
          };
        }
        return result;
      } catch (error) {
        if (phase) this._setSyncState("error", error.message);
        throw error;
      } finally {
        if (phase) {
          this._syncStartTime = null;
          this.writeStartTime = null;
          const remaining = --this._syncWork;
          if (this._syncState.phase !== "error") {
            if (remaining === 0) this._setSyncState(this.online ? "idle" : "sleeping", undefined, completion);
            else if (completion.lastCompletedAt != null) this._syncState = Object.freeze({ ...this._syncState, ...completion });
          }
        }
      }
    });
    this._queue = next.catch(() => {});
    return next;
  }

  _queueWrite(domain, initial, update, write, op = domain) {
    let slot = this._pendingWrites.get(domain);
    if (!slot) {
      const pending = { value: initial };
      pending.promise = this._enqueue(() => {
        if (this._pendingWrites.get(domain) === pending) this._pendingWrites.delete(domain);
        return write(pending.value);
      }, {
        phase: "writing",
        op: typeof op === "function" ? () => op(pending.value) : op,
        coalesced: true,
      });
      this._pendingWrites.set(domain, pending);
      slot = pending;
    }
    slot.value = update(slot.value);
    return slot.promise;
  }

  _invalidateDeviceCaches() {
    this._cachedConfig128 = null;
    this._cachedLighting = null;
    this._cachedSettings = null;
    this._writtenLayers = [null, null, null, null];
    this._lastWrittenCustomRgb = new Map();
    this._pendingPalette = null;
    this._writtenModeColors = new Map();
    this._cachedModePalettes = null;
    this._lastWrittenRkkbLed = null;
    this._lastWrittenUrl = null;
    this._lastWrittenMacro = null;
  }

  _getEffectiveLayout() {
    return this.layout?.keys?.length > 0 ? this.layout : K68_BUILTIN_LAYOUT;
  }

  _shouldAutoProbeBattery() {
    return Boolean(this.deviceMeta?.features?.showPower);
  }

  _seedDefaultLayerMatrices() {
    const layout = this._getEffectiveLayout();
    for (let l = 0; l < 4; l++) {
      this._cachedLayers[l] = buildLayerMatrixBuffer({
        layer: l,
        layerBindings: {},
        defaultLayerBindings: {},
        layout,
        fwType: this.fwType,
        fnNotToSet: true,
      });
    }
  }

  async setDeviceMeta(deviceMeta, layout = null) {
    return this._enqueue(() => this._setDeviceMetaUnlocked(deviceMeta, layout));
  }

  async _setDeviceMetaUnlocked(deviceMeta, layout) {
    const prevId = this.deviceMeta?.id;
    const prevPid = this.pid;
    const prevFw = this.fwType;
    this.deviceMeta = deviceMeta || this.deviceMeta;
    if (layout) this.layout = layout;
    this.fwType = this.deviceMeta?.fwType ?? 1;
    this.pid = this.deviceMeta?.pid ?? 0x0108;
    this.psd = this.deviceMeta?.psd ?? K68_PSD;

    const modelChanged = prevFw !== this.fwType || prevPid !== this.pid ||
      (prevId != null && this.deviceMeta?.id != null && prevId !== this.deviceMeta.id);
    if (modelChanged) {
      this._invalidateDeviceCaches();
      this._cachedMacros = [];
      this._seedDefaultLayerMatrices();
    } else if (this._cachedConfig128) {
      this._cacheConfig128(this._cachedConfig128);
    }

    if (this.isVirtual && this.device instanceof VirtualKzziDevice) {
      const device = this.device;
      device.setDeviceMeta(this.deviceMeta, { preserveMemory: !modelChanged });
      if (modelChanged) {
        await this._attachTransport(device, { simulated: true });
        this.isConnected = true;
      }
    }
  }

  setLayout(layout) {
    if (layout?.keys?.length > 0) {
      this.layout = layout;
      this._seedDefaultLayerMatrices();
    }
  }

  /**
   * Connects to the built-in cycle-accurate `VirtualKzziDevice` simulator when no physical
   * WebHID device is attached.
   */
  async connectVirtual(deviceMeta = null, { simulateWireless = true } = {}) {
    return this._enqueue(() => this._connectVirtualUnlocked(deviceMeta, simulateWireless), { phase: "connecting" });
  }

  async _connectVirtualUnlocked(deviceMeta, simulateWireless = true) {
    if (deviceMeta) {
      this.deviceMeta = deviceMeta;
      this.fwType = deviceMeta.fwType ?? 1;
      this.pid = deviceMeta.pid ?? 0x0108;
      this.psd = deviceMeta.psd ?? K68_PSD;
    }

    this.virtualDevice = new VirtualKzziDevice({
      deviceMeta: this.deviceMeta,
      fwType: this.fwType,
      simulateWireless: this.fwType !== 0 && simulateWireless,
    });

    await this._attachTransport(this.virtualDevice, { simulated: true });
    this.isConnected = true;
    this.isVirtual = true;
    return {
      hidDevice: this.virtualDevice,
      vendorId: this.virtualDevice.vendorId,
      productId: this.virtualDevice.productId,
      isVirtual: true,
      isWireless: this.isWireless,
    };
  }

  async attachDevice(device) {
    return this._enqueue(async () => {
      const simulated = Boolean(device?.isVirtual);
      await this._attachTransport(device, { simulated });
      this.isConnected = true;
      this.isVirtual = simulated;
      return this;
    }, { phase: "connecting" });
  }

  async _attachTransport(hidDevice, { simulated = false } = {}) {
    if (this.transport) {
      try {
        await this.transport.close();
      } catch {
        // Ignore close error on stale handle
      }
      this.transport = null;
    }

    const info = inspectHidDeviceTransport(hidDevice, this.fwType);
    const mode =
      info?.mode ||
      (isWirelessVidPid(hidDevice.vendorId, hidDevice.productId)
        ? "w3632"
        : this.fwType === 0
          ? "rkkb"
          : "g5");

    const commonOpts = {
      simulated,
      fastTiming: simulated,
      onPacket: (pkt) => this._emitPacket(pkt),
      onNotify: (ev) => this._handleAsyncNotify(ev),
      onProgress: (progress) => this._handleTransportProgress(progress),
    };

    if (mode === "w3632") {
      const isBt = info?.isBluetooth ?? isBluetoothVidPid(hidDevice.vendorId, hidDevice.productId);
      this.transport = new Wireless3632Transport(hidDevice, {
        ...commonOpts,
        isBluetooth: isBt,
      });
      this.isWireless = true;
      this.isBluetooth = isBt;
    } else if (mode === "rkkb") {
      this.transport = new RkkbWiredTransport(hidDevice, {
        ...commonOpts,
        reportId: info?.reportId || 0x0a,
      });
      this.isWireless = false;
      this.isBluetooth = false;
    } else {
      this.transport = new G5WiredTransport(hidDevice, {
        ...commonOpts,
        reportId: info?.reportId || 0x06,
      });
      this.isWireless = false;
      this.isBluetooth = false;
    }

    this.isConnected = false;
    this.device = null;
    this.online = true;
    this.battery = null;
    this._invalidateDeviceCaches();
    try {
      await this.transport.open();
    } catch (error) {
      this.transport = null;
      throw error;
    }
    this.device = hidDevice;
    this.virtualDevice = hidDevice instanceof VirtualKzziDevice ? hidDevice : null;
  }

  /**
   * Opens Chromium's WebHID device chooser (scoped to KZZI vendor control Usage Pages `0xFF02`/`0xFF00`
   * so duplicate Windows Consumer/System collections never clutter the picker), connects to the selected
   * USB cable or `0x3554:0xFA09` 2.4G Wireless Receiver, and executes the `cmd=0x07` online check +
   * `cmd=0x05` 6-byte `Psd` handshake!
   */
  async requestAndConnect(customFilters = null) {
    if (typeof navigator === "undefined" || !("hid" in navigator)) {
      throw new Error("WEBHID_UNSUPPORTED");
    }

    // Upgrade broad `{ vendorId }` filters to vendor-UsagePage-scoped `ALL_WEBHID_FILTERS`
    // so Windows composite HID devices only display their vendor control interface in Chrome!
    const hasUsagePage =
      Array.isArray(customFilters) && customFilters.some((f) => f && f.usagePage != null);
    const filters = hasUsagePage ? customFilters : ALL_WEBHID_FILTERS;

    const picked = await navigator.hid.requestDevice({ filters });
    if (!picked || picked.length === 0) {
      return null;
    }

    let match = selectVendorControlDevice(picked, this.fwType);
    if (!match && typeof navigator.hid.getDevices === "function") {
      const targetVid = picked[0].vendorId;
      const targetPid = picked[0].productId;
      const allPermitted = await navigator.hid.getDevices();
      const siblings = allPermitted.filter(
        (d) => d.vendorId === targetVid && d.productId === targetPid
      );
      match = selectVendorControlDevice(siblings, this.fwType);
    }

    const chosenDevice = match?.device || picked[0];
    return this.connectDevice(chosenDevice);
  }

  /** Reopens a previously authorized vendor control collection without prompting. */
  async reconnectAuthorized(filters = ALL_WEBHID_FILTERS) {
    const hid = globalThis.navigator?.hid;
    if (typeof hid?.getDevices !== "function") return null;
    const devices = await hid.getDevices();
    const matches = filters?.length ? filters : ALL_WEBHID_FILTERS;
    const candidates = devices.filter((device) => {
      const info = inspectHidDeviceTransport(device, this.fwType);
      return info && matches.some((filter) =>
        filter && (filter.vendorId == null || filter.vendorId === device.vendorId) &&
        (filter.productId == null || filter.productId === device.productId) &&
        (filter.usagePage == null || filter.usagePage === info.usagePage) &&
        (filter.usage == null || filter.usage === info.usage)
      );
    });
    const chosen = candidates.find((dev) => dev.vendorId === 0x3554 && dev.productId === 0xfa09) ??
      candidates.find((dev) => dev.vendorId === 0x258a && dev.productId === 0x0108) ??
      candidates[0];
    return chosen ? this.connectDevice(chosen) : null;
  }

  /**
   * Connects to a specific `HIDDevice` and runs the initial wireless online / `Psd` / battery handshake.
   */
  async connectDevice(hidDevice) {
    if (!hidDevice) throw new Error("No HIDDevice provided");
    return this._enqueue(() => this._connectDeviceUnlocked(hidDevice), { phase: "connecting" });
  }

  async _connectDeviceUnlocked(hidDevice) {
    await this._attachTransport(hidDevice, { simulated: Boolean(hidDevice.isVirtual) });
    this.isConnected = true;
    this.isVirtual = Boolean(hidDevice.isVirtual);

    let online = true;
    let psd = null;
    let matchedPid = null;
    let battery = null;

    if (this.isWireless) {
      try {
        const onlineRes = await this._checkOnlineUnlocked();
        online = onlineRes.online;
      } catch {
        online = true;
      }

      if (online) {
        try {
          psd = await this._readPsdUnlocked();
          matchedPid = resolvePidFromPsd(psd);
          if (psd) {
            this._verifiedPsd = new Uint8Array(psd);
            this._verifiedPsdDevice = hidDevice;
          }
        } catch {
          psd = null;
        }
      }
    } else if (this.transport?.mode === "g5") {
      try {
        psd = await this._readPsdUnlocked();
        matchedPid = resolvePidFromPsd(psd);
        if (psd) {
          this._verifiedPsd = new Uint8Array(psd);
          this._verifiedPsdDevice = hidDevice;
        }
      } catch {
        psd = null;
      }
    }

    let cfg = null;
    if (online && this.transport.mode !== "rkkb") {
      this._setSyncState("reading");
      try {
        cfg = await this._readConfig128Unlocked({ force: true });
        if (!hasValidConfig128Signature(cfg)) this._setSyncState("error", "INVALID_CONFIG_SIGNATURE");
      } catch (error) {
        this._setSyncState("error", error.message);
      }
      if (this._shouldAutoProbeBattery()) {
        try {
          battery = await this._readBatteryUnlocked();
        } catch {
          battery = null;
        }
      }
    }

    return {
      hidDevice,
      device: hidDevice,
      vendorId: hidDevice.vendorId,
      productId: hidDevice.productId,
      matchedPid,
      pid: matchedPid,
      isWireless: this.isWireless,
      isBluetooth: this.isBluetooth,
      online,
      sleeping: !online,
      psd: psd ? Array.from(psd) : null,
      battery: battery ?? this.battery,
      ...this._configSnapshot(cfg),
    };
  }

  async disconnect() {
    return this._enqueue(() => this._disconnectUnlocked());
  }

  async _disconnectUnlocked() {
    if (this.transport) {
      await this.transport.close();
      this.transport = null;
    }
    this.device = null;
    this.virtualDevice = null;
    this.isConnected = false;
    this.isVirtual = false;
    this.isWireless = false;
    this.isBluetooth = false;
    this.online = true;
    this.battery = null;
    this._verifiedPsd = null;
    this._verifiedPsdDevice = null;
    this._invalidateDeviceCaches();
    if (!this._syncWork) this._setSyncState("idle");
  }

  /**
   * Queries 2.4G wireless online/sleep status (`SendCMD_3632(cmd = 0x07, offset = 0, len = 1)` @ `0x40e840`).
   * Skipped on Bluetooth (`bBT == 1`) and Wired USB (`always online: true`).
   */
  async checkOnline() {
    return this._enqueue(() => this._checkOnlineUnlocked(), { phase: "reading" });
  }

  async _checkOnlineUnlocked() {
    if (!this.transport || !this.isWireless || this.isBluetooth) {
      this.online = true;
      return { online: true, sleeping: false };
    }
    const rx = await this.transport.read(W3632_CMD.READ_ONLINE, 1, {
      argByte4: 0x00,
      label: "W24G_QUERY_ONLINE_STATUS",
    });
    this.online = rx[0] !== 0;
    return { online: this.online, sleeping: !this.online, rawByte: rx[0] };
  }

  /**
   * Reads the 6-byte `Psd` model signature (`03 00 00 00 00 02` for KZZI K68 `0108`):
   *  - Wireless: `SendCMD_3632(cmd = 0x05, argByte4 = 0x06, len = 6)` (@ `0x40e200`)
   *  - Wired G5: `AccessData(cmd = 0x82, subCmd = 0x01, len = 6)` (@ `0x40f750`)
   */
  async readPsd() {
    return this._enqueue(() => this._readPsdUnlocked(), { phase: "reading" });
  }

  async _readPsdUnlocked() {
    if (!this.transport || this.transport.mode === "rkkb") {
      return Uint8Array.from(this.psd || K68_PSD);
    }
    if (this.isWireless) {
      return this.transport.read(W3632_CMD.READ_PSD, 6, {
        argByte4: 0x06,
        label: "W24G_READ_PSD_SIGNATURE",
      });
    }
    return this.transport.read(G5_CMD.READ_PSD, 6, {
      subCmd: 0x01,
      label: "G5_READ_PSD_SIGNATURE",
    });
  }

  /**
   * Reads 2-byte battery level & charging flag (`cmd 0x4A` wireless @ `0x40e150`, `cmd 0x87` wired):
   *  - `byte[0]`: `0..100` %
   *  - `byte[1]`: charging status (`(byte[1] & 0xF0) === 0x10` -> charging)
   */
  async readBattery() {
    return this._enqueue(() => this._readBatteryUnlocked(), { phase: "reading" });
  }

  async _readBatteryUnlocked() {
    if (!this.transport || this.transport.mode === "rkkb") return null;
    const cmd = this.isWireless ? W3632_CMD.READ_BATTERY : G5_CMD.READ_BATTERY;
    // Fast single probe: K68 (ShowPower=0 in Dev/0108/KB.ini) ignores 0x4A/0x87,
    // so avoid blocking connect/wake for 3s of retries while still reading devices that support it.
    const rx = await this.transport.read(cmd, 2, {
      label: this.isWireless ? "W24G_READ_BATTERY" : "G5_READ_BATTERY",
      maxRetries: 0,
      timeoutMs: 250,
      verifyCmd: true,
    });
    if (!rx || rx.length < 2 || rx[0] > 100 || (rx[0] === 0 && rx[1] === 0)) {
      return null;
    }
    const level = rx[0];
    const charging = (rx[1] & 0xf0) === 0x10;
    this.battery = { level, percent: level, charging, statusByte: rx[1] };
    return this.battery;
  }

  /**
   * Internal unlocked helper: reads 128B config (`0x84` wired / `0x44` wireless) with up to 5
   * signature-verification retries (`cfg[126] === 0x5A && cfg[127] === 0xA5` @ `0x412494`).
   */
  async _readConfig128Unlocked({ force = false } = {}) {
    if (!force && hasValidConfig128Signature(this._cachedConfig128)) {
      return this._cachedConfig128;
    }
    if (!this.transport || this.transport.mode === "rkkb") {
      return createDefaultConfig128(this.fwType, this.deviceMeta);
    }

    const cmd = this.isWireless ? W3632_CMD.READ_LED_CONFIG : G5_CMD.READ_LED_CONFIG;
    this._cachedConfig128 = null;
    let cfg = null;
    let lastError;
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        cfg = await this.transport.read(cmd, HW_CONFIG128_BYTE_LENGTH, {
          label: this.isWireless ? "W24G_READ_LED_CONFIG_128B" : "G5_READ_LED_CONFIG_128B",
        });
        if (hasValidConfig128Signature(cfg)) {
          this._cacheConfig128(cfg);
          return cfg;
        }
      } catch (error) {
        lastError = error;
      }
    }
    if (cfg) return cfg;
    throw lastError;
  }

  _configSnapshot(cfg) {
    const validSignature = hasValidConfig128Signature(cfg);
    const parsed = validSignature ? parseConfig128(cfg, this.fwType, this.deviceMeta) : null;
    return {
      config128: cfg ? new Uint8Array(cfg) : null,
      lighting: parsed?.lighting ?? null,
      settings: parsed?.settings ?? null,
      modeConfigs: parsed?.modeConfigs ?? null,
      validSignature,
    };
  }

  _cacheConfig128(cfg) {
    const { config128, lighting, settings } = this._configSnapshot(cfg);
    this._cachedConfig128 = config128;
    this._cachedLighting = lighting;
    this._cachedSettings = settings;
  }

  async _writeRkkbConfigUnlocked(lighting, settings) {
    const pkt = buildRkkbLedPacket({
      lighting,
      settings,
      rgbOrder: this.deviceMeta?.lighting?.rgbOrder || [0, 1, 2],
    });
    if (!equalBytes(this._lastWrittenRkkbLed, pkt)) {
      this._lastWrittenRkkbLed = null;
      await this.transport.writePayload(pkt, { label: "RKKB_WRITE_LED_60B" });
      this._lastWrittenRkkbLed = pkt;
    }
    this._cachedLighting = lighting;
    this._cachedSettings = settings;
    return true;
  }

  async _writeConfig128Unlocked(cfg128, label = null, { force = false } = {}) {
    if (!force && equalBytes(this._cachedConfig128, cfg128)) return true;
    if (!this.transport) {
      this._cacheConfig128(cfg128);
      return true;
    }

    this._cachedConfig128 = null;
    const cmd = this.isWireless ? W3632_CMD.WRITE_LED_CONFIG : G5_CMD.WRITE_LED_CONFIG;
    await this.transport.write(cmd, cfg128, {
      subCmd: 0,
      label: label || (this.isWireless ? "W24G_WRITE_LED_CONFIG_128B" : "G5_WRITE_LED_CONFIG_128B"),
    });
    this._cacheConfig128(cfg128);
    return true;
  }

  /**
   * Reads complete live hardware telemetry & 128B configuration from the keyboard:
   *  - Online status (`0x07` on 2.4G)
   *  - 6-byte `Psd` signature (`0x05` wireless / `0x82` wired)
   *  - 128-byte LED & Global Config (`0x44` wireless / `0x84` wired)
   *  - 2-byte Battery & Charging status (`0x4A` wireless / `0x87` wired)
   */
  async readAll({ skipPsd = false } = {}) {
    return this._enqueue(async () => {
      if (!this.transport) await this._connectVirtualUnlocked(this.deviceMeta);

      const { online, sleeping } = await this._checkOnlineUnlocked();
      if (!online) {
        return { online, sleeping, psd: null, battery: this.battery, ...this._configSnapshot(null) };
      }

      const reusePsd = skipPsd && this._verifiedPsd && this._verifiedPsdDevice === this.device;
      const psd = this.transport.mode === "rkkb"
        ? null
        : reusePsd
          ? new Uint8Array(this._verifiedPsd)
          : await this._readPsdUnlocked().catch(() => null);
      if (psd && !reusePsd) {
        this._verifiedPsd = new Uint8Array(psd);
        this._verifiedPsdDevice = this.device;
      }
      const cfg = await this._readConfig128Unlocked({ force: true });
      const config = this._configSnapshot(cfg);
      if (!config.validSignature) this._setSyncState("error", "INVALID_CONFIG_SIGNATURE");
      const battery = this._shouldAutoProbeBattery()
        ? await this._readBatteryUnlocked().catch(() => null)
        : null;
      return {
        online,
        sleeping,
        psd: psd ? Array.from(psd) : null,
        matchedPid: psd ? resolvePidFromPsd(psd) : null,
        ...config,
        battery: battery ?? this.battery,
      };
    }, { phase: "reading" });
  }

  async readDeviceState() {
    return this.readAll();
  }

  async readProfile() {
    return this.readAll();
  }

  /**
   * Reads a single 504-byte keymap layer (`0..3`) directly from keyboard flash:
   *  - Wireless 2.4G: `W3632_CMD.READ_KEY_MATRIX (0x41)` with `argByte4 = (layer << 4)` (36 packets)
   *  - Wired G5:      `G5_CMD.READ_KEY_MATRIX (0x83)` with `subCmd = layer`
   */
  async _readLayerMatrixUnlocked(layer, { maxRetries = 4, onProgress = null } = {}) {
    const l = Number(layer) & 0x03;
    const fast = Boolean(this.transport?.fastTiming);
    if (this.isWireless) {
      return this.transport.read(W3632_CMD.READ_KEY_MATRIX, HW_MATRIX_BYTE_LENGTH, {
        argByte4: (l << 4) & 0xf0,
        maxRetries,
        maxEmptyRetries: 1,
        timeoutMs: fast ? 40 : 450,
        label: `W24G_READ_KEY_MATRIX [Layer ${l}]`,
        ...(onProgress ? { onProgress } : {}),
      });
    }
    return this.transport.read(G5_CMD.READ_KEY_MATRIX, HW_MATRIX_BYTE_LENGTH, {
      subCmd: l,
      maxRetries: 1,
      verifyCmd: true,
      label: `G5_READ_KEY_MATRIX [Layer ${l}]`,
      ...(onProgress ? { onProgress } : {}),
    });
  }

  /**
   * Reads compiled hardware macros (`0x43` wireless 512B blocks / `0x85` wired G5).
   * Inspects Block 0's directory table (`firstOffset = count * 4`) first so keyboards with
   * empty or compact macros (<512B) finish in a single block read instead of reading all 8 blocks!
   */
  async _readMacrosUnlocked({ maxRetries = 4, onProgress = null } = {}) {
    const fast = Boolean(this.transport?.fastTiming);
    const gapMs = fast ? 0 : 35;
    const pause = () => (gapMs > 0 ? new Promise((r) => setTimeout(r, gapMs)) : Promise.resolve());

    const readBlock = async (blk, totalBlks = 1) => {
      const subProgress = onProgress
        ? ({ sent, total }) => onProgress({
            sent: blk + (total > 0 ? sent / total : 0),
            total: totalBlks,
          })
        : null;
      if (this.isWireless) {
        return this.transport.read(W3632_CMD.READ_MACRO, 512, {
          argByte4: ((blk & 0x07) << 4) & 0xf0,
          maxRetries,
          maxEmptyRetries: 1,
          timeoutMs: fast ? 40 : 450,
          label: `W24G_READ_MACRO_BLOCK [Blk ${blk + 1}]`,
          ...(subProgress ? { onProgress: subProgress } : {}),
        });
      }
      return this.transport.read(G5_CMD.READ_MACRO, 512 * totalBlks, {
        subCmd: 0,
        maxRetries: 1,
        verifyCmd: true,
        label: `G5_READ_MACRO_BUFFER [${512 * totalBlks}B]`,
        ...(onProgress ? { onProgress } : {}),
      });
    };

    const b0 = await readBlock(0, 1);
    if (!b0 || b0.length < 4) return { macros: [], raw: b0, blocksRead: 1 };
    const view = new DataView(b0.buffer, b0.byteOffset, b0.byteLength);
    const firstOffset = view.getUint16(0, true);
    if (
      firstOffset === 0 ||
      firstOffset === 0xffff ||
      firstOffset < 4 ||
      firstOffset > HW_MACRO_MAX_BYTE_LENGTH ||
      firstOffset % 4 !== 0
    ) {
      return { macros: [], raw: b0, blocksRead: 1 };
    }

    const count = Math.min(64, firstOffset / 4);
    let maxEnd = firstOffset;
    for (let i = 0; i < count && i * 4 + 4 <= b0.length; i++) {
      const blkOffset = view.getUint16(i * 4, true);
      const blkLen = view.getUint16(i * 4 + 2, true);
      if (blkLen > 0 && blkOffset >= firstOffset && blkOffset + blkLen <= HW_MACRO_MAX_BYTE_LENGTH) {
        maxEnd = Math.max(maxEnd, blkOffset + blkLen);
      }
    }

    const neededBlocks = Math.min(8, Math.max(1, Math.ceil(maxEnd / 512)));
    let fullBuf = b0;
    if (neededBlocks > 1) {
      if (this.isWireless) {
        fullBuf = new Uint8Array(neededBlocks * 512);
        fullBuf.set(b0, 0);
        for (let blk = 1; blk < neededBlocks; blk++) {
          await pause();
          const nextBlk = await readBlock(blk, neededBlocks);
          fullBuf.set(nextBlk.subarray(0, 512), blk * 512);
        }
      } else {
        fullBuf = await readBlock(0, neededBlocks);
      }
    }

    const macros = decompileMacroBufferG5(fullBuf);
    return { macros, raw: fullBuf, blocksRead: neededBlocks };
  }

  /**
   * Reads a 378-byte planar Custom RGB group (`0x42` wireless / `0x86` wired G5).
   */
  async _readCustomRgbUnlocked(customGroup = 0, { maxRetries = 4, onProgress = null } = {}) {
    const grp = Number(customGroup) % 10;
    const fast = Boolean(this.transport?.fastTiming);
    const buf = this.isWireless
      ? await this.transport.read(W3632_CMD.READ_CUSTOM_RGB, HW_CUSTOM_RGB_BYTE_LENGTH, {
          argByte4: ((grp & 0x0f) << 4) & 0xf0,
          maxRetries,
          maxEmptyRetries: 1,
          timeoutMs: fast ? 40 : 450,
          label: `W24G_READ_CUSTOM_RGB [Grp ${grp}]`,
          ...(onProgress ? { onProgress } : {}),
        })
      : await this.transport.read(G5_CMD.READ_CUSTOM_RGB, HW_CUSTOM_RGB_BYTE_LENGTH, {
          subCmd: grp,
          maxRetries: 1,
          verifyCmd: true,
          label: `G5_READ_CUSTOM_RGB [Grp ${grp}]`,
          ...(onProgress ? { onProgress } : {}),
        });
    const { rgbOrder } = resolveLightingMeta(this.deviceMeta);
    return {
      customGroup: grp,
      customRgb: parsePlanarCustomRgb(buf, rgbOrder),
      raw: buf,
    };
  }

  /**
   * Reads per-mode 7-color RGB palettes (`0x49` wireless / `0x8A` wired G5).
   */
  async _readPalettesUnlocked({ maxRetries = 4, onProgress = null } = {}) {
    const meta = resolveLightingMeta(this.deviceMeta);
    let maxSlot = meta.modeCount;
    if (this.fwType === 2 && Array.isArray(meta.modes)) {
      for (let m = 0; m < meta.modes.length; m++) {
        const hw = Number(meta.modes[m]?.flags?.hw || meta.modes[m]?.hwMode || (m + 1));
        if (hw > maxSlot) maxSlot = hw;
      }
    }
    const byteLen = (maxSlot + 1) * 21;
    const fast = Boolean(this.transport?.fastTiming);
    const buf = this.isWireless
      ? await this.transport.read(W3632_CMD.READ_PALETTE, byteLen, {
          argByte4: 0x00,
          maxRetries,
          maxEmptyRetries: 1,
          timeoutMs: fast ? 40 : 450,
          label: "W24G_READ_MODE_PALETTES",
          ...(onProgress ? { onProgress } : {}),
        })
      : await this.transport.read(G5_CMD.READ_PALETTE, byteLen, {
          subCmd: 0,
          maxRetries: 1,
          verifyCmd: true,
          label: "G5_READ_MODE_PALETTES",
          ...(onProgress ? { onProgress } : {}),
        });
    const modePalettes = parsePaletteBuffer(buf, {
      modes: meta.modes,
      modeCount: meta.modeCount,
      fwType: this.fwType,
      rgbOrder: meta.rgbOrder,
    });
    return { modePalettes, raw: buf };
  }

  /**
   * Reads the keyboard's full live onboard state — all keymap layers (`0..3`), hardware macros,
   * active per-key Custom RGB group, and per-mode 7-color palettes — directly out of flash!
   *
   * Gracefully degrades if an older model/firmware does not implement these readback opcodes,
   * returning `{ supported: false }` without throwing.
   */
  async readHardwareProfile({ layout = null, customGroup = 0 } = {}) {
    return this._enqueue(async () => {
      if (!this.transport || this.transport.mode === "rkkb" || !this.online) {
        return { supported: false, layers: null, macros: null, customRgb: null, modePalettes: null };
      }
      if (layout) this.layout = layout;
      const effLayout = this._getEffectiveLayout();
      const fwType = this.fwType ?? 1;
      const maxLayers = Math.min(4, Math.max(1, this.deviceMeta?.layers?.count ?? 4));
      const fast = Boolean(this.transport.fastTiming);
      const gapMs = fast ? 0 : 40;
      const pause = () => (gapMs > 0 ? new Promise((r) => setTimeout(r, gapMs)) : Promise.resolve());

      const totalSteps = maxLayers + 3; // layers + customRgb + macros + palettes
      const makeStepProgress = (stepIdx, label) => ({ sent, total }) => {
        const frac = total > 0 ? Math.min(1, Math.max(0, sent / total)) : 0;
        const overall = Math.min(1, (stepIdx + frac) / totalSteps);
        this._setSyncState("reading", undefined, {
          op: "profile_read",
          label,
          sent: stepIdx + 1,
          total: totalSteps,
          progress: overall,
          elapsedMs: Math.round(performance.now() - (this._syncStartTime || performance.now())),
        });
      };

      // 1. Keymap layers (0..maxLayers-1). Layer 0 acts as the capability gate.
      let layers = null;
      const rawMatrices = [];
      try {
        const raw0 = await this._readLayerMatrixUnlocked(0, { onProgress: makeStepProgress(0, "keymap") });
        const hasAnyKey = raw0.some((b) => b !== 0);
        if (hasAnyKey) {
          const parsed0 = parseLayerMatrixBuffer(raw0, { layer: 0, layout: effLayout, fwType, fnNotToSet: true });
          this._cachedLayers[0] = new Uint8Array(raw0);
          this._writtenLayers[0] = new Uint8Array(raw0);
          rawMatrices[0] = raw0;
          layers = [parsed0, {}, {}, {}];

          for (let l = 1; l < maxLayers; l++) {
            await pause();
            try {
              const rawL = await this._readLayerMatrixUnlocked(l, { onProgress: makeStepProgress(l, "keymap") });
              this._cachedLayers[l] = new Uint8Array(rawL);
              this._writtenLayers[l] = new Uint8Array(rawL);
              rawMatrices[l] = rawL;
              layers[l] = parseLayerMatrixBuffer(rawL, {
                layer: l,
                layout: effLayout,
                fwType,
                fnNotToSet: true,
                defaultLayerBindings: parsed0,
              });
            } catch {
              // Keep remaining layers usable even if one upper layer fails
            }
          }
        }
      } catch {
        layers = null;
      }

      if (!layers) {
        return { supported: false, layers: null, macros: null, customRgb: null, modePalettes: null };
      }

      // 2. Per-key Custom RGB (`0x42` / `0x86`)
      let customRgb = null;
      await pause();
      try {
        const rgbRes = await this._readCustomRgbUnlocked(customGroup, {
          onProgress: makeStepProgress(maxLayers, "customRgb"),
        });
        customRgb = rgbRes.customRgb;
        this._lastWrittenCustomRgb.set(rgbRes.customGroup, new Uint8Array(rgbRes.raw));
      } catch {
        customRgb = null;
      }

      // 3. Hardware Macros (`0x43` / `0x85`)
      let macros = null;
      let macroBlocksRead = 0;
      await pause();
      try {
        const macRes = await this._readMacrosUnlocked({
          onProgress: makeStepProgress(maxLayers + 1, "macro"),
        });
        macros = macRes.macros;
        macroBlocksRead = macRes.blocksRead;
        this._cachedMacros = macros.slice();
        this._lastWrittenMacro = compileMacroBufferG5(macros);
      } catch {
        macros = null;
      }

      // 4. Per-mode 7-color Palettes (`0x49` / `0x8A`)
      let modePalettes = null;
      await pause();
      try {
        const palRes = await this._readPalettesUnlocked({
          onProgress: makeStepProgress(maxLayers + 2, "palette"),
        });
        if (palRes.modePalettes.some(Boolean)) {
          modePalettes = palRes.modePalettes;
          this._cachedModePalettes = modePalettes.map((p) => (Array.isArray(p) ? p.slice() : null));
        }
      } catch {
        modePalettes = null;
      }

      return {
        supported: true,
        layersRead: rawMatrices.filter(Boolean).length,
        layers,
        rawMatrices,
        macros,
        macroBlocksRead,
        customRgb,
        customGroup: Number(customGroup) % 10,
        modePalettes,
      };
    }, { phase: "reading", op: "profile_read" });
  }

  async _writeLayerMatrixUnlocked(layer, matrix504, label = null) {
    const l = Number(layer) & 0x03;
    if (this.transport && !equalBytes(this._writtenLayers[l], matrix504)) {
      this._writtenLayers[l] = null;
      if (this.transport.mode === "rkkb") {
        if (l > 1) return true; // Fw=0 supports Default and FN1
        const hdr = l === 0 ? RKKB_HEADER.KEY_MATRIX_DEFAULT : RKKB_HEADER.KEY_MATRIX_FN1;
        const pkt = new Uint8Array(2 + HW_MATRIX_BYTE_LENGTH);
        pkt.set(hdr);
        pkt.set(matrix504, 2);
        await this.transport.writePayload(pkt, { label: label || `RKKB_WRITE_KEY_MATRIX_L${l}` });
      } else {
        const cmd = this.isWireless ? W3632_CMD.WRITE_KEY_MATRIX : G5_CMD.WRITE_KEY_MATRIX;
        await this.transport.write(cmd, matrix504, {
          subCmd: l,
          label: label || `${this.isWireless ? "W24G" : "G5"}_WRITE_KEY_MATRIX [Layer ${l}]`,
        });
      }
      this._writtenLayers[l] = new Uint8Array(matrix504);
    }
    this._cachedLayers[l] = new Uint8Array(matrix504);
    return true;
  }

  _queueLayerWrite(layer, update) {
    return this._queueWrite(`layer_${layer}`, { matrix: null, keys: new Map() }, update,
      ({ matrix, keys }) => this._writeLayerChangesUnlocked(layer, matrix, keys), "keymap");
  }

  async _writeLayerChangesUnlocked(layer, matrix, keys) {
    const next = new Uint8Array(matrix ?? this._cachedLayers[layer]);
    const view = new DataView(next.buffer);
    for (const [index, { dword }] of keys) view.setUint32(index * 4, dword, true);
    await this._writeLayerMatrixUnlocked(layer, next);

    // Mirror Fn assignments into the upper layers so releasing Fn cannot lock the layer.
    const fnKeys = layer === 0
      ? [...keys].filter(([, { binding }]) => binding.type === 0x02 && (binding.code1 === 0xfa || binding.code1 === 0xfb))
      : [];
    if (fnKeys.length) {
      const maxLayers = this.fwType === 0 ? 2 : (this.deviceMeta?.layers?.count ?? 4);
      for (let upper = 1; upper < maxLayers; upper++) {
        const upperMatrix = new Uint8Array(this._cachedLayers[upper]);
        const upperView = new DataView(upperMatrix.buffer);
        for (const [index, { dword }] of fnKeys) upperView.setUint32(index * 4, dword, true);
        await this._writeLayerMatrixUnlocked(upper, upperMatrix);
      }
    }

    const urlKey = [...keys.values()].reverse().find(({ binding }) => binding.type === 0x0b && binding.url);
    if (urlKey && this.transport && this.transport.mode !== "rkkb") {
      const url = String(urlKey.binding.url).slice(0, 80);
      if (url !== this._lastWrittenUrl) {
        const cmd = this.isWireless ? W3632_CMD.WRITE_OPEN_URL : G5_CMD.WRITE_OPEN_URL;
        this._lastWrittenUrl = null;
        await this.transport.write(cmd, new TextEncoder().encode(url), { subCmd: 0 });
        this._lastWrittenUrl = url;
      }
    }
    return true;
  }

  /** Updates one key in the cached layer while preserving the other matrix entries. */
  async writeKeyBinding(payload) {
    const layer = Number(payload?.layer ?? 0) & 0x03;
    const keyDef = this._getEffectiveLayout().keys[payload?.slotIndex ?? 0];
    const mIdx = Number(payload?.matrixIndex ??
      (layer === 1 ? keyDef?.fn1MatrixIndex : layer === 2 ? keyDef?.fn2MatrixIndex : null) ??
      keyDef?.matrixIndex ?? 0);
    if (!Number.isInteger(mIdx) || mIdx < 0 || mIdx >= HW_MATRIX_KEY_COUNT) {
      throw new Error(`Invalid matrixIndex: ${mIdx}`);
    }
    const binding = { ...(payload?.binding ?? {
      type: payload?.type ?? 0,
      code1: payload?.code1 ?? 0,
      code2: payload?.code2 ?? 0,
    }) };
    const dword = encodeBindingToHwDword(binding, this.fwType);
    await this._queueLayerWrite(layer, (pending) => {
      // Preserve the order when an edit replaces a prior edit to the same key.
      pending.keys.delete(mIdx);
      pending.keys.set(mIdx, { binding, dword });
      return pending;
    });
    return { layer, matrixIndex: mIdx, hwDword: dword };
  }

  async setKey(layer, slotIndex, binding, matrixIndex = null) {
    return this.writeKeyBinding({ layer, slotIndex, matrixIndex, binding });
  }

  /** Compiles a full layer from slot bindings or snapshots the supplied 504-byte matrix. */
  async writeKeymap(layer, layerMapOrBytes, { defaultLayerMap = null, layout = null } = {}) {
    if (layout) this.layout = layout;
    const l = Number(layer) & 0x03;
    const matrix = layerMapOrBytes instanceof Uint8Array && layerMapOrBytes.length === HW_MATRIX_BYTE_LENGTH
      ? new Uint8Array(layerMapOrBytes)
      : buildLayerMatrixBuffer({
          layer: l,
          layerBindings: layerMapOrBytes || {},
          defaultLayerBindings: defaultLayerMap,
          layout: this._getEffectiveLayout(),
          fwType: this.fwType,
          fnNotToSet: true,
        });
    return this._queueLayerWrite(l, () => ({ matrix, keys: new Map() }));
  }

  _queueConfigChange(change) {
    return this._queueWrite("config128", [], (pending) => {
      const previous = pending.at(-1)?.lighting;
      const lighting = change.lighting;
      // Slider updates for one selection can replace fields in place. Keep mode and
      // color transitions in order because they can target different config bytes.
      if (previous && lighting && LIGHTING_SELECTION_FIELDS.every((key) => previous[key] === lighting[key]) &&
          (previous.color === lighting.color || (lighting.colorHex && previous.color && lighting.color))) {
        for (const [key, value] of Object.entries(lighting)) {
          if (value != null) previous[key] = value;
        }
      } else {
        pending.push(change);
      }
      return pending;
    }, (changes) => this._writeConfigChangesUnlocked(changes),
    (changes) => changes.some(({ lighting }) => lighting) ? "lighting" : "settings");
  }

  /** Updates only the supplied lighting fields and uploads a palette for a changed single color. */
  async setLighting(params = {}) {
    return this._queueConfigChange({ lighting: { ...params } });
  }

  async _writeConfigChangesUnlocked(changes) {
    if (this.transport?.mode === "rkkb") {
      const lighting = { ...this._cachedLighting };
      const settings = { ...this._cachedSettings };
      for (const change of changes) {
        Object.assign(lighting, change.lighting);
        Object.assign(settings, change.settings);
        if (change.lighting && change.lighting.zeroIndex == null &&
            (change.lighting.modeId ?? change.lighting.mode) != null) delete lighting.zeroIndex;
      }
      return this._writeRkkbConfigUnlocked(lighting, settings);
    }

    let cfg = await this._readConfig128Unlocked();
    if (!hasValidConfig128Signature(cfg)) throw new Error("INVALID_CONFIG_SIGNATURE");
    const previousMode = parseConfig128(cfg, this.fwType, this.deviceMeta).lighting;
    const meta = resolveLightingMeta(this.deviceMeta);
    let palette = this._pendingPalette;
    let customRgb = null;
    let active = previousMode;
    let hasLighting = false;
    for (const { lighting, settings, customGroup, modeConfigs } of changes) {
      cfg = buildConfig128({
        baseCfg: cfg, fwType: this.fwType, lighting, settings, customGroup, modeConfigs, deviceMeta: this.deviceMeta,
      });
      if (!lighting) continue;
      hasLighting = true;

      const previousGroup = active.customGroup;
      active = parseConfig128(cfg, this.fwType, this.deviceMeta).lighting;
      if (active.isCustom && !active.isOff) {
        if (previousGroup !== active.customGroup) customRgb = null;
        if (lighting.customRgb != null) customRgb = lighting.customRgb;
      } else {
        customRgb = null;
      }

      const color = lighting.colorHex || lighting.color;
      const colorCount = meta.modes[active.zeroIndex]?.flags?.colorCount ?? 1;
      const usesPalette = !active.rainbow && !active.isCustom && !active.isOff && colorCount > 0;
      if (!usesPalette || palette?.zeroIndex !== active.zeroIndex) palette = null;
      if (usesPalette && color) {
        const normalizedHex = rgbToHex(...hexToRgb(color));
        palette = this._writtenModeColors.get(active.zeroIndex) === normalizedHex
          ? null
          : { zeroIndex: active.zeroIndex, normalizedHex };
      }
    }

    if (palette && hasLighting) {
      cfg = buildConfig128({
        baseCfg: cfg, fwType: this.fwType, deviceMeta: this.deviceMeta,
        lighting: { rainbow: false, colorSlot: 0 },
      });
    }
    await this._writeConfig128Unlocked(cfg, null, { force: Boolean(palette && hasLighting && this.transport) });
    this._pendingPalette = palette;
    if (palette && hasLighting && this.transport) {
      await this._writePaletteColorUnlocked(palette);
      this._pendingPalette = null;
    }
    if (customRgb != null) {
      const group = Number(active.customGroup ?? 0) % 10;
      const buf = buildCustomRgbBuffer(customRgb, { fwType: this.fwType, rgbOrder: meta.rgbOrder, customGroup: group });
      await this._writeCustomRgbUnlocked(group, buf, null, { force: !previousMode.isCustom });
    }
    return cfg;
  }

  async _writePaletteColorUnlocked({ zeroIndex, normalizedHex }) {
    if (this._writtenModeColors.get(zeroIndex) === normalizedHex) return;

    const meta = resolveLightingMeta(this.deviceMeta);
    const modePalettes = Array.isArray(this._cachedModePalettes)
      ? this._cachedModePalettes.map((p) => (Array.isArray(p) ? p.slice() : null))
      : [];
    for (const [index, color] of this._writtenModeColors) {
      const base = Array.isArray(modePalettes[index]) ? modePalettes[index].slice() : DEFAULT_MODE_PALETTE_7.slice();
      base[0] = color;
      modePalettes[index] = base;
    }
    const buf = buildPaletteBuffer({
      modes: meta.modes,
      modeCount: meta.modeCount,
      modePalettes,
      activeZeroIndex: zeroIndex,
      activeColorHex: normalizedHex,
      rainbow: false,
      fwType: this.fwType,
      rgbOrder: meta.rgbOrder,
    });
    const cmd = this.isWireless ? W3632_CMD.WRITE_PALETTE : G5_CMD.WRITE_PALETTE;
    try {
      await this.transport.write(cmd, buf, { subCmd: 0 });
    } catch (error) {
      this._writtenModeColors.delete(zeroIndex);
      throw error;
    }
    this._writtenModeColors.set(zeroIndex, normalizedHex);
  }

  async writeLighting(params) {
    return this.setLighting(params);
  }

  async applyLighting(params) {
    return this.setLighting(params);
  }

  /**
   * Encodes and writes Per-Key Custom RGB (`cmd 0x06` wired / `cmd 0x02` wireless, **378-byte PLANAR**
   * `[G[126], R[126], B[126]]` on KZZI K68 `0108`; `[0x03, 0x7E, ...]` 381B interleaved on `Fw=0`).
   */
  async writeCustomRgb(entriesOrMap, options = {}) {
    const dm = options.deviceMeta || this.deviceMeta;
    const rgbOrder = options.rgbOrder || dm?.lighting?.rgbOrder || K68_RGB_ORDER;
    const customGroup = Number(options.groupIndex ?? options.customGroup ?? 0) % 10;
    const buf = buildCustomRgbBuffer(entriesOrMap, { fwType: this.fwType, rgbOrder, customGroup });
    await this._queueWrite("customRgb", new Map(), (groups) => groups.set(customGroup, buf), async (groups) => {
      for (const [group, payload] of groups) await this._writeCustomRgbUnlocked(group, payload);
    });
    return buf;
  }

  async _writeCustomRgbUnlocked(group, buf, label = null, { force = false } = {}) {
    if (!this.transport || (!force && equalBytes(this._lastWrittenCustomRgb.get(group), buf))) return;
    this._lastWrittenCustomRgb.delete(group);
    if (this.transport.mode === "rkkb") {
      await this.transport.writePayload(buf, { label: label || "RKKB_WRITE_CUSTOM_RGB_381B" });
    } else {
      const cmd = this.isWireless ? W3632_CMD.WRITE_CUSTOM_RGB : G5_CMD.WRITE_CUSTOM_RGB;
      await this.transport.write(cmd, buf, { subCmd: group, label });
    }
    this._lastWrittenCustomRgb.set(group, new Uint8Array(buf));
  }

  async setCustomRgb(entriesOrMap, options) {
    return this.writeCustomRgb(entriesOrMap, options);
  }

  async uploadCustomLed(entriesOrMap, options) {
    return this.writeCustomRgb(entriesOrMap, options);
  }

  /**
   * Compiles and writes hardware macros (`cmd 0x05` wired / `cmd 0x03` wireless 512B blocks / `Fw=0` 1922B).
   * Accepts `(macroIndex, macro)` or `(macro, macroIndex)` or `(macrosArray)`!
   */
  async writeMacro(arg1, arg2 = 0) {
    return this._queueWrite("macro", { macros: null, edits: new Map() }, (pending) => {
      if (Array.isArray(arg1)) return { macros: arg1.slice(), edits: new Map() };
      if (typeof arg1 === "number") pending.edits.set(Math.max(0, arg1), arg2);
      else if (arg1 && typeof arg1 === "object") pending.edits.set(Math.max(0, Number(arg2) || 0), arg1);
      return pending;
    }, ({ macros, edits }) => {
      const next = (macros ?? this._cachedMacros).slice();
      for (const [index, macro] of edits) next[index] = macro;
      return this._writeMacrosUnlocked(next);
    });
  }

  async _writeMacrosUnlocked(macros) {
    this._cachedMacros = macros;
    const dense = macros.filter(Boolean);
    const rkkb = this.transport?.mode === "rkkb";
    const buf = rkkb ? compileMacroBufferRkkb(dense) : compileMacroBufferG5(dense);
    if (!this.transport || equalBytes(this._lastWrittenMacro, buf)) return buf;
    this._lastWrittenMacro = null;
    if (rkkb) {
      await this.transport.writePayload(buf, { label: "RKKB_WRITE_MACRO_1922B" });
    } else {
      const cmd = this.isWireless ? W3632_CMD.WRITE_MACRO : G5_CMD.WRITE_MACRO;
      await this.transport.write(cmd, buf, { subCmd: 0 });
    }
    this._lastWrittenMacro = new Uint8Array(buf);
    return buf;
  }

  async uploadMacro(arg1, arg2) {
    return this.writeMacro(arg1, arg2);
  }

  async setMacro(arg1, arg2) {
    return this.writeMacro(arg1, arg2);
  }

  /**
   * Updates Global Settings (wireless sleep timer `cfg[24]`, Tap layer enable/delay `cfg[22]`,
   * debounce `cfg[3]` when `KB.ini` defines `DebounceHW`, Auto-OS `cfg[47]` on screen models)
   * via Read-Modify-Write on the 128-byte config block (`cmd 0x04`).
   */
  async writeSettings(settings = {}) {
    return this._queueConfigChange({ settings: { ...settings } });
  }

  /**
   * Reads a fresh 128-byte hardware config snapshot (for diagnostics or learned flag checks).
   */
  async readConfig128Raw() {
    return this._enqueue(async () => {
      if (!this.transport || this.transport.mode === "rkkb") return null;
      const cfg = await this._readConfig128Unlocked({ force: true });
      return hasValidConfig128Signature(cfg) ? new Uint8Array(cfg) : null;
    }, { phase: "reading" });
  }

  /**
   * Safely patches a single byte in the 128-byte hardware config via verified Read-Modify-Write.
   */
  async patchConfig128Byte(index, value, label = null) {
    return this._enqueue(async () => {
      if (!this.transport || this.transport.mode === "rkkb") return false;
      const idx = Number(index);
      if (!Number.isInteger(idx) || idx < 0 || idx >= 126) return false;
      const cfg = await this._readConfig128Unlocked({ force: true });
      if (!hasValidConfig128Signature(cfg)) return false;
      const next = new Uint8Array(cfg);
      if (next[idx] === (value & 0xff)) return true;
      next[idx] = value & 0xff;
      await this._writeConfig128Unlocked(next, label, { force: true });
      return true;
    }, { phase: "writing", op: "settings" });
  }

  /**
   * Safe read-only diagnostic probe for undocumented keymap/macro/RGB/palette read-back opcodes:
   *  - Wireless 2.4G: `0x41` (Keymap L0 + argByte4 0x10/0x01 layer-addressing check), `0x42` (Custom RGB),
   *                   `0x43` (Macro B0 & B1), `0x49` (Palette)
   *  - Wired G5:      `0x83` (Keymap L0/L1), `0x86` (Custom RGB), `0x85` (Macro), `0x8A` (Palette)
   * Performs zero writes, heals 2.4G RF packet drops across retries, and decodes sample matrix entries.
   */
  async probeExperimentalReadback() {
    return this._enqueue(async () => {
      if (!this.transport || this.transport.mode === "rkkb") {
        return { transport: this.transport?.mode || "none", keymap: null, macro: null };
      }
      const isW = this.isWireless;
      const fast = Boolean(this.transport.fastTiming);
      const timeoutMs = fast ? 30 : 450;
      const gapMs = fast ? 0 : 50;
      const layout = this._getEffectiveLayout();
      const fwType = this.fwType ?? 1;
      const pause = () => (gapMs > 0 ? new Promise((r) => setTimeout(r, gapMs)) : Promise.resolve());

      const runOne = async ({ cmd, len, argDesc, opts, kind, baseBuf = null }) => {
        const cmdHex = `0x${cmd.toString(16).toUpperCase().padStart(2, "0")}`;
        try {
          const rx = await this.transport.read(cmd, len, opts);
          let nonZeroCount = 0;
          let ffCount = 0;
          for (let i = 0; i < rx.length; i++) {
            if (rx[i] !== 0) nonZeroCount++;
            if (rx[i] === 0xff) ffCount++;
          }
          const sampleHex = Array.from(rx.subarray(0, 16), (b) => b.toString(16).padStart(2, "0").toUpperCase()).join(" ");
          const meta = rx._meta || {};
          const entry = {
            cmdHex,
            argDesc,
            supported: nonZeroCount > 0,
            bytesLen: rx.length,
            nonZeroCount,
            ffCount,
            totalPkts: meta.totalPkts ?? null,
            rxSubCmd: meta.subCmd ?? null,
            attempts: meta.attempts ?? 1,
            sampleHex,
            error: null,
          };
          if (kind === "matrix") {
            Object.assign(entry, summarizeProbeMatrix(rx, layout, fwType, baseBuf));
          } else if (kind === "macro") {
            const parsed = decompileMacroBufferG5(rx);
            entry.macroCount = parsed.length;
            entry.macroNames = parsed.slice(0, 4).map((m) => m.name);
            if (baseBuf) {
              entry.sameAsBase = equalBytes(rx, baseBuf);
            }
          }
          return { entry, raw: rx };
        } catch (err) {
          return {
            entry: {
              cmdHex,
              argDesc,
              supported: false,
              bytesLen: 0,
              nonZeroCount: 0,
              ffCount: 0,
              totalPkts: null,
              rxSubCmd: null,
              attempts: 0,
              sampleHex: "",
              error: err?.message || String(err),
            },
            raw: null,
          };
        }
      };

      const results = { transport: isW ? "24g" : "usb" };
      const wOpts = (label, argByte4 = 0x00, reqByte5 = 0x00) => ({
        argByte4,
        reqByte5,
        maxRetries: 4,
        maxEmptyRetries: 1,
        timeoutMs,
        label,
      });
      const g5Opts = (label, subCmd = 0x00) => ({
        subCmd,
        maxRetries: 0,
        verifyCmd: true,
        label,
      });

      if (isW) {
        const l0 = await runOne({
          cmd: 0x41,
          len: HW_MATRIX_BYTE_LENGTH,
          argDesc: "arg=0x00",
          opts: wOpts("PROBE_W24G_KEYMAP_L0_0x41", 0x00),
          kind: "matrix",
        });
        results.keymap = l0.entry;

        await pause();
        const l1Hi = await runOne({
          cmd: 0x41,
          len: HW_MATRIX_BYTE_LENGTH,
          argDesc: "arg=0x10",
          opts: wOpts("PROBE_W24G_KEYMAP_HI_0x41", 0x10),
          kind: "matrix",
          baseBuf: l0.raw,
        });
        results.keymapHi = l1Hi.entry;

        await pause();
        const l1Lo = await runOne({
          cmd: 0x41,
          len: HW_MATRIX_BYTE_LENGTH,
          argDesc: "arg=0x01",
          opts: wOpts("PROBE_W24G_KEYMAP_LO_0x41", 0x01),
          kind: "matrix",
          baseBuf: l0.raw,
        });
        results.keymapLo = l1Lo.entry;

        if (l0.raw && l1Hi.entry.sameAsBase && l1Lo.entry.sameAsBase) {
          await pause();
          const l1B5 = await runOne({
            cmd: 0x41,
            len: HW_MATRIX_BYTE_LENGTH,
            argDesc: "b5=0x01",
            opts: wOpts("PROBE_W24G_KEYMAP_B5_0x41", 0x00, 0x01),
            kind: "matrix",
            baseBuf: l0.raw,
          });
          results.keymapB5 = l1B5.entry;
        }

        await pause();
        const rgb = await runOne({
          cmd: 0x42,
          len: HW_CUSTOM_RGB_BYTE_LENGTH,
          argDesc: "arg=0x00",
          opts: wOpts("PROBE_W24G_CUSTOM_RGB_0x42", 0x00),
          kind: "raw",
        });
        results.customRgb = rgb.entry;

        await pause();
        const m0 = await runOne({
          cmd: 0x43,
          len: 512,
          argDesc: "arg=0x00",
          opts: wOpts("PROBE_W24G_MACRO_B0_0x43", 0x00),
          kind: "macro",
        });
        results.macro = m0.entry;

        if (m0.raw) {
          await pause();
          const m1 = await runOne({
            cmd: 0x43,
            len: 512,
            argDesc: "arg=0x10",
            opts: wOpts("PROBE_W24G_MACRO_B1_0x43", 0x10),
            kind: "macro",
            baseBuf: m0.raw,
          });
          results.macroB1 = m1.entry;
        }

        await pause();
        const pal = await runOne({
          cmd: 0x49,
          len: 420,
          argDesc: "arg=0x00",
          opts: wOpts("PROBE_W24G_PALETTE_0x49", 0x00),
          kind: "raw",
        });
        results.palette = pal.entry;
      } else {
        const l0 = await runOne({
          cmd: 0x83,
          len: HW_MATRIX_BYTE_LENGTH,
          argDesc: "sub=0",
          opts: g5Opts("PROBE_G5_KEYMAP_L0_0x83", 0x00),
          kind: "matrix",
        });
        results.keymap = l0.entry;

        const l1 = await runOne({
          cmd: 0x83,
          len: HW_MATRIX_BYTE_LENGTH,
          argDesc: "sub=1",
          opts: g5Opts("PROBE_G5_KEYMAP_L1_0x83", 0x01),
          kind: "matrix",
          baseBuf: l0.raw,
        });
        results.keymapHi = l1.entry;

        const rgb = await runOne({
          cmd: 0x86,
          len: HW_CUSTOM_RGB_BYTE_LENGTH,
          argDesc: "sub=0",
          opts: g5Opts("PROBE_G5_CUSTOM_RGB_0x86", 0x00),
          kind: "raw",
        });
        results.customRgb = rgb.entry;

        const m0 = await runOne({
          cmd: 0x85,
          len: 512,
          argDesc: "sub=0",
          opts: g5Opts("PROBE_G5_MACRO_0x85", 0x00),
          kind: "macro",
        });
        results.macro = m0.entry;

        const pal = await runOne({
          cmd: 0x8a,
          len: 420,
          argDesc: "sub=0",
          opts: g5Opts("PROBE_G5_PALETTE_0x8A", 0x00),
          kind: "raw",
        });
        results.palette = pal.entry;
      }

      return results;
    }, { phase: "reading" });
  }

  async setGlobalSettings(settings) {
    return this.writeSettings(settings);
  }

  async applySettings(settings) {
    return this.writeSettings(settings);
  }

  /**
   * Streams a single Real-Time / Music Rhythm RGB frame (`cmd 0x08` 378B interleaved wired,
   * or `cmd 0x88` RLE color-grouped fire-and-forget wireless).
   */
  async writeRealtimeRgb(rgbMapOrEntries) {
    return this._enqueue(async () => {
      if (!this.transport || this.transport.mode === "rkkb") return false;
      const rgbOrder = this.deviceMeta?.lighting?.musicRgbOrder || this.deviceMeta?.lighting?.rgbOrder || K68_RGB_ORDER;
      const { subCmd, payload } = buildRealtimeRgbPayload(rgbMapOrEntries, {
        isWireless: this.isWireless,
        rgbOrder,
      });
      const cmd = this.isWireless ? W3632_CMD.WRITE_REALTIME_RGB : G5_CMD.WRITE_REALTIME_RGB;
      return this.transport.write(cmd, payload, { subCmd });
    });
  }

  /**
   * Exits Real-Time / Music Rhythm mode (`TurnOffReal` @ `0x4109f0` / `0x40e8c0`):
   * reads 128B config (`0x84`/`0x44`), clears `cfg[9] = 0x00`, and writes `0x04`.
   */
  async turnOffRealtimeRgb() {
    return this._enqueue(async () => {
      if (!this.transport || this.transport.mode === "rkkb") return false;
      const cfg = await this._readConfig128Unlocked({ force: true });
      if (!hasValidConfig128Signature(cfg)) throw new Error("INVALID_CONFIG_SIGNATURE");
      cfg[9] = 0x00;
      return this._writeConfig128Unlocked(cfg, `${this.isWireless ? "W24G" : "G5"}_EXIT_REALTIME_MODE`, { force: true });
    }, { phase: "writing", op: "lighting" });
  }

  /**
   * Uploads the 14-byte Screen System Parameter packet (`cmd 0x0B` @ `0x4103c0` / `0x40e190`)
   * for screen keyboards (`[vol, cpu%, mem%, yearLo, yearHi, month, day, hour, min, sec, dow, 0, 0, 0]`).
   */
  async writeScreenSysParam({ volume = 50, cpu = 10, memory = 40, date = new Date() } = {}) {
    return this._enqueue(async () => {
      if (!this.transport || this.transport.mode === "rkkb") return false;
      const d = date instanceof Date ? date : new Date();
      const yr = d.getFullYear();
      const pkt = Uint8Array.from([
        volume & 0xff,
        cpu & 0xff,
        memory & 0xff,
        yr & 0xff,
        (yr >>> 8) & 0xff,
        (d.getMonth() + 1) & 0xff,
        d.getDate() & 0xff,
        d.getHours() & 0xff,
        d.getMinutes() & 0xff,
        d.getSeconds() & 0xff,
        d.getDay() & 0xff,
        0x00,
        0x00,
        0x00,
      ]);
      const cmd = this.isWireless ? W3632_CMD.WRITE_SCREEN_PARAM : G5_CMD.WRITE_SCREEN_PARAM;
      return this.transport.write(cmd, pkt, { subCmd: 0 });
    });
  }

  /**
   * Synchronizes an entire profile (Macros, all 4 Keymap Layers Default/FN1/FN2/Tap,
   * 128B LED + Global Settings, 7-Color Palettes, and Per-Key Custom RGB) to hardware!
   */
  async applyProfile(fullState = {}) {
    return this._enqueue(async () => {
      if (fullState.device) {
        if (this.deviceMeta?.id !== fullState.device.id) this._invalidateDeviceCaches();
        this.deviceMeta = fullState.device;
        this.fwType = fullState.device.fwType ?? this.fwType;
      }
      if (fullState.layout) this.layout = fullState.layout;

      if (Array.isArray(fullState.macros) && fullState.macros.length > 0) {
        await this._writeMacrosUnlocked(fullState.macros.slice());
      }

      const layers = fullState.layers || [];
      const layout = this._getEffectiveLayout();
      const maxLayers = this.fwType === 0 ? 2 : (this.deviceMeta?.layers?.count ?? 4);
      for (let l = 0; l < maxLayers; l++) {
        const matrix504 = buildLayerMatrixBuffer({
          layer: l,
          layerBindings: layers[l] || {},
          defaultLayerBindings: layers[0] || {},
          layout,
          fwType: this.fwType,
          fnNotToSet: true,
        });
        await this._writeLayerMatrixUnlocked(l, matrix504);
      }

      const customGroup = fullState.lighting?.customGroup ?? 0;
      if (fullState.customRgb) {
        const { rgbOrder } = resolveLightingMeta(this.deviceMeta);
        const buf = buildCustomRgbBuffer(fullState.customRgb, { fwType: this.fwType, rgbOrder, customGroup });
        await this._writeCustomRgbUnlocked(customGroup, buf);
      }

      const mode = fullState.modeDef;
      const lighting = fullState.lighting && {
        ...fullState.lighting,
        zeroIndex: mode?.zeroIndex ?? fullState.lighting.zeroIndex,
        hwMode: mode?.hwMode ?? fullState.lighting.hwMode,
        isCustom: mode?.isCustom ?? fullState.lighting.isCustom,
        isOff: mode?.isOff ?? fullState.lighting.isOff,
        colorChanged: true,
      };
      if (lighting || fullState.settings || fullState.modeConfigs) {
        await this._writeConfigChangesUnlocked([{
          lighting, settings: fullState.settings, customGroup, modeConfigs: fullState.modeConfigs,
        }]);
      }
      return true;
    }, { phase: "writing", op: "keymap" });
  }

  async writeFullProfile(fullState) {
    return this.applyProfile(fullState);
  }

  async syncAll(fullState) {
    return this.applyProfile(fullState);
  }

  /**
   * Restores factory defaults (`CDevG5KB::ApplySetting` `flag & 0x10` @ `0x412055`):
   *  - When `KB.ini` `CmdReset = 1`: sends hardware reset opcode `0x11` (wired) / `0x06` (wireless, no ACK).
   *  - When `CmdReset = 0` (such as **KZZI K68 `0108`**!): performs software factory restore —
   *    clears macros and custom RGB, restores the `KB.ini` layer matrices and 7-color palettes,
   *    and writes the default settings and lighting (`DefLedIndex=10`) to config128.
   */
  async factoryReset() {
    return this._enqueue(async () => {
      this._seedDefaultLayerMatrices();
      const meta = resolveLightingMeta(this.deviceMeta);

      if (this.deviceMeta?.features?.cmdReset && this.transport && this.transport.mode !== "rkkb") {
        const rstCmd = this.isWireless ? W3632_CMD.FACTORY_RESET : G5_CMD.FACTORY_RESET;
        this._invalidateDeviceCaches();
        this._cachedMacros = [];
        await this.transport.write(rstCmd, new Uint8Array([0x00]), {
          subCmd: 0,
          label: `${this.isWireless ? "W24G" : "G5"}_FACTORY_RESET`,
        });
        return true;
      }

      // Each software reset must send the defaults even if the last write matched them.
      this._writtenLayers = [null, null, null, null];
      this._lastWrittenCustomRgb = new Map();
      this._lastWrittenMacro = null;
      this._writtenModeColors.clear();
      this._pendingPalette = null;
      this._lastWrittenRkkbLed = null;
      await this._writeMacrosUnlocked([]);

      const maxLayers = this.fwType === 0 ? 2 : (this.deviceMeta?.layers?.count ?? 4);
      for (let l = 0; l < maxLayers; l++) {
        await this._writeLayerMatrixUnlocked(
          l,
          this._cachedLayers[l],
          `${this.isWireless ? "W24G" : "G5"}_RESTORE_DEFAULT_MATRIX [Layer ${l}]`
        );
      }

      if (this.transport && this.transport.mode !== "rkkb") {
        const palBuf = buildPaletteBuffer({
          modes: meta.modes,
          modeCount: meta.modeCount,
          fwType: this.fwType,
          rgbOrder: meta.rgbOrder,
        });
        const palCmd = this.isWireless ? W3632_CMD.WRITE_PALETTE : G5_CMD.WRITE_PALETTE;
        await this.transport.write(palCmd, palBuf, {
          subCmd: 0,
          label: `${this.isWireless ? "W24G" : "G5"}_RESTORE_DEFAULT_PALETTES`,
        });
      }

      const rgbBuf = buildCustomRgbBuffer([], { fwType: this.fwType, rgbOrder: meta.rgbOrder, customGroup: 0 });
      await this._writeCustomRgbUnlocked(0, rgbBuf,
        this.transport?.mode === "rkkb" ? null : `${this.isWireless ? "W24G" : "G5"}_RESTORE_CUSTOM_RGB`, { force: true });

      const baseCfg = await this._readConfig128Unlocked();
      const resetCfg = buildConfig128({
        baseCfg,
        fwType: this.fwType,
        lighting: {
          zeroIndex: meta.defLedIndex, // 10 (`随波逐流`) on K68
          modeId: meta.defLedIndex + 1,
          brightness: meta.defBri,     // 4
          speed: meta.speedDefault,
          direction: 0,
          rainbow: true,
        },
        settings: {
          sleepMinutes: 5,
          tapEnabled: false,
          tapDelay: 20,
        },
        customGroup: 0,
        deviceMeta: this.deviceMeta,
      });
      if (this.transport?.mode === "rkkb") {
        await this._writeRkkbConfigUnlocked({ modeId: meta.defLedIndex + 1, brightness: meta.defBri }, { sleepMinutes: 5 });
      } else {
        await this._writeConfig128Unlocked(
          resetCfg,
          `${this.isWireless ? "W24G" : "G5"}_RESTORE_DEFAULT_CONFIG_128B`,
          { force: true }
        );
      }
      if (this.isVirtual && this.virtualDevice) {
        this.virtualDevice.config128.set(resetCfg);
      }
      return true;
    }, { phase: "writing", op: "reset" });
  }

  async resetDevice() {
    return this.factoryReset();
  }

  async restoreDefaults() {
    return this.factoryReset();
  }
}
