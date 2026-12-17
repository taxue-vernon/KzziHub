/**
 * KZZI RGB Keyboard (M HUB Web) — Hardware Macro Binary Compiler & Decompiler
 *
 * Exact port of:
 *  - `CDevG5KB::StMacro_To_HdMacro` @ `0x4111d0` & `FillMatrix` @ `0x411530` (Fw=1 & Fw=2, incl. K68 `0108`)
 *     Uploaded via `cmd 0x05` (wired, 200ms page delay) or `cmd 0x03` (wireless 512B blocks).
 *  - `CDevRKKB::StMacro_To_HdMacro` @ `0x413c30` & `SendMacro` @ `0x4147d0` (Fw=0, 1922B `[0x04, 0x00] + 10*192B`).
 */

import { HW_MACRO_MAX_BYTE_LENGTH, RKKB_HEADER } from "./constants.js";
import { vkToHid, hidToVk } from "./actions.js";

function encodeUtf16LeNoNull(str, maxBytes = 80) {
  const clean = String(str || "Macro");
  const maxChars = Math.min(clean.length, Math.floor(maxBytes / 2));
  const out = new Uint8Array(maxChars * 2);
  for (let i = 0; i < maxChars; i++) {
    const code = clean.charCodeAt(i);
    out[i * 2] = code & 0xff;
    out[i * 2 + 1] = (code >>> 8) & 0xff;
  }
  return out;
}

function decodeUtf16Le(bytes) {
  let out = "";
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    const code = bytes[i] | (bytes[i + 1] << 8);
    if (code === 0) break;
    out += String.fromCharCode(code);
  }
  return out;
}

/**
 * Normalizes a UI macro event list (which may store standalone `{ kind: "delay", delayMs }`
 * items after `{ kind: "keydown" | "keyup" | "mousedown" | "mouseup" }`) into paired
 * hardware action events `{ isUp, eventType, code, delayMs }`.
 *
 * `eventType` (`0x411290..0x411350`):
 *  - `1`: Keyboard key (`code` = USB HID Usage ID `0x04..0xE7`)
 *  - `2`: Mouse button (`code` = `0x01` L, `0x02` R, `0x04` M, `0x08` Back, `0x10` Forward)
 *  - `3`: Mouse wheel (`code` = int8 wheel delta)
 *  - `4`: Mouse move X (`code` = int8 dx)
 *  - `5`: Mouse move Y (`code` = int8 dy)
 */
export function normalizeMacroEvents(events = []) {
  const paired = [];

  for (const ev of events) {
    if (!ev) continue;
    const kind = String(ev.kind || ev.type || "").toLowerCase();

    if (kind === "delay" || kind === "wait") {
      const addMs = Math.max(0, Math.round(Number(ev.delayMs ?? ev.ms ?? 0)));
      if (paired.length > 0) {
        paired[paired.length - 1].delayMs = Math.min(
          0x0fffff,
          paired[paired.length - 1].delayMs + addMs
        );
      }
      continue;
    }

    const isUp = kind.endsWith("up") || Boolean(ev.isUp);
    let eventType = Number(ev.eventType) || 1;
    let code = 0;

    if (kind.startsWith("mouse") || ev.button != null) {
      eventType = 2;
      const btn = Number(ev.button ?? ev.code ?? 1);
      // Map button index 1..5 or bitmask 0x01..0x10
      code = btn <= 5 && ![1, 2, 4].includes(btn) ? (1 << (btn - 1)) & 0x1f : btn & 0xff;
      if (code === 0) code = 0x01;
    } else if (kind === "wheel") {
      eventType = 3;
      code = Number(ev.delta ?? ev.code ?? 1) & 0xff;
    } else {
      eventType = 1;
      code = Number(ev.hid ?? (ev.vk != null ? vkToHid(ev.vk) : ev.code) ?? 0x04) & 0xff;
    }

    const inlineDelay = Math.max(0, Math.min(0x0fffff, Math.round(Number(ev.delayMs ?? 0))));
    paired.push({
      isUp,
      eventType,
      code,
      delayMs: inlineDelay,
    });
  }

  return paired;
}

/**
 * Compiles a single macro object `{ name, events }` into a `CDevG5KB` (`Fw=1/2`) macro block:
 *  - `uint8 nameByteLen` (`chars * 2`, max `80`)
 *  - `uint8[nameByteLen] nameUtf16Le`
 *  - `4 * K` event bytes:
 *      `Byte 0 = (isUp ? 0x80 : 0x00) | ((eventType & 0x07) << 4) | ((delayMs >>> 16) & 0x0F)`
 *      `Byte 1 = (delayMs >>> 8) & 0xFF` (big-endian middle byte!)
 *      `Byte 2 = delayMs & 0xFF`         (big-endian low byte!)
 *      `Byte 3 = hidUsageOrMouseCode`
 */
