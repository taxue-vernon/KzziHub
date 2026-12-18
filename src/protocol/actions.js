/**
 * KZZI RGB Keyboard (M HUB Web) — 32-Bit Hardware Matrix & 16-Byte `.dct` KeySlot Action Codec
 *
 * Exact port of:
 *  - `CDevG5KB::keyinfo_to_hardware_code` @ `0x410a70` (Fw=1 & Fw=2, incl. KZZI K68 `0108`)
 *  - `CDevRKKB::keyinfo_to_hardware_code` @ `0x4137d0` (Fw=0)
 *  - `bswap32` helper @ `0x455c50`
 *  - `InitKBSeting` KeySlot builder @ `0x452d21..0x452e44`
 */

import {
  VK_TO_HID,
  HID_TO_VK,
  MODIFIER_INFO,
  HW_MATRIX_KEY_COUNT,
  HW_MATRIX_BYTE_LENGTH,
} from "./constants.js";

/**
 * 32-bit unsigned byte swap (`0x455c50` in `DeviceDriver.exe`):
 * converts big-endian `KB.ini` extended code `0x08030100` into wire uint32 LE `0x00010308`
 * (`[0x08, 0x03, 0x01, 0x00]`).
 */
export function bswap32(val) {
  const u = Number(val) >>> 0;
  return (
    (((u & 0xff) << 24) |
      ((u & 0xff00) << 8) |
      ((u >>> 8) & 0xff00) |
      ((u >>> 24) & 0xff)) >>>
    0
  );
}

export function vkToHid(vk) {
  const code = Number(vk) & 0xff;
  return VK_TO_HID[code] ?? 0x00;
}

export function hidToVk(hid) {
  const usage = Number(hid) & 0xff;
  return HID_TO_VK[usage] ?? 0x00;
}

export function vkToModifierMask(vk) {
  const code = Number(vk) & 0xff;
  const hit = MODIFIER_INFO.find((m) => m.vk === code || m.genericVk === code);
  return hit ? hit.mask : 0x00;
}

export function modifierMaskToVk(mask) {
  const m = Number(mask) & 0xff;
  const hit = MODIFIER_INFO.find((entry) => entry.mask === m);
  return hit ? hit.vk : 0x00;
}

export function modifierMaskToHid(mask) {
  const m = Number(mask) & 0xff;
  const hit = MODIFIER_INFO.find((entry) => entry.mask === m);
  return hit ? hit.hid : 0x00;
}

/**
 * `.dct` Multimedia subCode (`0x21..0x39`, actionType `0x03`/`0x04`) <-> Consumer HID Usage ID (`0x006F..0x022A`)
 * Verified @ `0x410bc0..0x410cb0` and against FN2 `K2..K13` in `0108\pro.dct`.
 */
export const DCT_MEDIA_SUB_TO_USAGE = Object.freeze({
  0x21: 0x0183, // Media Player
  0x22: 0x00cd, // Play / Pause
  0x23: 0x00b7, // Stop
  0x24: 0x00b6, // Previous Track
  0x25: 0x00b5, // Next Track
  0x26: 0x00e9, // Volume +
  0x27: 0x00ea, // Volume -
  0x28: 0x00e2, // Mute
  0x29: 0x006f, // Screen Brightness +
  0x2a: 0x0070, // Screen Brightness -
  0x30: 0x018a, // Mail
  0x31: 0x0192, // Calculator
  0x32: 0x0194, // My Computer / Explorer
  0x33: 0x0221, // Browser Search
  0x34: 0x0223, // Browser Home
  0x35: 0x0224, // Browser Back
  0x36: 0x0225, // Browser Forward
  0x37: 0x0226, // Browser Stop
  0x38: 0x0227, // Browser Refresh
  0x39: 0x022a, // Browser Favorites
});

export const CONSUMER_USAGE_TO_DCT_SUB = Object.freeze(
  Object.fromEntries(
    Object.entries(DCT_MEDIA_SUB_TO_USAGE).map(([sub, usage]) => [usage, Number(sub)])
  )
);

/**
 * Mouse subCode (`0x11..0x19`, native `actionType = 0x01` in `Catalog.KEY_ACTIONS` & `pro.dct`)
 * <-> `CDevG5KB` wire uint32 LE (`keyinfo_to_hardware_code` jump table `0x410fc4` @ `0x410a86..0x410b07`).
 */
