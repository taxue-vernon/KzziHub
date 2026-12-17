/**
 * KZZI RGB Keyboard (M HUB Web) — `.dct` (`pro.dct`, `curid.dct`, `mac.dct`) & `.dse` (`effect.dse`) Binary Codec
 *
 * Verified byte-for-byte against:
 *  - `DeviceDriver.exe` `LoadProfile` / `SaveProfile` @ `0x45e440..0x45e860`
 *  - `LoadEffect` / `SaveEffect` @ `0x45d660..0x45daff`
 *  - `LoadMacro` / `SaveMacro` @ `0x45db00..0x45df52`
 *  - Saved profile files in `%LOCALAPPDATA%\KZZIRGB\0108\` (`pro.dct`, `curid.dct`, `effect.dse`)
 */

import { DCT_CONSTANTS, DEFAULT_MODE_PALETTE_7, VK_TO_HID } from "./constants.js";
import {
  decodeDctSlotToBinding,
  encodeBindingToDctSlot,
  stripLegacyFnCtrlToggle,
} from "./actions.js";
import {
  colorRefToHex,
  hexToColorRef,
  dctIndexToSleepMinutes,
  sleepMinutesToDctIndex,
} from "./lighting.js";

function readUtf16LeString(bytes, offset, byteLen) {
  let out = "";
  const end = Math.min(bytes.length, offset + byteLen);
  for (let i = offset; i + 1 < end; i += 2) {
    const ch = bytes[i] | (bytes[i + 1] << 8);
    if (ch === 0) break;
    out += String.fromCharCode(ch);
  }
  return out;
}

function writeUtf16LeString(bytes, offset, maxByteLen, str) {
  const s = String(str || "");
  const maxChars = Math.max(0, Math.floor(maxByteLen / 2) - 1);
  for (let i = 0; i < maxByteLen && offset + i < bytes.length; i++) {
    bytes[offset + i] = 0;
  }
  for (let i = 0; i < Math.min(s.length, maxChars); i++) {
    const code = s.charCodeAt(i);
    bytes[offset + i * 2] = code & 0xff;
    bytes[offset + i * 2 + 1] = (code >>> 8) & 0xff;
  }
}

function readAsciiOrUtf16Url(bytes, offset, maxLen = 82) {
  const end = Math.min(bytes.length, offset + maxLen);
  // Check if UTF-16LE (ASCII char followed by 0x00)
  if (offset + 3 < end && bytes[offset] >= 0x20 && bytes[offset + 1] === 0x00 && bytes[offset + 2] >= 0x20) {
    return readUtf16LeString(bytes, offset, maxLen);
  }
  let out = "";
  for (let i = offset; i < end; i++) {
    if (bytes[i] === 0) break;
    out += String.fromCharCode(bytes[i]);
  }
  return out;
}

function getFactoryBindingForSlot(keyDef, layerIdx) {
  if (!keyDef) return null;
  if (layerIdx === 0) {
    return keyDef.defaultAction || { type: 0x02, code1: keyDef.vkCode || 0, code2: 0 };
  }
  if (layerIdx === 1) {
    return keyDef.fn1Action || null;
  }
  if (layerIdx === 2) {
    return keyDef.fn2Action || null;
  }
  return null; // Layer 3 (Tap) has no factory binding
}

function bindingsEqual(a, b) {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return (
    (Number(a.type) & 0xff) === (Number(b.type) & 0xff) &&
    (Number(a.code1) & 0xff) === (Number(b.code1) & 0xff) &&
    (Number(a.code2) >>> 0) === (Number(b.code2) >>> 0)
  );
}

function parseLedModeStruct36(bytes, offset) {
  const view = new DataView(bytes.buffer, bytes.byteOffset + offset, 36);
  const speed = bytes[offset] || 3;
  const brightness = bytes[offset + 1] ?? 4;
  const direction = bytes[offset + 2] ?? 0;
  const colorSlot = Math.min(6, bytes[offset + 3] ?? 0);
  const palette = [];
  for (let c = 0; c < 7; c++) {
    palette.push(colorRefToHex(view.getUint32(4 + c * 4, true)));
  }
  // Verified @ `0x411d85..0x411d8d`: `modeStruct[+0x20] != 0` -> `0x07` (Rainbow/Random color);
  // `modeStruct[+0x20] == 0` -> single palette color `colorSlot` (`0..6`)!
  const rainbow = bytes[offset + 0x20] !== 0;
  return {
    speed,
    brightness,
    direction,
    colorSlot,
    palette,
    isSingleColor: !rainbow,
    rainbow,
    colorHex: palette[colorSlot] || palette[0] || "#00e0ff",
  };
}