export function compileMacroBlockG5(macro) {
  const nameBytes = encodeUtf16LeNoNull(macro?.name || "Macro", 80);
  const actions = normalizeMacroEvents(macro?.events || []);
  const block = new Uint8Array(1 + nameBytes.length + actions.length * 4);

  block[0] = nameBytes.length & 0xff;
  block.set(nameBytes, 1);

  let off = 1 + nameBytes.length;
  for (const act of actions) {
    const delay = Math.max(0, Math.min(0x0fffff, act.delayMs >>> 0));
    block[off] =
      (act.isUp ? 0x80 : 0x00) |
      ((act.eventType & 0x07) << 4) |
      ((delay >>> 16) & 0x0f);
    block[off + 1] = (delay >>> 8) & 0xff;
    block[off + 2] = delay & 0xff;
    block[off + 3] = act.code & 0xff;
    off += 4;
  }

  return block;
}

/**
 * Compiles an array of macros into the complete `Fw=1/2` (`CDevG5KB` / `CDev3632`)
 * hardware macro buffer (up to 4,096 bytes):
 *  - Header (`M * 4` bytes): `[uint16 LE blockOffset, uint16 LE blockLength]` for `i = 0..M-1`
 *  - Concatenated macro blocks starting at `M * 4`.
 */
export function compileMacroBufferG5(macros = []) {
  const list = Array.isArray(macros) ? macros.filter(Boolean).slice(0, 64) : [];
  if (list.length === 0) {
    return new Uint8Array(4); // Empty 4-byte directory terminator
  }

  const dirSize = list.length * 4;
  const blocks = [];
  let runningOffset = dirSize;

  for (const m of list) {
    const blk = compileMacroBlockG5(m);
    if (runningOffset + blk.length > HW_MACRO_MAX_BYTE_LENGTH) {
      break;
    }
    blocks.push({ offset: runningOffset, bytes: blk });
    runningOffset += blk.length;
  }

  const totalLen = Math.max(4, runningOffset);
  const out = new Uint8Array(totalLen);
  const view = new DataView(out.buffer);

  for (let i = 0; i < blocks.length; i++) {
    view.setUint16(i * 4, blocks[i].offset, true);
    view.setUint16(i * 4 + 2, blocks[i].bytes.length, true);
    out.set(blocks[i].bytes, blocks[i].offset);
  }

  return out;
}

/**
 * Decompiles a `Fw=1/2` hardware macro buffer back into UI macro objects
 * `{ id, name, loopMode, cycles, events }` (expanding non-zero `delayMs` into UI `{ kind: "delay" }` steps).
 */
export function decompileMacroBufferG5(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer || 0);
  if (bytes.length < 4) return [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  const firstOffset = view.getUint16(0, true);
  if (firstOffset < 4 || firstOffset > bytes.length || firstOffset % 4 !== 0) {
    return [];
  }

  const count = firstOffset / 4;
  const macros = [];

  for (let i = 0; i < count; i++) {
    const blkOffset = view.getUint16(i * 4, true);
    const blkLen = view.getUint16(i * 4 + 2, true);
    if (blkLen === 0 || blkOffset + blkLen > bytes.length) continue;

    const nameByteLen = bytes[blkOffset];
    if (1 + nameByteLen > blkLen) continue;
    const name = decodeUtf16Le(bytes.subarray(blkOffset + 1, blkOffset + 1 + nameByteLen)) || `Macro ${i + 1}`;

    const events = [];
    let p = blkOffset + 1 + nameByteLen;
    const end = blkOffset + blkLen;
    while (p + 4 <= end) {
      const b0 = bytes[p];
      const b1 = bytes[p + 1];
      const b2 = bytes[p + 2];
      const code = bytes[p + 3];
      p += 4;

      const isUp = (b0 & 0x80) !== 0;
      const eventType = (b0 >>> 4) & 0x07;
      const delayMs = (((b0 & 0x0f) << 16) | (b1 << 8) | b2) >>> 0;

      if (eventType === 2) {
        events.push({
          kind: isUp ? "mouseup" : "mousedown",
          button: code,
        });
      } else {
        const vk = hidToVk(code);
        events.push({
          kind: isUp ? "keyup" : "keydown",
          hid: code,
          vk,
        });
      }

      if (delayMs > 0) {
        events.push({ kind: "delay", delayMs });
      }
    }

    macros.push({
      id: `macro_hw_${i + 1}`,
      name,
      loopMode: 0,
      cycles: 1,
      events,
    });
  }

  return macros;
}