const MOUSE_SUB_TABLE = Object.freeze([
  // [dctSubCode, g5HwDword, rkkbHwDword, legacyCode2]
  [0x11, 0x00010101, 0x0000f003, 0x01000001], // Mouse Left       -> wire 01 01 01 00
  [0x13, 0x00010201, 0x0000f103, 0x01000002], // Mouse Right      -> wire 01 02 01 00
  [0x12, 0x00010301, 0x0000f203, 0x01000004], // Mouse Middle     -> wire 01 03 01 00
  [0x15, 0x00010401, 0x0000f303, 0x01000008], // Mouse Back       -> wire 01 04 01 00
  [0x14, 0x00010501, 0x0000f403, 0x01000010], // Mouse Forward    -> wire 01 05 01 00
  [0x16, 0x32020101, 0x32020101, 0x00000000], // Double Click     -> wire 01 01 02 32
  [0x17, 0x32030101, 0x32030101, 0x00000000], // Triple Click     -> wire 01 01 03 32
  [0x18, 0x00000801, 0x0000f503, 0x01010000], // Wheel Scroll Up  -> wire 01 08 00 00
  [0x19, 0x00000901, 0x0000f603, 0x01ff0000], // Wheel Scroll Dn  -> wire 01 09 00 00
]);

/**
 * `.dct` Shortcut subCode (`0x40..0x9F`, actionType `0x06`/`0x07`) <-> `[modMask, hidUsage]`
 * Verified @ `0x410cc0..0x410df0`.
 */
const DCT_SHORTCUT_SUB_TO_COMBO = Object.freeze({
  0x40: [0x01, 0x1d], // Ctrl+Z
  0x41: [0x01, 0x1b], // Ctrl+X
  0x42: [0x01, 0x06], // Ctrl+C
  0x43: [0x01, 0x19], // Ctrl+V
  0x44: [0x01, 0x04], // Ctrl+A
  0x45: [0x01, 0x16], // Ctrl+S
  0x46: [0x01, 0x09], // Ctrl+F
  0x47: [0x08, 0x07], // Win+D (Desktop)
  0x48: [0x08, 0x0f], // Win+L (Lock PC)
  0x49: [0x08, 0x2b], // Win+Tab (Task View)
  0x4a: [0x08, 0x08], // Win+E (Explorer)
  0x4b: [0x08, 0x15], // Win+R (Run)
  0x4c: [0x0c, 0x16], // Win+Shift+S / Alt+Win
  0x4d: [0x08, 0x0c], // Win+I (Settings)
  0x4e: [0x03, 0x29], // Ctrl+Shift+Esc (Task Manager)
  0x4f: [0x04, 0x3d], // Alt+F4 (Close Window)
});

/**
 * UI loopMode (`0`=fixed cycles, `1`=until key release, `2`=until any key press)
 *  -> Hardware `CDevG5KB` macro trigger byte 1 (`0x01`=repeat N, `0x04`=until key release, `0x02`=until any key)
 */
export function uiMacroLoopToHwLoop(uiLoopMode) {
  const m = Number(uiLoopMode) & 0xff;
  if (m === 1 || m === 0x04) return 0x04; // Hold until key released
  if (m === 2 || m === 0x02) return 0x02; // Loop until any key pressed
  return 0x01; // Fixed cycle count
}

export function hwMacroLoopToUiLoop(hwLoopMode) {
  const m = Number(hwLoopMode) & 0xff;
  if (m === 0x04) return 1;
  if (m === 0x02) return 2;
  return 0;
}

/**
 * Encodes a UI / `KB.ini` key binding `{ type, code1, code2 }` into the exact 32-bit
 * unsigned little-endian hardware matrix DWORD (`uint32 LE`) written via `cmd 0x03` (wired)
 * or `cmd 0x01` (wireless) on `Fw=1/2`, or `[0x01/0x10, 0xF8]` on `Fw=0`.
 */
