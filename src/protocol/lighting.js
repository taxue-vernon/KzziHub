/**
 * KZZI RGB Keyboard (M HUB Web) — 128-Byte Config/LED Block, 7-Color Palettes,
 * Planar/Interleaved Per-Key Custom RGB, & Real-Time Music Rhythm Encoders
 *
 * Exact port of:
 *  - `CDevG5KB::FillCfg` @ `0x411c40` (Fw=1, incl. KZZI K68 `0108`)
 *  - `CDevG5KB::FillCfg_LowDaly` @ `0x4119d0` (Fw=2: `01B2, 01C8, 01DA, 024D`)
 *  - `CDevG5KB::ApplySetting` Palette builder @ `0x4125c7` (`cmd 0x0A` wired / `cmd 0x09` wireless)
 *  - `CDevG5KB::SendCustomColor` Planar RGB builder @ `0x4129c0` (`cmd 0x06` wired / `cmd 0x02` wireless)
 *  - `WriterThread` Real-time & RLE wireless RGB @ `0x40b58e..0x40ba22` (`cmd 0x08` / `cmd 0x88`)
 *  - `CDevRKKB::SendLED` (`[0x02, 0x29]`, 60B) & `SendCustomLED` (`[0x03, 0x7E]`, 381B) (Fw=0)
 */

import {
  HW_MATRIX_KEY_COUNT,
  HW_CUSTOM_RGB_BYTE_LENGTH,
  HW_CONFIG128_BYTE_LENGTH,
  CFG128_MAGIC_0,
  CFG128_MAGIC_1,
  DEFAULT_MODE_PALETTE_7,
  K68_RGB_ORDER,
  RKKB_HEADER,
} from "./constants.js";