/**
 * Compiles macros for `Fw=0` (`CDevRKKB::StMacro_To_HdMacro` @ `0x413c30`, `SendMacro` @ `0x4147d0`):
 * Fixed 1,922-byte (`0x782`) payload = `[0x04, 0x00]` + 10 slots * 192 bytes (3-byte 10ms-tick events).
 */
export function compileMacroBufferRkkb(macros = []) {
  const out = new Uint8Array(1922);
  out[0] = RKKB_HEADER.MACRO_BUFFER[0];
  out[1] = RKKB_HEADER.MACRO_BUFFER[1];

  const list = Array.isArray(macros) ? macros.filter(Boolean).slice(0, 10) : [];
  for (let slot = 0; slot < list.length; slot++) {
    const base = 2 + slot * 192;
    const actions = normalizeMacroEvents(list[slot].events || []);
    let off = base;
    for (const act of actions) {
      if (off + 3 > base + 192) break;
      const ticks = Math.max(0, Math.min(0x07ff, Math.floor(act.delayMs / 10)));
      const isMouse = act.eventType === 2;
      out[off] = (act.isUp ? 0x80 : 0x00) | (ticks & 0x7f);
      out[off + 1] = (isMouse ? 0xf0 : 0x00) | ((ticks >>> 7) & 0x0f);
      out[off + 2] = act.code & 0xff;
      off += 3;
    }
  }

  return out;
}

/**
 * Measures exact compiled hardware macro buffer usage against the 4,096-byte (`Fw=1/2`)
 * or 1,920-byte (`Fw=0`) firmware limit, reporting any macros that would be silently dropped.
 */
export function measureMacroBufferUsage(macros = [], fwType = 1) {
  const list = Array.isArray(macros) ? macros.filter(Boolean).slice(0, 64) : [];
  if (fwType === 0) {
    const maxSlots = 10;
    const maxBytes = maxSlots * 192;
    const perMacroBytes = {};
    const droppedIds = [];
    const droppedNames = [];
    list.forEach((m, index) => {
      const fits = index < maxSlots;
      if (m.id) perMacroBytes[m.id] = { bytes: 192, fits };
      if (!fits) {
        if (m.id) droppedIds.push(m.id);
        droppedNames.push(m.name || `Macro ${index + 1}`);
      }
    });
    const usedBytes = Math.min(list.length, maxSlots) * 192;
    const totalNeededBytes = list.length * 192;
    return {
      usedBytes,
      totalNeededBytes,
      maxBytes,
      overflow: droppedNames.length > 0 || list.length > maxSlots,
      droppedCount: droppedNames.length,
      droppedIds,
      droppedNames,
      perMacroBytes,
      pct: Math.min(100, Math.round((totalNeededBytes / maxBytes) * 100)),
    };
  }

  const maxBytes = HW_MACRO_MAX_BYTE_LENGTH;
  if (list.length === 0) {
    return {
      usedBytes: 0,
      totalNeededBytes: 0,
      maxBytes,
      overflow: false,
      droppedCount: 0,
      droppedIds: [],
      droppedNames: [],
      perMacroBytes: {},
      pct: 0,
    };
  }

  const dirSize = list.length * 4;
  let usedBytes = dirSize;
  let totalNeededBytes = dirSize;
  let stopped = false;
  const perMacroBytes = {};
  const droppedIds = [];
  const droppedNames = [];

  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    const blkLen = compileMacroBlockG5(m).length;
    totalNeededBytes += blkLen;
    const fits = !stopped && usedBytes + blkLen <= maxBytes;
    if (fits) {
      usedBytes += blkLen;
    } else {
      stopped = true;
      if (m.id) droppedIds.push(m.id);
      droppedNames.push(m.name || `Macro ${i + 1}`);
    }
    if (m.id) perMacroBytes[m.id] = { bytes: blkLen, fits };
  }

  return {
    usedBytes,
    totalNeededBytes,
    maxBytes,
    overflow: totalNeededBytes > maxBytes || droppedNames.length > 0,
    droppedCount: droppedNames.length,
    droppedIds,
    droppedNames,
    perMacroBytes,
    pct: Math.min(100, Math.round((totalNeededBytes / maxBytes) * 100)),
  };
}