export function encodeBindingToHwDword(binding, fwType = 1) {
  if (!binding) return 0x00000000;
  const type = Number(binding.type ?? 0) & 0xff;
  const code1 = Number(binding.code1 ?? 0) & 0xff;
  const code2 = Number(binding.code2 ?? 0) >>> 0;

  // 0x00: Disable Key -> 0x00000000
  if (type === 0x00) {
    return 0x00000000;
  }

  // 0x01: Native Mouse Action (`code1 = 0x11..0x19`, matching `Catalog.KEY_ACTIONS` & `pro.dct`)
  if (type === 0x01) {
    const hit = MOUSE_SUB_TABLE.find((row) => row[0] === code1);
    if (hit) return (fwType === 0 ? hit[2] : hit[1]) >>> 0;
    return 0x00010101;
  }

  // 0x02: Standard Key / Modifier / Layer Switch (VK code in code1)
  if (type === 0x02) {
    // FN1 (`0xFA`) & FN2 (`0xFB`)
    if (code1 === 0xfa) {
      return fwType === 0 ? 0x00b00000 : 0x0000000d; // [0x0D, 0x00, 0x00, 0x00]
    }
    if (code1 === 0xfb) {
      return fwType === 0 ? 0x00b10000 : 0x0000010d; // [0x0D, 0x01, 0x00, 0x00]
    }
    if (code1 === 0xfc) {
      return 0x0000020d;
    }

    // Single modifier key (`LCtrl..RWin`): `[0x00, modMask, 0x00, hidMod]`
    const modMask = vkToModifierMask(code1);
    if (modMask !== 0 && code2 === 0) {
      const hidMod = modifierMaskToHid(modMask) || vkToHid(code1);
      return (((hidMod & 0xff) << 24) | ((modMask & 0xff) << 8)) >>> 0;
    }

    const hid = vkToHid(code1);
    return ((hid & 0xff) << 24) >>> 0; // [0x00, 0x00, 0x00, hid]
  }

  // 0x03 / 0x04: Consumer Multimedia by `.dct` subCode or 16-bit Consumer Usage
  if (type === 0x03 || type === 0x04) {
    const usage = DCT_MEDIA_SUB_TO_USAGE[code1] ?? (code2 & 0xffff);
    const lowTag = fwType === 0 ? 0x01 : 0x02;
    return (
      (((usage & 0xff) << 24) |
        (((usage >>> 8) & 0xff) << 16) |
        lowTag) >>>
      0
    );
  }

  // 0x05 / 0x0A: Macro Trigger -> `[0x03, hwLoopMode, repeatCount, macroIdx0]`
  if (type === 0x05 || type === 0x0a) {
    let macroIdx0 = Math.max(0, (code1 || 1) - 1) & 0xff;
    let uiLoop = 0;
    let cycles = 1;
    if (code2 !== 0) {
      cycles = Math.max(1, (code2 >>> 16) & 0xff);
      uiLoop = (code2 >>> 8) & 0xff;
      const lowIdx = code2 & 0xff;
      if (lowIdx > 0 && code1 === 1) {
        macroIdx0 = (lowIdx - 1) & 0xff;
      }
    }
    if (binding.macroIndex != null) {
      macroIdx0 = Number(binding.macroIndex) & 0xff;
    }
    if (binding.loopMode != null) {
      uiLoop = Number(binding.loopMode) & 0xff;
    }
    if (binding.cycles != null) {
      cycles = Math.max(1, Number(binding.cycles) & 0xff);
    }
    const hwLoop = uiMacroLoopToHwLoop(uiLoop);
    if (fwType === 0) {
      return (((cycles & 0xff) << 24) | ((hwLoop & 0xff) << 16) | ((macroIdx0 & 0xff) << 8) | 0x02) >>> 0;
    }
    return (((macroIdx0 & 0xff) << 24) | ((cycles & 0xff) << 16) | ((hwLoop & 0xff) << 8) | 0x03) >>> 0;
  }

  // 0x08: Internal `.dct` command (`0xA2` = Disable, `0xA6` = Profile Switch)
  if (type === 0x08) {
    if (code1 === 0xa2) return 0x00000000;
    if (code1 === 0xa6) return (((code2 & 0xff) << 8) | 0x0a) >>> 0;
    return code2 >>> 0;
  }

  // 0x09: Extended 32-bit `KB.ini` / `Catalog.KEY_ACTIONS` Tuple
  if (type === 0x09) {
    // 1. Backward-compat fallback if legacy `0x01000001..0x01FF0000` mouse code2 is passed
    const mouseHit = MOUSE_SUB_TABLE.find((row) => row[3] !== 0 && row[3] === code2);
    if (mouseHit) {
      return (fwType === 0 ? mouseHit[2] : mouseHit[1]) >>> 0;
    }

    // 2. When `code1 === 0x00`: `code2` is already little-endian hardware DWORD
    if (code1 === 0x00) {
      return code2 >>> 0;
    }

    // 3. Standard `KB.ini` `[KEY]/[FN1]/[FN2]` `0x09, 0x01, X`:
    //    `DeviceDriver.exe` `0x455c50` performs `bswap32(X)`!
    //    Verify all cases:
    //      - Combo `0x00010006` (Ctrl+C): `bswap32` -> `0x06000100` (`[0x00, 0x01, 0x00, 0x06]`)!
    //      - Multimedia `0x020000CD` (Play/Pause): `bswap32` -> `0xCD000002` (`[0x02, 0x00, 0x00, 0xCD]`)!
    //      - Internal LED `0x08030100` (Bri+): `bswap32` -> `0x00010308` (`[0x08, 0x03, 0x01, 0x00]`)!
    //      - System/BT/Layout `0x07000020` (Win Mode): `bswap32` -> `0x20000007` (`[0x07, 0x00, 0x00, 0x20]`)!
    const swapped = bswap32(code2);
    if (fwType === 0 && (swapped & 0xff) === 0x02) {
      // On Fw=0 (`CDevRKKB`), multimedia tag byte [0] is 0x01 instead of 0x02
      return ((swapped & 0xffffff00) | 0x01) >>> 0;
    }
    return swapped;
  }

  // 0x0B: Open URL (`RK_WWW`)
  if (type === 0x0b) {
    return (code2 || 0x0000000a) >>> 0;
  }

  return code2 >>> 0;
}