export function hexToRgb(hex) {
  if (Array.isArray(hex) && hex.length >= 3) {
    return [hex[0] & 0xff, hex[1] & 0xff, hex[2] & 0xff];
  }
  if (hex && typeof hex === "object" && "r" in hex) {
    return [hex.r & 0xff, hex.g & 0xff, hex.b & 0xff];
  }
  const clean = String(hex || "#000000").trim().replace(/^#/, "");
  if (clean.length !== 6) return [0, 0, 0];
  const n = parseInt(clean, 16);
  if (!Number.isFinite(n)) return [0, 0, 0];
  return [(n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
}

export function rgbToHex(r, g, b) {
  const h = (v) => (Number(v) & 0xff).toString(16).padStart(2, "0");
  return `#${h(r)}${h(g)}${h(b)}`;
}

/**
 * Windows `COLORREF` (`0x00BBGGRR` uint32 LE in `pro.dct` and `effect.dse`) <-> `#rrggbb`
 */
export function colorRefToHex(colorRef) {
  const u = Number(colorRef) >>> 0;
  const r = u & 0xff;
  const g = (u >>> 8) & 0xff;
  const b = (u >>> 16) & 0xff;
  return rgbToHex(r, g, b);
}

export function hexToColorRef(hex) {
  const [r, g, b] = hexToRgb(hex);
  return ((b << 16) | (g << 8) | r) >>> 0;
}

/**
 * Wireless sleep timer minutes <-> hardware 30-second ticks (`0x411e29`):
 *  - `5 min` (`.dct` idx 1)  -> `0x0A` (10 * 30s)
 *  - `10 min` (`.dct` idx 2) -> `0x14` (20 * 30s)
 *  - `20 min` (`.dct` idx 3) -> `0x28` (40 * 30s)
 *  - `30 min`                -> `0x3C` (60 * 30s)
 *  - `0 / Never` (`.dct` 4)  -> `0x00`
 */
export function sleepMinutesToHwTicks(minutes) {
  const m = Number(minutes ?? 5);
  if (!Number.isFinite(m) || m <= 0) return 0x00;
  if (m <= 5) return 0x0a;
  if (m <= 10) return 0x14;
  if (m <= 20) return 0x28;
  if (m <= 30) return 0x3c;
  return 0x00;
}

export function hwTicksToSleepMinutes(ticks) {
  const t = Number(ticks) & 0xff;
  if (t === 0x00) return 0;
  return Math.round((t * 30) / 60);
}

export function sleepMinutesToDctIndex(minutes) {
  const m = Number(minutes ?? 5);
  if (!Number.isFinite(m) || m <= 0) return 4; // Never sleep
  if (m <= 5) return 1;
  if (m <= 10) return 2;
  if (m <= 20) return 3;
  return 4;
}

export function dctIndexToSleepMinutes(idx) {
  const i = Number(idx);
  if (i === 1) return 5;
  if (i === 2) return 10;
  if (i === 3) return 20;
  return 0; // 4 or 5 = Never sleep
}

export function hasValidConfig128Signature(cfgBytes) {
  return (
    cfgBytes instanceof Uint8Array &&
    cfgBytes.length >= HW_CONFIG128_BYTE_LENGTH &&
    cfgBytes[126] === CFG128_MAGIC_0 &&
    cfgBytes[127] === CFG128_MAGIC_1
  );
}

const K68_PURE_RAINBOW_INDICES = [2, 14, 15, 16];

function clampSpeed(value, { speedMin, speedMax, speedDefault }) {
  const speed = Math.round(Number(value ?? speedDefault));
  return Number.isFinite(speed) ? Math.max(speedMin, Math.min(speedMax, speed)) : speedDefault;
}

/**
 * Resolves device lighting metadata defaults (`Kzzi-K68` `0108` defaults when omitted).
 */
export function resolveLightingMeta(deviceMeta = null) {
  const fwType = deviceMeta?.fwType ?? 1;
  const rgbOrder = deviceMeta?.lighting?.rgbOrder || K68_RGB_ORDER;
  const customModeIndex = deviceMeta?.lighting?.customModeIndex ?? 17; // 0-based (18 in 1-based UI)
  const modes = deviceMeta?.lighting?.modes || [];
  const offMode = modes.find((m) => m.isOff);
  const rgbOffIndex = offMode?.zeroIndex ?? (fwType === 0 ? 14 : 18); // 0x4521cd: 14 (Fw=0) / 18 (Fw=1/2)
  const defLedIndex = deviceMeta?.lighting?.defLedIndex ?? 10;        // 0-based (10 = 随波逐流 on K68)
  const defBri = deviceMeta?.lighting?.defBri ?? 4;
  const lightHW =
    Array.isArray(deviceMeta?.lighting?.lightHW) && deviceMeta.lighting.lightHW.length > 0
      ? deviceMeta.lighting.lightHW
      : [0, 1, 2, 3, 4];
  const modeCount = modes.length > 0 ? modes.length : 19;
  const speedParam = deviceMeta?.lighting?.speedParam;
  const [speedMin, speedMax, speedDefault] = Array.isArray(speedParam) && speedParam.length >= 3
    ? speedParam
    : [1, fwType === 0 ? 5 : 4, 4];

  // Check whether `LedOpt` uses explicit non-zero hwMode mapping (`edi > 0` in `FillCfg` @ `0x411c7e`)
  const usesExplicitHwModes =
    modes.length > 0 &&
    modes.some((m, idx) => typeof m.flags?.hw === "number" && m.flags.hw > 0 && m.flags.hw !== idx + 1);

  return {
    fwType,
    rgbOrder,
    customModeIndex,
    rgbOffIndex,
    defLedIndex,
    defBri,
    lightHW,
    speedMin,
    speedMax,
    speedDefault,
    modeCount,
    modes,
    usesExplicitHwModes,
  };
}

/**
 * Creates a clean factory-initialized 128-byte configuration block (`0x5A, 0xA5` at `[126..127]`)
 * matching `CDevG5KB::FillCfg` (`Fw=1`) or `FillCfg_LowDaly` (`Fw=2`).
 */
export function createDefaultConfig128(fwType = 1, deviceMeta = null) {
  const cfg = new Uint8Array(HW_CONFIG128_BYTE_LENGTH);
  const meta = resolveLightingMeta(deviceMeta || { fwType });
  const hwBri = meta.lightHW[Math.min(meta.defBri, meta.lightHW.length - 1)] ?? 4;

  if (fwType === 2) {
    cfg[2] = 2;
    cfg[3] = 2;
    cfg[8] = 0; // Tap disabled
    cfg[9] = 0x0a; // 5 min sleep
    cfg[33] = (meta.defLedIndex + 1) & 0xff;
    cfg[34] = 0x07; // Rainbow
    cfg[35] = hwBri & 0xff;
    cfg[36] = meta.speedDefault;
    for (let hw = 1; hw <= 20; hw++) {
      const off = 0x53 + hw * 2;
      if (off + 1 < 126) {
        cfg[off] = hwBri & 0xff;
        cfg[off + 1] = (meta.speedDefault << 4) | 0x07;
      }
    }
  } else {
    // Fw=1 (incl. KZZI K68 0108)
    cfg[3] = 0x02; // Factory default hardware debounce byte preserved on RMW
    cfg[9] = 0x00; // isCustomLed = 0
    cfg[10] = (meta.defLedIndex + 1) & 0xff; // activeHwMode (11 = 随波逐流)
    cfg[11] = 0x20; // StartGp (0x20 + 0)
    cfg[22] = 0x00; // tapDelay = 0 (Tap disabled)
    cfg[24] = 0x0a; // sleepTimer = 5 min (10 * 30s)
    cfg[0x38] = 0xff;
    cfg[0x39] = 0xff;
    for (let m = 0; m < Math.min(18, meta.modeCount); m++) {
      const off = 0x3a + m * 2;
      cfg[off] = hwBri & 0xff;
      cfg[off + 1] = (meta.speedDefault << 4) | 0x07;
    }
    cfg[0x5e] = hwBri & 0xff;
  }

  cfg[126] = CFG128_MAGIC_0;
  cfg[127] = CFG128_MAGIC_1;
  return cfg;
}

function patchTapDelay(current, { tapEnabled, tapDelay }) {
  if (tapEnabled === undefined && tapDelay === undefined) return current;
  const enabled = tapEnabled ?? current !== 0;
  if (!enabled) return 0;
  const delay = Number(tapDelay ?? (current || 20));
  return Number.isNaN(delay) ? 20 : Math.max(10, Math.min(127, delay));
}

/**
 * Updates (Read-Modify-Write) a 128-byte `Fw=1` (`FillCfg` @ `0x411c40`) or `Fw=2`
 * (`FillCfg_LowDaly` @ `0x4119d0`) configuration block with lighting & global settings,
 * strictly preserving factory-calibrated bytes outside the modified offsets.
 */
export function buildConfig128({
  baseCfg = null,
  fwType = null,
  lighting = null,
  modeConfigs = null,
  settings = null,
  deviceMeta = null,
  customGroup = lighting?.customGroup,
  resetItems = null,
} = {}) {
  const effectiveFw = fwType ?? deviceMeta?.fwType ?? 1;
  const meta = resolveLightingMeta(deviceMeta || { fwType: effectiveFw });

  const cfg = hasValidConfig128Signature(baseCfg)
    ? new Uint8Array(baseCfg.subarray(0, HW_CONFIG128_BYTE_LENGTH))
    : createDefaultConfig128(effectiveFw, deviceMeta);

  // Optional KB.ini `ResetItem` pairs (`Cfg[idx] = val` during factory restore @ 0x411cc0)
  if (Array.isArray(resetItems)) {
    for (let i = 0; i + 1 < resetItems.length; i += 2) {
      const idx = resetItems[i] & 0x7f;
      const val = resetItems[i + 1] & 0xff;
      if ((idx !== 0 || val !== 0) && idx < 126) {
        cfg[idx] = val;
      }
    }
  }

  const mapBri = (b) => {
    const clamped = Math.max(0, Math.min(meta.lightHW.length - 1, Math.round(Number(b ?? meta.defBri))));
    return (meta.lightHW[clamped] ?? clamped) & 0xff;
  };

  const mapSpeed = (s) => clampSpeed(s, meta) & 0x0f;
  const patchColorSlot = (current, patch) => {
    if (patch.rainbow === true) return 7;
    if (patch.colorSlot != null) return Number(patch.colorSlot) & 0x07;
    return patch.rainbow === false && current >= 7 ? 0 : current;
  };

  if (effectiveFw === 2) {
    // ================= Fw = 2 (`FillCfg_LowDaly` @ 0x4119d0) =================
    if (lighting) {
      const mode = lighting.modeId ?? lighting.hwMode ?? lighting.mode;
      const selectsMode = lighting.zeroIndex != null || mode != null || lighting.isOff != null;
      const zeroIdx = Math.max(0, Number(lighting.zeroIndex ?? (mode == null ? (cfg[33] || 1) - 1 : Number(mode) - 1)));
      const modeEntry = meta.modes[zeroIdx];
      const isOff = Boolean(lighting.isOff || zeroIdx === meta.rgbOffIndex || modeEntry?.isOff);
      const hwMode = selectsMode ? (isOff ? 0 : (modeEntry?.hwMode ?? lighting.hwMode ?? zeroIdx + 1) & 0xff) : cfg[33];
      const off = 0x53 + hwMode * 2;
      const hasModeTable = hwMode > 0 && off + 1 < 126;
      const modeChanged = hwMode !== cfg[33] && hasModeTable;
      const packed = cfg[off + 1];
      const hwBri = lighting.brightness == null ? (modeChanged ? cfg[off] : cfg[35]) : mapBri(lighting.brightness);
      const spd = mapSpeed(lighting.speed ?? ((modeChanged ? packed >>> 4 : cfg[36]) || meta.speedDefault));
      const colorNib = patchColorSlot(modeChanged ? packed & 0x0f : cfg[34], lighting);

      cfg[33] = hwMode;
      cfg[34] = colorNib;
      cfg[35] = hwBri;
      cfg[36] = spd;

      if (hasModeTable) {
        if (lighting.brightness != null) cfg[off] = hwBri;
        const modeSpeed = mapSpeed(lighting.speed ?? ((packed >>> 4) || meta.speedDefault));
        cfg[off + 1] = (modeSpeed << 4) | patchColorSlot(packed & 0x0f, lighting);
      }
    }

    if (settings) {
      // Guarded by `if (DebounceUI != 0)` (`0x411b2c`)
      const debTable = deviceMeta?.features?.debounceHW;
      if (Array.isArray(debTable) && debTable.length > 0 &&
          (settings.debounceIndex != null || settings.gameMode != null || settings.debounceLevel != null)) {
        const debIdx =
          settings.debounceIndex != null
            ? Number(settings.debounceIndex)
            : debTable.length === 2
              ? settings.gameMode
                ? 1
                : 0
              : Math.max(0, Math.min(debTable.length - 1, Number(settings.debounceLevel ?? 1) - 1));
        const hwDeb = (debTable[Math.max(0, Math.min(debTable.length - 1, debIdx))] ?? debTable[0]) & 0xff;
        cfg[2] = hwDeb;
        cfg[3] = hwDeb;
      }
      cfg[8] = patchTapDelay(cfg[8], settings);
      if (settings.sleepMinutes !== undefined) {
        cfg[9] = sleepMinutesToHwTicks(settings.sleepMinutes);
      }
    }
    cfg[5] = 0x00;
  } else {
    // ================= Fw = 1 (`FillCfg` @ 0x411c40 — incl. KZZI K68 `0108`) =================
    // FillCfg @ 0x411d33 writes both bytes unconditionally.
    cfg[0x38] = 0xff;
    cfg[0x39] = 0xff;

    // Apply full per-mode table if provided (e.g. from `pro.dct` `modeConfigs`)
    if (Array.isArray(modeConfigs)) {
      for (let m = 0; m < Math.min(18, modeConfigs.length); m++) {
        const mc = modeConfigs[m];
        if (!mc) continue;
        const hwBri = mapBri(mc.brightness ?? meta.defBri);
        const spd = mapSpeed(mc.speed);
        const colorNib = mc.rainbow === false ? (Number(mc.colorSlot ?? 0) & 0x07) : 0x07;
        const off = 0x3a + m * 2;
        cfg[m === 17 ? 0x5e : off] = hwBri;
        cfg[off + 1] = (spd << 4) | colorNib;
      }
    }

    if (lighting) {
      const mode = lighting.modeId ?? lighting.hwMode ?? lighting.mode;
      const selectsMode = lighting.zeroIndex != null || mode != null || lighting.isCustom != null || lighting.isOff != null;
      let zeroIdx = cfg[9] ? meta.customModeIndex : cfg[10] ? cfg[10] - 1 : meta.rgbOffIndex;
      if (lighting.zeroIndex != null || mode != null) {
        zeroIdx = Math.max(0, Number(lighting.zeroIndex ?? Number(mode) - 1));
      } else if (lighting.isOff) {
        zeroIdx = meta.rgbOffIndex;
      } else if (lighting.isCustom) {
        zeroIdx = meta.customModeIndex;
      } else if ((lighting.isOff === false && zeroIdx === meta.rgbOffIndex) ||
                 (lighting.isCustom === false && zeroIdx === meta.customModeIndex)) {
        zeroIdx = meta.defLedIndex;
      }
      const modeEntry = meta.modes[zeroIdx];
      const isCustom = Boolean(
        lighting.isCustom || zeroIdx === meta.customModeIndex || modeEntry?.isCustom
      );
      const isOff = Boolean(
        lighting.isOff || zeroIdx === meta.rgbOffIndex || modeEntry?.isOff
      );

      if (selectsMode) {
        cfg[9] = !isOff && isCustom ? 0x01 : 0x00;
        cfg[10] = isOff ? 0x00 : (zeroIdx + 1) & 0xff;
      }

      // `0x411d9a..0x411da8`: `cfg[0x3A + zeroIdx*2] = [LightHW[bri], (speed << 4) | colorIdxOr7]`
      if (!isOff && !isCustom && zeroIdx >= 0 && zeroIdx < 18) {
        const off = 0x3a + zeroIdx * 2;
        if (lighting.brightness != null) cfg[off] = mapBri(lighting.brightness);
        const packed = cfg[off + 1];
        const speed = mapSpeed(lighting.speed ?? ((packed >>> 4) || meta.speedDefault));
        cfg[off + 1] = (speed << 4) | patchColorSlot(packed & 0x0f, lighting);
      }

      // `0x411de7`: `if (isCustom) cfg[0x5E] = LightHW[bri]`
      if (!isOff && isCustom && lighting.brightness != null) {
        cfg[0x5e] = mapBri(lighting.brightness);
      }
    }
    if (effectiveFw === 1) {
      for (let m = 0; m < 18; m++) {
        const colorCount = meta.modes[m]?.flags?.colorCount;
        const isPureRainbow = colorCount === 0 ||
          (colorCount == null && (deviceMeta?.id ?? "0108") === "0108" && K68_PURE_RAINBOW_INDICES.includes(m));
        if (isPureRainbow && m !== meta.customModeIndex) {
          const offset = 0x3b + m * 2;
          cfg[offset] = (cfg[offset] & 0xf0) | 0x07;
        }
      }
    }
    if (customGroup != null) {
      cfg[11] = 0x20 + (Number(customGroup) & 0x0f);
    }

    if (settings) {
      // CRITICAL HARDWARE SAFETY (`0x411dea`):
      // Only write `cfg[3]` when `KB.ini` defines `DebounceUI` / `DebounceHW` (`0x6179cc != 0`).
      // On KZZI K68 (`0108`), `DebounceUI` is null -> preserve hardware `cfg[3]` untouched!
      const debTable = deviceMeta?.features?.debounceHW;
      if (Array.isArray(debTable) && debTable.length > 0 &&
          (settings.debounceIndex != null || settings.debounceLevel != null || settings.gameMode != null)) {
        const debIdx =
          settings.debounceIndex != null
            ? Number(settings.debounceIndex)
            : debTable.length === 2
              ? settings.gameMode
                ? 1
                : 0
              : Math.max(0, Math.min(debTable.length - 1, Number(settings.debounceLevel ?? 1) - 1));
        cfg[3] = (debTable[Math.max(0, Math.min(debTable.length - 1, debIdx))] ?? debTable[0]) & 0xff;
      }

      // `0x411e03..0x411e16`: `cfg[22]` (`0x16`) = Tap sensitivity/delay (`0` = disabled)
      cfg[22] = patchTapDelay(cfg[22], settings);

      // `0x411e19..0x411e46`: `cfg[24]` (`0x18`) = Wireless sleep timer in 30s ticks
      if (settings.sleepMinutes !== undefined) {
        cfg[24] = sleepMinutesToHwTicks(settings.sleepMinutes);
      }

      // `0x411e49..0x411e65`: `cfg[47]` (`0x2F`) = disableAutoOs ONLY on screen + ShowHourFormat models
      if (deviceMeta?.features?.hasScreen && settings.osMode !== undefined) {
        cfg[47] = settings.osMode === "auto" ? 0x00 : 0x01;
      }
    }
  }

  cfg[126] = CFG128_MAGIC_0;
  cfg[127] = CFG128_MAGIC_1;
  return cfg;
}

/**
 * Decodes a 128-byte `Fw=1` or `Fw=2` hardware configuration block read from `cmd 0x84` (wired)
 * or `cmd 0x44` (wireless) into structured lighting, settings and signature status.
 * Fw=1 also exposes the 18 stored mode configurations.
 */
export function parseConfig128(cfgBytes, fwType = 1, deviceMeta = null) {
  const bytes = cfgBytes instanceof Uint8Array ? cfgBytes : new Uint8Array(cfgBytes || 0);
  const validSignature = hasValidConfig128Signature(bytes);
  const meta = resolveLightingMeta(deviceMeta || { fwType });
  if (bytes.length < HW_CONFIG128_BYTE_LENGTH) {
    return { validSignature: false, lighting: null, settings: null };
  }

  if (fwType === 2) {
    const activeHwMode = bytes[33];
    const isOff = activeHwMode === 0;
    const modeIndex = meta.modes.findIndex((mode) => mode.hwMode === activeHwMode && !mode.isOff);
    const zeroIndex = isOff ? meta.rgbOffIndex : modeIndex >= 0 ? modeIndex : activeHwMode - 1;
    const colorNib = bytes[34] & 0x0f;
    const brightness = bytes[35];
    const speed = clampSpeed((bytes[36] & 0x0f) || meta.speedDefault, meta);
    const tapDelay = bytes[8];
    const sleepMinutes = hwTicksToSleepMinutes(bytes[9]);

    return {
      validSignature,
      lighting: {
        modeId: zeroIndex + 1,
        zeroIndex,
        hwMode: activeHwMode,
        brightness,
        speed,
        direction: 0,
        rainbow: colorNib >= 7,
        colorSlot: colorNib < 7 ? colorNib : 0,
        isOff,
        isCustom: zeroIndex === meta.customModeIndex,
      },
      settings: {
        tapEnabled: tapDelay > 0,
        tapDelay: tapDelay || 20,
        sleepMinutes,
        debounceHw: bytes[2],
      },
    };
  }

  // Fw = 1 (incl. KZZI K68 0108)
  const isCustom = bytes[9] !== 0;
  const activeHwMode = bytes[10];
  const isOff = !isCustom && activeHwMode === 0;
  const zeroIndex = isCustom
    ? meta.customModeIndex
    : isOff
      ? meta.rgbOffIndex
      : Math.max(0, activeHwMode - 1);
  const customGroup = Math.max(0, (bytes[11] || 0x20) - 0x20);

  const decodeBrightness = (rawBri) => {
    const level = meta.lightHW.indexOf(rawBri);
    return level >= 0 ? level : Math.min(meta.lightHW.length - 1, rawBri);
  };
  const modeConfigs = Array.from({ length: 18 }, (_, m) => {
    const off = 0x3a + m * 2;
    const packed = bytes[off + 1];
    const colorNib = packed & 0x0f;
    return {
      brightness: decodeBrightness(bytes[m === 17 ? 0x5e : off]),
      speed: clampSpeed((packed >>> 4) || meta.speedDefault, meta),
      rainbow: colorNib >= 7,
      colorSlot: colorNib < 7 ? colorNib : 0,
    };
  });
  const activeMode = modeConfigs[Math.min(17, Math.max(0, zeroIndex))];
  const dirMask = bytes[0x38] | (bytes[0x39] << 8);
  const direction = zeroIndex < 16 ? ((dirMask & (1 << zeroIndex)) !== 0 ? 0 : 1) : 0;

  const tapDelay = bytes[22];
  const sleepMinutes = hwTicksToSleepMinutes(bytes[24]);

  return {
    validSignature,
    modeConfigs,
    lighting: {
      modeId: zeroIndex + 1, // 1-based UI modeId matching `devices.js`!
      zeroIndex,             // 0-based protocol mode index
      hwMode: activeHwMode,
      ...activeMode,
      ...(isCustom && { brightness: decodeBrightness(bytes[0x5e]) }),
      direction,
      customGroup,
      isCustom,
      isOff,
    },
    settings: {
      tapEnabled: tapDelay > 0,
      tapDelay: tapDelay || 20,
      sleepMinutes,
      debounceHw: bytes[3],
    },
  };
}

/**
 * Builds the per-mode 7-color RGB palette buffer (`cmd 0x0A` wired / `cmd 0x09` wireless, `@ 0x4125c7`):
 *  - On `Fw=1`: length = `(modeCount + 1) * 21` bytes (`420` B for 19 modes on KZZI K68 `0108`).
 *    Bytes `0..20` are zeroed; mode `m` (`0..modeCount-1`) starts at `(m + 1) * 21`.
 *  - On `Fw=2` (`0x41264a`: `imul ebp, ebp, 0x15`): indexed by `hwMode * 21`, where
 *    `hwMode = modes[m]?.flags?.hw || modes[m]?.hwMode || (m + 1)`, sized to `(maxHwMode + 1) * 21`.
 *  - Each of the 7 colors is 3 bytes ordered by `rgbOrder` (`[1, 0, 2]` GRB on KZZI K68 `0108`):
 *    `out[base + c*3 + iR] = R; out[base + c*3 + iG] = G; out[base + c*3 + iB] = B;`
 */
export function buildPaletteBuffer({
  modePalettes = null,
  modes = null,
  activeZeroIndex = null,
  activeColorHex = null,
  rainbow = true,
  modeCount = 19,
  fwType = 1,
  rgbOrder = K68_RGB_ORDER,
} = {}) {
  const modeList = Array.isArray(modes) ? modes : [];
  const totalModes = Math.max(modeList.length, Number(modeCount) || 19);

  let maxSlotIndex = totalModes;
  if (fwType === 2 && modeList.length > 0) {
    for (let m = 0; m < modeList.length; m++) {
      const hw = Number(modeList[m]?.flags?.hw || modeList[m]?.hwMode || (m + 1));
      if (hw > maxSlotIndex) maxSlotIndex = hw;
    }
  }

  const buf = new Uint8Array((maxSlotIndex + 1) * 21);
  const [iR, iG, iB] = rgbOrder;

  for (let m = 0; m < totalModes; m++) {
    const modeEntry = modeList[m];
    if (fwType === 2 && modeEntry?.isOff) continue;
    const hwSlot =
      fwType === 2
        ? Number(modeEntry?.flags?.hw || modeEntry?.hwMode || (m + 1))
        : m + 1;
    if (hwSlot <= 0) continue;
    const slotBase = hwSlot * 21;
    if (slotBase + 21 > buf.length) continue;

    const palette =
      Array.isArray(modePalettes?.[m]) && modePalettes[m].length >= 7
        ? modePalettes[m]
        : DEFAULT_MODE_PALETTE_7;

    for (let c = 0; c < 7; c++) {
      let hex = palette[c] || DEFAULT_MODE_PALETTE_7[c];
      if (!rainbow && activeColorHex && activeZeroIndex === m && c === 0) {
        hex = activeColorHex;
      }
      const [r, g, b] = hexToRgb(hex);
      const p = slotBase + c * 3;
      buf[p + iR] = r;
      buf[p + iG] = g;
      buf[p + iB] = b;
    }
  }

  return buf;
}

/**
 * Decodes a per-mode 7-color RGB palette buffer (`cmd 0x49` wireless / `cmd 0x8A` wired)
 * back into `Array<string[] | null>` indexed by 0-based `modeIndex`.
 * All-zero mode slots (unused / uninitialized) return `null` so default UI swatches are preserved.
 */
export function parsePaletteBuffer(
  buffer,
  { modes = null, modeCount = 19, fwType = 1, rgbOrder = K68_RGB_ORDER } = {}
) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer || 0);
  const modeList = Array.isArray(modes) ? modes : [];
  const totalModes = Math.max(modeList.length, Number(modeCount) || 19);
  const [iR, iG, iB] = rgbOrder;
  const palettes = new Array(totalModes).fill(null);

  for (let m = 0; m < totalModes; m++) {
    const modeEntry = modeList[m];
    if (fwType === 2 && modeEntry?.isOff) continue;
    const hwSlot =
      fwType === 2
        ? Number(modeEntry?.flags?.hw || modeEntry?.hwMode || (m + 1))
        : m + 1;
    if (hwSlot <= 0) continue;
    const slotBase = hwSlot * 21;
    if (slotBase + 21 > bytes.length) continue;

    let anyNonZero = false;
    for (let k = 0; k < 21; k++) {
      if (bytes[slotBase + k] !== 0) {
        anyNonZero = true;
        break;
      }
    }
    if (!anyNonZero) continue;

    const colors = [];
    for (let c = 0; c < 7; c++) {
      const p = slotBase + c * 3;
      colors.push(rgbToHex(bytes[p + iR], bytes[p + iG], bytes[p + iB]));
    }
    palettes[m] = colors;
  }

  return palettes;
}

/**
 * Normalizes a `Map<matrixIndex, hexOrRgb>` or plain object `{ [matrixIndex]: hexOrRgb }`
 * into a dense array of 126 `[r, g, b]` triples indexed by `matrixIndex` (`0..125`).
 */
function normalizeMatrixRgbEntries(customRgb) {
  const table = Array.from({ length: HW_MATRIX_KEY_COUNT }, () => [0, 0, 0]);
  if (!customRgb) return table;

  const entries =
    customRgb instanceof Map
      ? Array.from(customRgb.entries())
      : Object.entries(customRgb);

  for (const [k, val] of entries) {
    const mIdx = Number(k);
    if (Number.isInteger(mIdx) && mIdx >= 0 && mIdx < HW_MATRIX_KEY_COUNT && val != null) {
      table[mIdx] = hexToRgb(val);
    }
  }
  return table;
}

/**
 * Encodes per-key Custom RGB colors (`cmd 0x06` wired / `cmd 0x02` wireless on `Fw=1/2`,
 * or `[0x03, 0x7E, ...]` on `Fw=0`).
 *
 * CRITICAL VERIFIED HARDWARE LAYOUT (`CDevG5KB::SendCustomColor` @ `0x4129fb..0x412a80`):
 *  - `Fw = 1` & `Fw = 2` (incl. KZZI K68 `0108`): **378-byte PLANAR** channel layout:
 *      `buf[iR * 126 + matrixIndex] = R`
 *      `buf[iG * 126 + matrixIndex] = G`
 *      `buf[iB * 126 + matrixIndex] = B`
 *    (With K68 `rgbOrder = [1, 0, 2]` GRB: Plane 0 `[0..125]` = G, Plane 1 `[126..251]` = R, Plane 2 `[252..377]` = B!)
 *  - `Fw = 0` (`CDevRKKB` @ `0x4145b0`): **381-byte INTERLEAVED** `[0x03, 0x7E, (group+1)%10]` + `126 * 3B`.
 */
export function buildCustomRgbBuffer(
  customRgb,
  { fwType = 1, rgbOrder = K68_RGB_ORDER, customGroup = 0 } = {}
) {
  const table = normalizeMatrixRgbEntries(customRgb);
  const [iR, iG, iB] = rgbOrder;

  if (fwType === 0) {
    const out = new Uint8Array(3 + HW_CUSTOM_RGB_BYTE_LENGTH);
    out[0] = RKKB_HEADER.CUSTOM_RGB[0];
    out[1] = RKKB_HEADER.CUSTOM_RGB[1];
    out[2] = (Number(customGroup) + 1) % 10;
    for (let mIdx = 0; mIdx < HW_MATRIX_KEY_COUNT; mIdx++) {
      const [r, g, b] = table[mIdx];
      const base = 3 + mIdx * 3;
      out[base + iR] = r;
      out[base + iG] = g;
      out[base + iB] = b;
    }
    return out;
  }

  // Fw=1 & Fw=2: 378-byte Planar [Plane0[126], Plane1[126], Plane2[126]]
  const out = new Uint8Array(HW_CUSTOM_RGB_BYTE_LENGTH);
  const N = HW_MATRIX_KEY_COUNT; // 126
  for (let mIdx = 0; mIdx < N; mIdx++) {
    const [r, g, b] = table[mIdx];
    out[iR * N + mIdx] = r;
    out[iG * N + mIdx] = g;
    out[iB * N + mIdx] = b;
  }
  return out;
}

/**
 * Decodes a 378-byte planar `Fw=1/2` custom RGB payload back into a `Map<matrixIndex, "#rrggbb">`
 * containing all non-black LEDs.
 */
export function parsePlanarCustomRgb(buf378, rgbOrder = K68_RGB_ORDER) {
  const map = new Map();
  if (!buf378 || buf378.length < HW_CUSTOM_RGB_BYTE_LENGTH) return map;
  const [iR, iG, iB] = rgbOrder;
  const N = HW_MATRIX_KEY_COUNT;

  for (let mIdx = 0; mIdx < N; mIdx++) {
    const r = buf378[iR * N + mIdx];
    const g = buf378[iG * N + mIdx];
    const b = buf378[iB * N + mIdx];
    if (r !== 0 || g !== 0 || b !== 0) {
      map.set(mIdx, rgbToHex(r, g, b));
    }
  }
  return map;
}

/**
 * Builds a real-time / music rhythm RGB frame (`WriterThread` @ `0x40b58e..0x40ba22`):
 *  - Wired (`cmd 0x08`, `subCmd = 0`): 378-byte **interleaved** `[mIdx*3 + iR/iG/iB]`.
 *  - Wireless (`cmd 0x88`, fire-and-forget): RLE color-grouped payload (`<= 200` bytes):
 *      - All black -> `{ subCmd: 2, payload: Uint8Array([0, 0, 0]) }`
 *      - Active LEDs -> `{ subCmd: 1, payload: Uint8Array([...[Ch0, Ch1, Ch2, count, ...mIndices]]) }`
 */
export function buildRealtimeRgbPayload(
  customRgb,
  { isWireless = false, rgbOrder = K68_RGB_ORDER } = {}
) {
  const table = normalizeMatrixRgbEntries(customRgb);
  const [iR, iG, iB] = rgbOrder;

  if (!isWireless) {
    const payload = new Uint8Array(HW_CUSTOM_RGB_BYTE_LENGTH);
    for (let mIdx = 0; mIdx < HW_MATRIX_KEY_COUNT; mIdx++) {
      const [r, g, b] = table[mIdx];
      const base = mIdx * 3;
      payload[base + iR] = r;
      payload[base + iG] = g;
      payload[base + iB] = b;
    }
    return { subCmd: 0, payload };
  }

  // Wireless RLE color grouping (up to 64 color groups, max 200 bytes = 0xC8)
  const groups = new Map();
  for (let mIdx = 0; mIdx < HW_MATRIX_KEY_COUNT; mIdx++) {
    const [r, g, b] = table[mIdx];
    if (r === 0 && g === 0 && b === 0) continue;
    const ch = [0, 0, 0];
    ch[iR] = r;
    ch[iG] = g;
    ch[iB] = b;
    const key = (ch[0] << 16) | (ch[1] << 8) | ch[2];
    let grp = groups.get(key);
    if (!grp) {
      if (groups.size >= 64) continue;
      grp = { ch, indices: [] };
      groups.set(key, grp);
    }
    grp.indices.push(mIdx);
  }

  if (groups.size === 0) {
    return { subCmd: 2, payload: new Uint8Array([0, 0, 0]) };
  }

  const bytes = [];
  for (const grp of groups.values()) {
    const recordLen = 4 + grp.indices.length;
    if (bytes.length + recordLen > 200) break;
    bytes.push(grp.ch[0], grp.ch[1], grp.ch[2], grp.indices.length, ...grp.indices);
  }

  return { subCmd: 1, payload: Uint8Array.from(bytes) };
}

/**
 * Builds the 60-byte (`0x3C`) LED & Sleep packet for `Fw=0` (`CDevRKKB::SendLED` @ `0x4143e0`).
 */
export function buildRkkbLedPacket({
  lighting = {},
  settings = {},
  rgbOrder = [0, 1, 2],
  lightHW = [0, 1, 2, 3, 4, 5],
} = {}) {
  const pkt = new Uint8Array(60);
  pkt[0] = RKKB_HEADER.LED_CONFIG[0]; // 0x02
  pkt[1] = RKKB_HEADER.LED_CONFIG[1]; // 0x29
  pkt[3] = 0x01;

  const briIdx = Math.max(0, Math.min(lightHW.length - 1, Math.round(Number(lighting.brightness ?? 4))));
  pkt[5] = (lightHW[briIdx] ?? briIdx) & 0xff;

  const [r, g, b] = hexToRgb(lighting.colorHex || lighting.color || "#00e0ff");
  const [iR, iG, iB] = rgbOrder;
  pkt[6 + iR] = r;
  pkt[6 + iG] = g;
  pkt[6 + iB] = b;

  pkt[9] = lighting.rainbow === false ? 0x01 : 0x00;
  pkt[10] = sleepMinutesToDctIndex(settings.sleepMinutes ?? 5) & 0xff;

  const zeroIdx =
    lighting.zeroIndex != null
      ? Number(lighting.zeroIndex)
      : Math.max(0, Number(lighting.modeId ?? lighting.mode ?? 1) - 1);
  pkt[14] = lighting.isOff ? 0x00 : (zeroIdx + 1) & 0xff;
  pkt[16] = Math.max(1, Math.min(5, Math.round(Number(lighting.speed ?? 3)))) & 0xff;

  return pkt;
}