function writeLedModeStruct36(bytes, offset, modeCfg = {}) {
  const view = new DataView(bytes.buffer, bytes.byteOffset + offset, 36);
  bytes[offset] = Math.max(1, Math.min(5, Number(modeCfg.speed ?? 3))) & 0xff;
  bytes[offset + 1] = Math.max(0, Math.min(5, Number(modeCfg.brightness ?? 4))) & 0xff;
  bytes[offset + 2] = Number(modeCfg.direction ?? 0) & 0xff;
  const colorSlot = Math.max(0, Math.min(6, Number(modeCfg.colorSlot ?? 0)));
  bytes[offset + 3] = colorSlot;

  const palette =
    Array.isArray(modeCfg.palette) && modeCfg.palette.length >= 7
      ? modeCfg.palette
      : DEFAULT_MODE_PALETTE_7;
  for (let c = 0; c < 7; c++) {
    let hex = palette[c] || DEFAULT_MODE_PALETTE_7[c];
    if (c === colorSlot && modeCfg.colorHex && modeCfg.rainbow === false) {
      hex = modeCfg.colorHex;
    }
    view.setUint32(4 + c * 4, hexToColorRef(hex), true);
  }
  bytes[offset + 0x20] = modeCfg.rainbow === false ? 0x00 : 0x01;
}

/**
 * Parses `curid.dct` (4 bytes `uint32 LE` active profile ID).
 */
export function parseCurIdDct(inputBytes) {
  const bytes = inputBytes instanceof Uint8Array ? inputBytes : new Uint8Array(inputBytes || 0);
  if (bytes.length < 4) return null;
  return new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0, true);
}

export function exportCurIdDct(profileId) {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, Number(profileId) >>> 0, true);
  return out;
}

/**
 * Parses `pro.dct` (`63,584` bytes = `4 × 15,896` bytes, magic `0xFCFB999A`).
 *
 * Returns:
 *  - `profiles`: array of 4 parsed profile objects `{ index, profileId, name, layers, fullLayers, remappedSlots, lighting, modeConfigs, customRgb, customRgbBySlot, settings, openUrl }`
 *  - `activeProfileIndex`: matched via `options.curId` / `options.profileIndex` (defaults to `0`)
 *  - Top-level `layers`, `fullLayers`, `lighting`, `customRgb`, `settings`, `byteLength` mirroring the active profile for direct UI consumption.
 */