/**
 * Decodes a 32-bit unsigned little-endian hardware matrix DWORD back into a normalized
 * UI `{ type, code1, code2 }` binding tuple matching `Catalog.KEY_ACTIONS`.
 */
export function decodeHwDwordToBinding(dword, fwType = 1) {
  const u = Number(dword) >>> 0;
  if (u === 0x00000000) {
    return { type: 0x00, code1: 0x00, code2: 0x00 };
  }

  const b0 = u & 0xff;
  const b1 = (u >>> 8) & 0xff;
  const b2 = (u >>> 16) & 0xff;
  const b3 = (u >>> 24) & 0xff;

  // Fw=0 special mouse / FN1 codes
  if (fwType === 0) {
    if (u === 0x00b00000) return { type: 0x02, code1: 0xfa, code2: 0 };
    if (u === 0x00b10000) return { type: 0x02, code1: 0xfb, code2: 0 };
    const mHit0 = MOUSE_SUB_TABLE.find((row) => row[2] === u);
    if (mHit0) return { type: 0x01, code1: mHit0[0], code2: 0 };
    if (b0 === 0x01 && b1 === 0x00) {
      const usage = (b2 << 8) | b3;
      return { type: 0x09, code1: 0x01, code2: (0x02000000 | usage) >>> 0 };
    }
  }

  // Standard key / modifier / combo (`b0 === 0x00`)
  if (b0 === 0x00) {
    const hid = b3 || b2;
    if (b1 === 0x00) {
      const vk = hidToVk(hid);
      if (vk) return { type: 0x02, code1: vk, code2: 0 };
    }
    // Single modifier `[0x00, modMask, 0x00, hidMod]`
    const singleModVk = modifierMaskToVk(b1);
    if (singleModVk && (b3 === modifierMaskToHid(b1) || b3 === 0) && b2 === 0) {
      return { type: 0x02, code1: singleModVk, code2: 0 };
    }
    // Modifier + Key Combo -> `{ type: 0x09, code1: 0x01, code2: (modMask << 16) | hid }`
    return {
      type: 0x09,
      code1: 0x01,
      code2: (((b1 & 0xff) << 16) | (hid & 0xff)) >>> 0,
    };
  }

  // Layer switch (`b0 === 0x0D`)
  if (b0 === 0x0d) {
    if (b1 === 0x00) return { type: 0x02, code1: 0xfa, code2: 0 }; // FN1
    if (b1 === 0x01) return { type: 0x02, code1: 0xfb, code2: 0 }; // FN2
  }

  // Mouse (`b0 === 0x01`) -> native `{ type: 0x01, code1: 0x11..0x19, code2: 0 }`
  if (b0 === 0x01) {
    const mHit = MOUSE_SUB_TABLE.find((row) => row[1] === u);
    if (mHit) return { type: 0x01, code1: mHit[0], code2: 0 };
  }

  // Macro (`b0 === 0x03`)
  if (b0 === 0x03) {
    const uiLoop = hwMacroLoopToUiLoop(b1);
    const cycles = Math.max(1, b2);
    const idx1 = b3 + 1;
    return {
      type: 0x0a,
      code1: idx1,
      code2: (((cycles & 0xff) << 16) | ((uiLoop & 0xff) << 8) | (idx1 & 0xff)) >>> 0,
      macroIndex: b3,
      loopMode: uiLoop,
      cycles,
    };
  }

  // Consumer (`b0 === 0x02`), System (`0x07`), Internal LED (`0x08`), Profile (`0x0A`), etc.
  return {
    type: 0x09,
    code1: 0x01,
    code2: bswap32(u),
  };
}

/**
 * Replaces the old K68 factory Fn+LCtrl toggle in imported layer maps.
 */
export function stripLegacyFnCtrlToggle(layers, layout) {
  if (String(layout?.pid).toUpperCase() !== "0108") return false;
  const key = layout.keys?.find(({ slotIndex }) => slotIndex === 55);
  if (key?.id !== "K56") return false;

  let changed = false;
  for (const layer of [1, 2]) {
    const bindings = layers?.[layer];
    const binding = bindings?.[key.slotIndex];
    if (binding?.type === 9 && binding.code1 === 1 && binding.code2 === 0x07000025) {
      bindings[key.slotIndex] = { type: 2, code1: 0xa2, code2: 0 };
      changed = true;
    }
  }
  return changed;
}

/**
 * Builds a complete 504-byte (`126 * uint32 LE`) hardware matrix buffer for one layer (`0..3`),
 * automatically enforcing the `FnNotToSet` rule (`0x4116df`) so `Fn` (`0xFA`) on Default layer
 * stays mirrored across FN1, FN2, and Tap.
 */
export function buildLayerMatrixBuffer({
  layer = 0,
  layerBindings = {},
  defaultLayerBindings = null,
  layout = null,
  fwType = 1,
  fnNotToSet = true,
}) {
  const buf = new Uint8Array(HW_MATRIX_BYTE_LENGTH);
  const view = new DataView(buf.buffer);
  const keys = layout?.keys || [];

  for (let slot = 0; slot < keys.length; slot++) {
    const keyDef = keys[slot];
    const mIdx =
      layer === 1 && keyDef.fn1MatrixIndex != null
        ? keyDef.fn1MatrixIndex
        : layer === 2 && keyDef.fn2MatrixIndex != null
          ? keyDef.fn2MatrixIndex
          : keyDef.matrixIndex;

    if (mIdx == null || mIdx < 0 || mIdx >= HW_MATRIX_KEY_COUNT) continue;

    // Determine effective binding for this key on this layer
    let binding = layerBindings?.[slot];
    if (!binding) {
      if (layer === 0) {
        binding = keyDef.defaultAction || { type: 0x02, code1: keyDef.vkCode || 0, code2: 0 };
      } else if (layer === 1) {
        binding = keyDef.fn1Action || null;
      } else if (layer === 2) {
        binding = keyDef.fn2Action || null;
      } else {
        // Layer 3 (Tap): unset keys remain 0x00000000 in Tap matrix
        binding = null;
      }
    }

    const dword = binding ? encodeBindingToHwDword(binding, fwType) : 0x00000000;
    view.setUint32(mIdx * 4, dword, true);
  }

  // Allow direct matrixIndex overrides if caller passed `{ byMatrixIndex: { [mIdx]: binding } }`
  if (layerBindings && typeof layerBindings === "object" && layerBindings.byMatrixIndex) {
    for (const [mKey, bVal] of Object.entries(layerBindings.byMatrixIndex)) {
      const mIdx = Number(mKey);
      if (mIdx >= 0 && mIdx < HW_MATRIX_KEY_COUNT && bVal) {
        view.setUint32(mIdx * 4, encodeBindingToHwDword(bVal, fwType), true);
      }
    }
  }

  // `FnNotToSet` rule (@ 0x4116df): mirror Default layer's FN1 (`0xFA`) and FN2 (`0xFB`) keys onto layers 1..3
  if (fnNotToSet && layer > 0 && keys.length > 0) {
    for (let slot = 0; slot < keys.length; slot++) {
      const keyDef = keys[slot];
      const defB =
        defaultLayerBindings?.[slot] ||
        keyDef.defaultAction || { type: 0x02, code1: keyDef.vkCode || 0, code2: 0 };
      if (defB && defB.type === 0x02 && (defB.code1 === 0xfa || defB.code1 === 0xfb)) {
        const mIdx = keyDef.matrixIndex;
        if (mIdx != null && mIdx >= 0 && mIdx < HW_MATRIX_KEY_COUNT) {
          const fnDword =
            defB.code1 === 0xfb
              ? fwType === 0
                ? 0x00b10000
                : 0x0000010d
              : fwType === 0
                ? 0x00b00000
                : 0x0000000d;
          view.setUint32(mIdx * 4, fnDword, true);
        }
      }
    }
  }

  return buf;
}