export function parseProDct(inputBytes, layout = null, options = {}) {
  const bytes =
    inputBytes instanceof Uint8Array
      ? inputBytes
      : inputBytes instanceof ArrayBuffer
        ? new Uint8Array(inputBytes)
        : ArrayBuffer.isView(inputBytes)
          ? new Uint8Array(inputBytes.buffer, inputBytes.byteOffset, inputBytes.byteLength)
          : new Uint8Array(0);

  const C = DCT_CONSTANTS;
  if (bytes.length < C.PRO_RECORD_SIZE) {
    throw new Error(`Invalid pro.dct size: expected >= ${C.PRO_RECORD_SIZE} bytes, got ${bytes.length}`);
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const numProfiles = Math.min(4, Math.floor(bytes.length / C.PRO_RECORD_SIZE));
  const keys = layout?.keys || [];
  const maxSlots = keys.length > 0 ? Math.min(C.PRO_SLOT_COUNT, keys.length) : C.PRO_SLOT_COUNT;
  const includeDefaults = Boolean(options.includeDefaults);

  const profiles = [];

  for (let p = 0; p < numProfiles; p++) {
    const base = p * C.PRO_RECORD_SIZE;
    const magic = view.getUint32(base + C.OFF_MAGIC, true);
    if (magic !== C.PRO_MAGIC) {
      throw new Error(
        `Invalid pro.dct magic at profile ${p} (+0x${base.toString(16)}): 0x${magic.toString(16).toUpperCase()}`
      );
    }

    const profileId = view.getUint32(base + C.OFF_PROFILE_ID, true);
    const name = readUtf16LeString(bytes, base + C.OFF_NAME_UTF16, 40) || `Profile ${p + 1}`;
    const dirtyMask = view.getUint32(base + C.OFF_KEY_DIRTY_MASK, true);
    const activeLayer = view.getUint32(base + C.OFF_ACTIVE_LAYER, true);

    const layers = [{}, {}, {}, {}];     // Sparse override map (remapped keys only when layout provided)
    const fullLayers = [{}, {}, {}, {}]; // Complete decoded binding map across all valid slots
    const remappedSlots = [[], [], [], []];

    const layerOffsets = [C.OFF_LAYER_0, C.OFF_LAYER_1, C.OFF_LAYER_2, C.OFF_LAYER_3];
    for (let l = 0; l < 4; l++) {
      const lBase = base + layerOffsets[l];
      for (let slot = 0; slot < maxSlots; slot++) {
        const sOff = lBase + slot * C.PRO_SLOT_SIZE;
        const slotSlice = bytes.subarray(sOff, sOff + C.PRO_SLOT_SIZE);
        const decoded = decodeDctSlotToBinding(slotSlice);
        if (decoded) fullLayers[l][slot] = decoded;
      }
    }
    if (options.stripLegacyFnCtrl) stripLegacyFnCtrlToggle(fullLayers, layout);
    for (let l = 0; l < 4; l++) {
      for (const [slotId, binding] of Object.entries(fullLayers[l])) {
        const slot = Number(slotId);
        const keyDef = keys[slot];
        if (!keyDef || includeDefaults || l === 3 || !bindingsEqual(binding, getFactoryBindingForSlot(keyDef, l))) {
          layers[l][slot] = binding;
          remappedSlots[l].push(slot);
        }
      }
    }

    const realtimeActive = view.getUint32(base + C.OFF_REALTIME_ACTIVE, true) !== 0;
    const activeLedZeroIdx = Math.min(23, view.getUint32(base + C.OFF_ACTIVE_LED_MODE, true));

    const modeConfigs = [];
    for (let m = 0; m < 24; m++) {
      modeConfigs.push(parseLedModeStruct36(bytes, base + C.OFF_LED_MODES + m * 36));
    }
    const activeModeStruct = modeConfigs[activeLedZeroIdx] || modeConfigs[0];

    const activeCustomGroup = Math.min(9, view.getUint32(base + C.OFF_ACTIVE_CUSTOM_GRP, true));
    const customRgb = new Map();       // matrixIndex -> "#rrggbb" (consumed directly by UI KeyboardCanvas!)
    const customRgbBySlot = new Map(); // slotIndex -> "#rrggbb"

    const grpBase = base + C.OFF_CUSTOM_RGB_GROUPS + activeCustomGroup * C.PRO_SLOT_COUNT * 4;
    for (let slot = 0; slot < maxSlots; slot++) {
      const cref = view.getUint32(grpBase + slot * 4, true);
      if ((cref & 0x00ffffff) !== 0) {
        const hex = colorRefToHex(cref);
        customRgbBySlot.set(slot, hex);
        const mIdx = keys[slot]?.matrixIndex ?? slot;
        customRgb.set(mIdx, hex);
      }
    }

    const debounceIndex = bytes[base + C.OFF_DEBOUNCE_INDEX];
    const autoOsFlag = bytes[base + C.OFF_AUTO_OS_FLAG];
    const tapDisabled = view.getUint32(base + C.OFF_TAP_DISABLED, true) !== 0;
    const tapDelay = view.getUint32(base + C.OFF_TAP_DELAY, true) || 20;
    const sleepIndex = view.getUint32(base + C.OFF_SLEEP_INDEX, true) || 1;
    const sleepMinutes = dctIndexToSleepMinutes(sleepIndex);
    const openUrl = readAsciiOrUtf16Url(bytes, base + C.OFF_OPEN_URL_STR, 82);

    const lighting = {
      modeId: activeLedZeroIdx + 1, // 1-based UI modeId matching `devices.js` (`1..19` on K68)
      zeroIndex: activeLedZeroIdx,  // 0-based protocol mode index (`0..18` on K68)
      brightness: activeModeStruct.brightness,
      speed: activeModeStruct.speed,
      direction: activeModeStruct.direction,
      rainbow: activeModeStruct.rainbow,
      colorSlot: activeModeStruct.colorSlot,
      colorHex: activeModeStruct.colorHex,
      palette: activeModeStruct.palette,
      customGroup: activeCustomGroup,
      realtimeActive,
    };

    const settings = {
      gameMode: debounceIndex > 0,
      debounceIndex,
      debounceLevel: debounceIndex > 0 ? 1 : 3,
      osMode: autoOsFlag ? "auto" : "win",
      autoOs: Boolean(autoOsFlag),
      sleepIndex,
      sleepMinutes,
      tapEnabled: !tapDisabled,
      tapDelay,
      winLock: false,
      wasdSwap: false,
    };

    profiles.push({
      index: p,
      profileId,
      name,
      dirtyMask,
      activeLayer,
      layers,
      fullLayers,
      remappedSlots,
      lighting,
      modeConfigs,
      customRgb,
      customRgbBySlot,
      settings,
      openUrl,
    });
  }

  let activeProfileIndex = 0;
  if (options.profileIndex != null && profiles[options.profileIndex]) {
    activeProfileIndex = Number(options.profileIndex);
  } else if (options.curId != null) {
    const targetId = Number(options.curId) >>> 0;
    const found = profiles.findIndex((pr) => pr.profileId === targetId);
    if (found >= 0) activeProfileIndex = found;
  }

  const active = profiles[activeProfileIndex] || profiles[0];
  return {
    magic: C.PRO_MAGIC,
    byteLength: bytes.length,
    activeProfileIndex,
    activeProfileId: active.profileId,
    profiles,
    layers: active.layers,
    fullLayers: active.fullLayers,
    lighting: active.lighting,
    modeConfigs: active.modeConfigs,
    customRgb: active.customRgb,
    settings: active.settings,
  };
}

/**
 * Serializes 1 or 4 profile state objects into an authentic `63,584`-byte (`4 × 0x3E18`)
 * `pro.dct` binary buffer that `DeviceDriver.exe` and M HUB Web can both load natively!
 */
export function exportProDct(profileOrProfiles, layout = null, options = {}) {
  const C = DCT_CONSTANTS;
  const out = new Uint8Array(C.PRO_TOTAL_SIZE);
  const view = new DataView(out.buffer);
  const keys = layout?.keys || [];
  const slotCount = Math.min(C.PRO_SLOT_COUNT, keys.length || 67);

  const inputList = Array.isArray(profileOrProfiles)
    ? profileOrProfiles
    : Array.isArray(profileOrProfiles?.profiles)
      ? profileOrProfiles.profiles
      : [profileOrProfiles];

  for (let p = 0; p < C.PRO_PROFILE_COUNT; p++) {
    const src = inputList[p] || inputList[0] || {};
    const base = p * C.PRO_RECORD_SIZE;

    view.setUint32(base + C.OFF_MAGIC, C.PRO_MAGIC, true);
    const profId = Number(src.profileId ?? (0x006be6ca + p)) >>> 0;
    view.setUint32(base + C.OFF_PROFILE_ID, profId, true);
    writeUtf16LeString(out, base + C.OFF_NAME_UTF16, 40, src.name || `新配置方案${p + 1}`);
    view.setUint32(base + C.OFF_KEY_DIRTY_MASK, 0x00000000, true);
    view.setUint32(base + C.OFF_ACTIVE_LAYER, Number(src.activeLayer ?? 0) & 0x03, true);

    // 4 Layers * 132 KeySlots * 16B
    const layerOffsets = [C.OFF_LAYER_0, C.OFF_LAYER_1, C.OFF_LAYER_2, C.OFF_LAYER_3];
    for (let l = 0; l < 4; l++) {
      const lBase = base + layerOffsets[l];
      const layerMap = src.fullLayers?.[l] || src.layers?.[l] || {};
      for (let slot = 0; slot < slotCount; slot++) {
        const keyDef = keys[slot] || null;
        const binding =
          layerMap[slot] !== undefined
            ? layerMap[slot]
            : getFactoryBindingForSlot(keyDef, l);
        const encodedSlot = encodeBindingToDctSlot(binding, keyDef);
        out.set(encodedSlot, lBase + slot * C.PRO_SLOT_SIZE);
      }
    }

    // Main 24 LED Mode Structs
    const lighting = src.lighting || {};
    const activeZeroIdx =
      lighting.zeroIndex != null
        ? Number(lighting.zeroIndex)
        : Math.max(0, Number(lighting.modeId ?? 11) - 1);
    view.setUint32(base + C.OFF_REALTIME_ACTIVE, lighting.realtimeActive ? 1 : 0, true);
    view.setUint32(base + C.OFF_ACTIVE_LED_MODE, activeZeroIdx & 0xff, true);

    for (let m = 0; m < 24; m++) {
      const baseMode = src.modeConfigs?.[m] || {
        speed: 3,
        brightness: 4,
        direction: 0,
        colorSlot: 0,
        palette: DEFAULT_MODE_PALETTE_7,
        rainbow: true,
      };
      const merged =
        m === activeZeroIdx
          ? {
              ...baseMode,
              speed: lighting.speed ?? baseMode.speed,
              brightness: lighting.brightness ?? baseMode.brightness,
              direction: lighting.direction ?? baseMode.direction,
              rainbow: lighting.rainbow ?? baseMode.rainbow,
              colorHex: lighting.colorHex ?? baseMode.colorHex,
              colorSlot: lighting.colorSlot ?? baseMode.colorSlot ?? 0,
            }
          : baseMode;
      writeLedModeStruct36(out, base + C.OFF_LED_MODES + m * 36, merged);
    }

    // 10 Custom Per-Key RGB Groups (indexed by `slotIndex`!)
    const activeCustomGroup = Number(lighting.customGroup ?? 0) % 10;
    view.setUint32(base + C.OFF_ACTIVE_CUSTOM_GRP, activeCustomGroup, true);

    const customMap = src.customRgb;
    const customSlotMap = src.customRgbBySlot;
    const grpBase = base + C.OFF_CUSTOM_RGB_GROUPS + activeCustomGroup * C.PRO_SLOT_COUNT * 4;

    for (let slot = 0; slot < slotCount; slot++) {
      const mIdx = keys[slot]?.matrixIndex ?? slot;
      let hex = null;
      if (customSlotMap instanceof Map && customSlotMap.has(slot)) {
        hex = customSlotMap.get(slot);
      } else if (customMap instanceof Map && customMap.has(mIdx)) {
        hex = customMap.get(mIdx);
      } else if (customMap && typeof customMap === "object" && !(customMap instanceof Map)) {
        hex = customMap[mIdx];
      }
      if (hex) {
        view.setUint32(grpBase + slot * 4, hexToColorRef(hex), true);
      }
    }

    // Music & Side LED default mode structs
    for (let m = 0; m < 8; m++) {
      writeLedModeStruct36(out, base + C.OFF_MUSIC_MODES + m * 36, { speed: 3, brightness: 4, rainbow: true });
      writeLedModeStruct36(out, base + C.OFF_SIDE_LED_MODES + m * 36, { speed: 3, brightness: 4, rainbow: true });
    }

    // Global Settings (`+0x3C80..+0x3DC5`)
    const settings = src.settings || {};
    view.setUint16(base + C.OFF_PROFILE_FLAGS, 0x0001, true);
    const debIdx =
      settings.debounceIndex != null
        ? Number(settings.debounceIndex) & 0xff
        : settings.gameMode === false
          ? 0
          : 1;
    out[base + C.OFF_DEBOUNCE_INDEX] = debIdx;
    out[base + C.OFF_AUTO_OS_FLAG] = settings.osMode === "auto" || settings.autoOs !== false ? 1 : 0;
    view.setUint32(base + C.OFF_TAP_DISABLED, settings.tapEnabled ? 0 : 1, true);
    view.setUint32(base + C.OFF_TAP_DELAY, Math.max(1, Number(settings.tapDelay ?? 20)), true);
    view.setUint16(base + 0x3c8c, 0x0000, true);
    view.setUint16(base + 0x3c8e, 0x003c, true);
    view.setUint32(
      base + C.OFF_SLEEP_INDEX,
      settings.sleepIndex ?? sleepMinutesToDctIndex(settings.sleepMinutes ?? 5),
      true
    );

    if (src.openUrl) {
      const urlStr = String(src.openUrl).slice(0, 80);
      for (let i = 0; i < urlStr.length; i++) {
        out[base + C.OFF_OPEN_URL_STR + i] = urlStr.charCodeAt(i) & 0x7f;
      }
    }
  }

  return out;
}

/**
 * Parses `effect.dse` (`4 + N * 1,256` bytes, record magic `0xA0A19999`).
 * Verified against `%LOCALAPPDATA%\KZZIRGB\0108\effect.dse` (1,260 bytes).
 */
export function parseEffectDse(inputBytes, layout = null) {
  const bytes =
    inputBytes instanceof Uint8Array
      ? inputBytes
      : inputBytes instanceof ArrayBuffer
        ? new Uint8Array(inputBytes)
        : ArrayBuffer.isView(inputBytes)
          ? new Uint8Array(inputBytes.buffer, inputBytes.byteOffset, inputBytes.byteLength)
          : new Uint8Array(0);

  const C = DCT_CONSTANTS;
  if (bytes.length < 4 + C.EFFECT_DSE_RECORD_SIZE) {
    throw new Error(`Invalid effect.dse size: ${bytes.length} bytes`);
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const activeEffectId = view.getUint32(0, true);
  const count = Math.floor((bytes.length - 4) / C.EFFECT_DSE_RECORD_SIZE);
  const keys = layout?.keys || [];
  const effects = [];

  for (let i = 0; i < count; i++) {
    const base = 4 + i * C.EFFECT_DSE_RECORD_SIZE;
    const magic = view.getUint32(base, true);
    if (magic !== C.EFFECT_DSE_MAGIC) {
      throw new Error(`Invalid effect.dse magic at record ${i}: 0x${magic.toString(16).toUpperCase()}`);
    }
    const effectId = view.getUint32(base + 4, true);
    const name = readUtf16LeString(bytes, base + 8, 40) || `Effect ${i + 1}`;
    const flags = view.getUint32(base + 0x30, true);

    const zonesBySlot = [];
    const customRgbBySlot = new Map();
    const customRgb = new Map();

    for (let slot = 0; slot < C.PRO_SLOT_COUNT; slot++) {
      zonesBySlot.push(view.getUint32(base + 0x34 + slot * 4, true));
      const cref = view.getUint32(base + 0x244 + slot * 4, true);
      if ((cref & 0x00ffffff) !== 0) {
        const hex = colorRefToHex(cref);
        customRgbBySlot.set(slot, hex);
        const mIdx = keys[slot]?.matrixIndex ?? slot;
        customRgb.set(mIdx, hex);
      }
    }

    const layerDescriptors = [];
    for (let l = 0; l < 9; l++) {
      const lOff = base + 0x454 + l * 16;
      layerDescriptors.push({
        mode: view.getUint32(lOff, true),
        speed: view.getUint32(lOff + 4, true),
        colorHex: colorRefToHex(view.getUint32(lOff + 8, true)),
        flags: view.getUint32(lOff + 12, true),
      });
    }

    effects.push({
      effectId,
      name,
      flags,
      zonesBySlot,
      customRgbBySlot,
      customRgb,
      layerDescriptors,
    });
  }

  const active = effects.find((e) => e.effectId === activeEffectId) || effects[0];
  return {
    activeEffectId,
    byteLength: bytes.length,
    effects,
    name: active?.name || "",
    customRgb: active?.customRgb || new Map(),
  };
}

/**
 * Exports an `effect.dse` buffer (`4 + N * 1,256` bytes, magic `0xA0A19999`).
 */
export function exportEffectDse(effectOrEffects, layout = null) {
  const C = DCT_CONSTANTS;
  const list = Array.isArray(effectOrEffects)
    ? effectOrEffects
    : Array.isArray(effectOrEffects?.effects)
      ? effectOrEffects.effects
      : [effectOrEffects || {}];

  const count = Math.max(1, list.length);
  const out = new Uint8Array(4 + count * C.EFFECT_DSE_RECORD_SIZE);
  const view = new DataView(out.buffer);
  const keys = layout?.keys || [];

  const firstId = Number(list[0]?.effectId ?? 0x00c70413) >>> 0;
  view.setUint32(0, firstId, true);

  for (let i = 0; i < count; i++) {
    const eff = list[i] || {};
    const base = 4 + i * C.EFFECT_DSE_RECORD_SIZE;
    view.setUint32(base, C.EFFECT_DSE_MAGIC, true);
    view.setUint32(base + 4, Number(eff.effectId ?? firstId + i) >>> 0, true);
    writeUtf16LeString(out, base + 8, 40, eff.name || "新实时灯效");
    view.setUint32(base + 0x30, Number(eff.flags ?? 1) >>> 0, true);

    for (let slot = 0; slot < Math.min(C.PRO_SLOT_COUNT, keys.length || C.PRO_SLOT_COUNT); slot++) {
      const mIdx = keys[slot]?.matrixIndex ?? slot;
      const hex =
        eff.customRgbBySlot?.get?.(slot) ??
        eff.customRgb?.get?.(mIdx) ??
        eff.customRgb?.[mIdx] ??
        null;
      if (hex) {
        view.setUint32(base + 0x244 + slot * 4, hexToColorRef(hex), true);
      }
    }

    for (let l = 0; l < 9; l++) {
      const desc = eff.layerDescriptors?.[l] || { mode: 3, speed: 4, colorHex: "#ffffff", flags: 0 };
      const lOff = base + 0x454 + l * 16;
      view.setUint32(lOff, desc.mode ?? 3, true);
      view.setUint32(lOff + 4, desc.speed ?? 4, true);
      view.setUint32(lOff + 8, hexToColorRef(desc.colorHex || "#ffffff"), true);
      view.setUint32(lOff + 12, desc.flags ?? 0, true);
    }
  }

  return out;
}

/**
 * Parses `mac.dct` (`N * 834` bytes, magic `0xFAFB88A0`, `@ 0x45db00`).
 */
export function parseMacDct(inputBytes) {
  const bytes = inputBytes instanceof Uint8Array ? inputBytes : new Uint8Array(inputBytes || 0);
  const C = DCT_CONSTANTS;
  const count = Math.floor(bytes.length / C.MAC_DCT_RECORD_SIZE);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const macros = [];

  for (let i = 0; i < count; i++) {
    const base = i * C.MAC_DCT_RECORD_SIZE;
    const magic = view.getUint32(base, true);
    if (magic !== C.MAC_DCT_MAGIC) continue;
    const macroId = view.getUint32(base + 4, true);
    const name = readUtf16LeString(bytes, base + 0x10, 80) || `Macro ${i + 1}`;
    const cycles = Math.max(1, view.getUint16(base + 0x68, true));
    const eventCount = Math.min(90, view.getUint16(base + 0x6a, true));
    const events = [];

    for (let e = 0; e < eventCount; e++) {
      const eOff = base + 0x72 + e * 8;
      const keyOrBtn = view.getUint16(eOff, true);
      const isDown = view.getUint16(eOff + 2, true) !== 0;
      const delayMs = view.getUint32(eOff + 4, true);
      events.push({
        kind: isDown ? "keydown" : "keyup",
        vk: keyOrBtn & 0xff,
        hid: VK_TO_HID[keyOrBtn & 0xff] || 0,
      });
      if (delayMs > 0) {
        events.push({ kind: "delay", delayMs });
      }
    }

    macros.push({
      id: `mac_${macroId || i + 1}`,
      macroDctId: macroId,
      name,
      cycles,
      loopMode: 0,
      events,
    });
  }

  return macros;
}