/**
 * Decodes a 504-byte (`126 * uint32 LE`) hardware key matrix buffer back into a sparse
 * `{ [slotIndex]: { type, code1, code2, ... } }` overrides map matching `app.js` profiles.
 * Entries that match the factory default DWORD for `(keyDef, layer, fwType)` are omitted
 * so unmodified keys stay clean (no false remapped badges).
 */
export function parseLayerMatrixBuffer(
  matrix504,
  { layer = 0, layout = null, fwType = 1, fnNotToSet = true, defaultLayerBindings = null } = {}
) {
  const bytes = matrix504 instanceof Uint8Array ? matrix504 : new Uint8Array(matrix504 || 0);
  const overrides = {};
  if (bytes.length < 4 || !layout?.keys?.length) return overrides;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  for (let slot = 0; slot < layout.keys.length; slot++) {
    const keyDef = layout.keys[slot];
    const mIdx =
      layer === 1 && keyDef.fn1MatrixIndex != null
        ? keyDef.fn1MatrixIndex
        : layer === 2 && keyDef.fn2MatrixIndex != null
          ? keyDef.fn2MatrixIndex
          : keyDef.matrixIndex;
    if (mIdx == null || mIdx < 0 || mIdx * 4 + 4 > bytes.length) continue;

    const dword = view.getUint32(mIdx * 4, true);

    let factoryBinding = null;
    if (layer === 0) {
      factoryBinding = keyDef.defaultAction || { type: 0x02, code1: keyDef.vkCode || 0, code2: 0 };
    } else {
      const defB =
        defaultLayerBindings?.[slot] ||
        keyDef.defaultAction || { type: 0x02, code1: keyDef.vkCode || 0, code2: 0 };
      const isMirroredFn =
        fnNotToSet && defB && defB.type === 0x02 && (defB.code1 === 0xfa || defB.code1 === 0xfb);
      if (isMirroredFn) {
        factoryBinding = defB;
      } else if (layer === 1) {
        factoryBinding = keyDef.fn1Action || null;
      } else if (layer === 2) {
        factoryBinding = keyDef.fn2Action || null;
      } else {
        factoryBinding = null;
      }
    }

    const factoryDword = factoryBinding ? encodeBindingToHwDword(factoryBinding, fwType) : 0x00000000;
    if (dword === factoryDword) continue;

    overrides[keyDef.slotIndex ?? slot] = decodeHwDwordToBinding(dword, fwType);
  }

  return overrides;
}

/**
 * Decodes a 16-byte `KeySlot` record from `pro.dct` (`+0x38 + layer*0x840 + slot*16`)
 * into a normalized UI `{ type, code1, code2 }` binding tuple (or `null` if unset/empty).
 *
 * Verified byte-for-byte against `%LOCALAPPDATA%\KZZIRGB\0108\pro.dct`.
 */
export function decodeDctSlotToBinding(slotBytes) {
  if (!slotBytes || slotBytes.length < 16) return null;
  const view = new DataView(slotBytes.buffer, slotBytes.byteOffset, 16);

  const subCode = slotBytes[0] | (slotBytes[1] << 8) | (slotBytes[2] << 16);
  const actionType = slotBytes[3];
  const macRepeat = slotBytes[6];
  const macLoop = slotBytes[7];
  const modMask = slotBytes[8];
  const vk1 = slotBytes[9];
  const modVkDisp = slotBytes[11];
  const rawParam32 = view.getUint32(12, true);

  // 0x00: Unset / Empty slot (e.g. unconfigured Tap layer keys in 0108/pro.dct)
  if (actionType === 0x00) {
    return null;
  }

  // 0x01: Mouse action (`subCode = 0x11..0x19`, native `Catalog.KEY_ACTIONS` tuple `[0x01, subCode, 0]`)
  if (actionType === 0x01) {
    return { type: 0x01, code1: subCode & 0xff, code2: 0 };
  }

  // 0x02: Standard VK / Single Modifier / Modifier+Key Combo
  if (actionType === 0x02) {
    if (modMask === 0) {
      if (vk1 === 0) return null;
      return { type: 0x02, code1: vk1, code2: 0 };
    }
    // Single modifier key (`vk1 === 0 && modMask !== 0`, e.g. LShift/LCtrl/LWin/LAlt)
    if (vk1 === 0) {
      const vk = modifierMaskToVk(modMask) || modVkDisp || 0xa2;
      return { type: 0x02, code1: vk, code2: 0 };
    }
    // Modifier + key combo -> `{ type: 0x09, code1: 0x01, code2: (modMask << 16) | hid }`
    const hid = vkToHid(vk1);
    return {
      type: 0x09,
      code1: 0x01,
      code2: (((modMask & 0xff) << 16) | (hid & 0xff)) >>> 0,
    };
  }

  // 0x03 / 0x04: Multimedia / Consumer (`subCode = 0x21..0x39`, e.g. FN2 K2..K13 in 0108/pro.dct)
  if (actionType === 0x03 || actionType === 0x04) {
    const usage = DCT_MEDIA_SUB_TO_USAGE[subCode] ?? (rawParam32 & 0xffff);
    return {
      type: 0x09,
      code1: 0x01,
      code2: (0x02000000 | (usage & 0xffff)) >>> 0,
    };
  }

  // 0x05: Macro Trigger (`+0x08..+0x0B` = dwMacroID, `+0x06` = repeat, `+0x07` = loopMode)
  if (actionType === 0x05) {
    const macroDctId = view.getUint32(8, true);
    const cycles = Math.max(1, macRepeat || 1);
    // In pro.dct: 0=repeat count, 1=until any key, 2=until key release
    const uiLoop = macLoop === 2 ? 1 : macLoop === 1 ? 2 : 0;
    const idx1 = 1;
    return {
      type: 0x0a,
      code1: idx1,
      code2: (((cycles & 0xff) << 16) | ((uiLoop & 0xff) << 8) | idx1) >>> 0,
      macroDctId,
      cycles,
      loopMode: uiLoop,
    };
  }

  // 0x06 / 0x07: Windows / Office Shortcut (`subCode = 0x40..0x9F`)
  if (actionType === 0x06 || actionType === 0x07) {
    const combo = DCT_SHORTCUT_SUB_TO_COMBO[subCode];
    if (combo) {
      return {
        type: 0x09,
        code1: 0x01,
        code2: (((combo[0] & 0xff) << 16) | (combo[1] & 0xff)) >>> 0,
      };
    }
    return { type: 0x09, code1: 0x01, code2: rawParam32 >>> 0 };
  }

  // 0x08: Internal Action (`0xA2` = Disable Key, `0xA6` = Profile Switch)
  if (actionType === 0x08) {
    if (subCode === 0xa2) {
      return { type: 0x00, code1: 0x00, code2: 0x00 };
    }
    if (subCode === 0xa6) {
      return {
        type: 0x09,
        code1: 0x01,
        code2: (0x0a000000 | ((rawParam32 & 0xff) << 16)) >>> 0,
      };
    }
    return { type: 0x09, code1: 0x01, code2: bswap32(rawParam32) };
  }

  // 0x09: Extended 32-bit `KB.ini` Action (`subCode = 0x01` -> big-endian `rawParam32`)
  if (actionType === 0x09) {
    return {
      type: 0x09,
      code1: (subCode & 0xff) || 0x01,
      code2: rawParam32 >>> 0,
    };
  }

  // 0x0A: Direct Macro / Custom
  if (actionType === 0x0a) {
    return {
      type: 0x0a,
      code1: (subCode & 0xff) || 0x01,
      code2: rawParam32 >>> 0,
    };
  }

  // 0x0B: Open URL (`RK_WWW`)
  if (actionType === 0x0b) {
    return {
      type: 0x0b,
      code1: 0x00,
      code2: rawParam32 || 0x0a,
    };
  }

  return null;
}

/**
 * Encodes a UI `{ type, code1, code2 }` binding tuple into an authentic 16-byte `pro.dct`
 * `KeySlot` record matching `DeviceDriver.exe` (`0x452d21..0x452e44`).
 */
export function encodeBindingToDctSlot(binding, keyDef = null) {
  const slot = new Uint8Array(16);
  const view = new DataView(slot.buffer);

  if (keyDef) {
    slot[4] = (keyDef.matrixIndex ?? 0) & 0xff;
    slot[5] = (keyDef.fn1MatrixIndex ?? keyDef.matrixIndex ?? 0) & 0xff;
    slot[6] = (keyDef.fn2MatrixIndex ?? keyDef.matrixIndex ?? 0) & 0xff;
  }

  // Unset / empty Tap layer slot -> all zeros (`actionType = 0x00`)
  if (!binding) {
    return slot;
  }

  const type = Number(binding.type ?? 0) & 0xff;
  const code1 = Number(binding.code1 ?? 0) & 0xff;
  const code2 = Number(binding.code2 ?? 0) >>> 0;

  // Disable Key -> `.dct` `actionType = 0x08, subCode = 0xA2`
  if (type === 0x00) {
    slot[0] = 0xa2;
    slot[3] = 0x08;
    return slot;
  }

  // Native Mouse Action (`type = 0x01, code1 = 0x11..0x19`)
  if (type === 0x01) {
    slot[0] = code1 & 0xff;
    slot[3] = 0x01;
    return slot;
  }

  // Standard VK / Modifier (`type = 0x02`)
  if (type === 0x02) {
    slot[3] = 0x02;
    const modMask = vkToModifierMask(code1);
    if (modMask !== 0 && code1 !== 0xfa && code1 !== 0xfb) {
      // Note: `InitKBSeting` @ `0x452d34` stores `vkCode1 = code1` directly for `[KEY]`,
      // while user-assigned single modifiers store `modMask` at [8] and display VK at [11].
      // Both decode identically in `CDevG5KB::keyinfo_to_hardware_code`!
      slot[9] = code1;
    } else {
      slot[9] = code1;
    }
    return slot;
  }

  // Macro Trigger (`type = 0x0A` or `0x05`) -> `.dct` `actionType = 0x05`
  if (type === 0x0a || type === 0x05) {
    const cycles = Math.max(1, ((code2 >>> 16) & 0xff) || binding.cycles || 1);
    const uiLoop = binding.loopMode ?? ((code2 >>> 8) & 0xff);
    const dctLoop = uiLoop === 1 ? 2 : uiLoop === 2 ? 1 : 0;
    slot[3] = 0x05;
    slot[6] = cycles & 0xff;
    slot[7] = dctLoop & 0xff;
    view.setUint32(8, Number(binding.macroDctId ?? code1 ?? 1) >>> 0, true);
    return slot;
  }

  // Extended `0x09` tuples -> map Consumer / Combo to native `.dct` types when applicable,
  // or preserve `actionType = 0x09, subCode = 0x01, rawParam32 = code2`!
  if (type === 0x09) {
    // Legacy Mouse (`0x01000001..0x01FF0000`) -> `.dct` `actionType = 0x01, subCode = 0x11..0x19`
    const mHit = MOUSE_SUB_TABLE.find((row) => row[3] !== 0 && row[3] === code2);
    if (mHit) {
      slot[0] = mHit[0];
      slot[3] = 0x01;
      return slot;
    }

    // Consumer Multimedia (`0x0200XXXX`) -> `.dct` `actionType = 0x03` if in `0x21..0x39`, else `0x09`
    if ((code2 >>> 24) === 0x02) {
      const usage = code2 & 0xffff;
      const dctSub = CONSUMER_USAGE_TO_DCT_SUB[usage];
      if (dctSub) {
        slot[0] = dctSub;
        slot[3] = 0x03;
        return slot;
      }
    }

    // Modifier + Key Combo (`0x00MM00HH`) -> `.dct` `actionType = 0x02, modMask = MM, vkCode1 = VK(HH)`
    if ((code2 >>> 24) === 0x00 && ((code2 >>> 16) & 0xff) !== 0) {
      const modMask = (code2 >>> 16) & 0xff;
      const hid = code2 & 0xff;
      const vk = hidToVk(hid);
      if (vk) {
        slot[3] = 0x02;
        slot[8] = modMask;
        slot[9] = vk;
        return slot;
      }
    }

    // All other `0x09` extended codes (LED controls `0x08...`, BT/Win/Mac `0x07...`)
    slot[0] = code1 || 0x01;
    slot[3] = 0x09;
    view.setUint32(12, code2 >>> 0, true);
    return slot;
  }

  // Open URL (`0x0B`)
  if (type === 0x0b) {
    slot[3] = 0x0b;
    view.setUint32(12, (code2 || 0x0a) >>> 0, true);
    return slot;
  }

  slot[0] = code1;
  slot[3] = type;
  view.setUint32(12, code2 >>> 0, true);
  return slot;
}
