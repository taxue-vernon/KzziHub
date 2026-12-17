import test from "node:test";
import assert from "node:assert/strict";

import {
  KzziHidClient,
  VirtualKzziDevice,
  encodeBindingToHwDword,
  decodeHwDwordToBinding,
  buildLayerMatrixBuffer,
  buildConfig128,
  parseConfig128,
  hasValidConfig128Signature,
  compileMacroBufferG5,
  decompileMacroBufferG5,
  measureMacroBufferUsage,
  exportProDct,
  parseProDct,
  HW_MACRO_MAX_BYTE_LENGTH,
  W3632_CMD,
} from "../src/protocol/index.js";
import { getDeviceByPid, getLayoutByPid, PRIMARY_DEVICE_PID } from "../src/data/index.js";

const k68Device = getDeviceByPid(PRIMARY_DEVICE_PID);
const k68Layout = getLayoutByPid(PRIMARY_DEVICE_PID);

test("Key binding DWORD encode/decode round-trip across action types", () => {
  const cases = [
    { type: 0x02, code1: 0x41, code2: 0 },             // A
    { type: 0x02, code1: 0xa2, code2: 0 },             // LCtrl
    { type: 0x02, code1: 0xfa, code2: 0 },             // FN1
    { type: 0x02, code1: 0xfb, code2: 0 },             // FN2
    { type: 0x09, code1: 0x01, code2: 0x00010006 },    // Ctrl+C
    { type: 0x09, code1: 0x01, code2: 0x00080019 },    // Cmd+V
    { type: 0x09, code1: 0x01, code2: 0x020000e9 },    // Volume Up
    { type: 0x09, code1: 0x01, code2: 0x07000025 },    // K68 Fn+LCtrl Num/F toggle
    { type: 0x01, code1: 0x11, code2: 0 },             // Mouse Left
    { type: 0x0a, code1: 0x02, code2: 0x00030002 },    // Macro #2, loop 0, 3 cycles
  ];
  for (const original of cases) {
    const dword = encodeBindingToHwDword(original, 1);
    const decoded = decodeHwDwordToBinding(dword, 1);
    assert.equal(decoded.type, original.type);
    assert.equal(decoded.code1, original.code1);
    assert.equal(decoded.code2 >>> 0, original.code2 >>> 0);
  }
});

test("buildLayerMatrixBuffer enforces FnNotToSet mirroring across upper layers", () => {
  const fnSlot = k68Layout.keys.find((k) => k.vkCode === 0xfa);
  assert.ok(fnSlot, "K68 layout must define FN1 key");
  const buf = buildLayerMatrixBuffer({
    layer: 1,
    layerBindings: { [fnSlot.slotIndex]: { type: 0x02, code1: 0x41, code2: 0 } },
    defaultLayerBindings: {},
    layout: k68Layout,
    fwType: 1,
    fnNotToSet: true,
  });
  assert.equal(buf.length, 504);
  const view = new DataView(buf.buffer);
  assert.equal(view.getUint32(fnSlot.matrixIndex * 4, true), 0x0000000d);
});

test("pro.dct export/import round-trip preserves 0x07000025 unless stripLegacyFnCtrl is set", () => {
  const toggle = { type: 9, code1: 1, code2: 0x07000025 };
  const customA = { type: 2, code1: 0x42, code2: 0 };
  const buf = exportProDct([
    { name: "Profile 1", layers: [{ 0: customA }, { 55: toggle }, { 55: toggle }, {}] },
  ], k68Layout);

  const preserved = parseProDct(buf, k68Layout);
  assert.equal(preserved.profiles[0].layers[0][0]?.code1, 0x42);
  assert.equal(preserved.profiles[0].layers[1][55]?.code2, 0x07000025);
  assert.equal(preserved.profiles[0].layers[2][55]?.code2, 0x07000025);

  const stripped = parseProDct(buf, k68Layout, { stripLegacyFnCtrl: true });
  assert.equal(stripped.profiles[0].layers[1][55], undefined);
  assert.equal(stripped.profiles[0].layers[2][55], undefined);
});

test("config128 Read-Modify-Write preserves signature and patches settings cleanly", () => {
  const base = new Uint8Array(128);
  base[126] = 0x5a;
  base[127] = 0xa5;
  const next = buildConfig128({
    baseCfg: base,
    fwType: 1,
    deviceMeta: k68Device,
    lighting: { modeId: 11, brightness: 3, speed: 2, direction: 1, rainbow: true },
    settings: { sleepMinutes: 10, tapEnabled: true, tapDelay: 35 },
  });
  assert.equal(hasValidConfig128Signature(next), true);
  const parsed = parseConfig128(next, 1, k68Device);
  assert.equal(parsed.lighting.brightness, 3);
  assert.equal(parsed.settings.sleepMinutes, 10);
  assert.equal(parsed.settings.tapEnabled, true);
  assert.equal(parsed.settings.tapDelay, 35);
});

test("Macro binary compiler round-trip and 4096B capacity overflow detection", () => {
  const sample = [
    {
      id: "m1",
      name: "CopyPaste",
      events: [
        { kind: "keydown", vk: 0x43, hid: 0x06 },
        { kind: "delay", delayMs: 40 },
        { kind: "keyup", vk: 0x43, hid: 0x06 },
      ],
    },
  ];
  const compiled = compileMacroBufferG5(sample);
  const decompiled = decompileMacroBufferG5(compiled);
  assert.equal(decompiled.length, 1);
  assert.equal(decompiled[0].name, "CopyPaste");
  assert.equal(decompiled[0].events[0].hid, 0x06);

  const bigEvents = Array.from({ length: 600 }, (_, i) => ({
    kind: i % 2 === 0 ? "keydown" : "keyup",
    vk: 0x41,
    hid: 0x04,
  }));
  const overflowing = [
    { id: "big1", name: "BigOne", events: bigEvents },
    { id: "big2", name: "BigTwo", events: bigEvents },
  ];
  const usage = measureMacroBufferUsage(overflowing, 1);
  assert.equal(usage.maxBytes, HW_MACRO_MAX_BYTE_LENGTH);
  assert.equal(usage.overflow, true);
  assert.equal(usage.droppedCount, 1);
  assert.deepEqual(usage.droppedIds, ["big2"]);
  assert.ok(usage.usedBytes <= HW_MACRO_MAX_BYTE_LENGTH);
  assert.ok(usage.totalNeededBytes > HW_MACRO_MAX_BYTE_LENGTH);
});

test("KzziHidClient skips auto battery probe on K68, skips PSD on wake, and patches config128", async () => {
  const packets = [];
  const client = new KzziHidClient({
    deviceMeta: k68Device,
    layout: k68Layout,
    onPacket: (pkt) => packets.push(pkt),
  });
  const virtual = new VirtualKzziDevice({ deviceMeta: k68Device, transportMode: "w3632" });
  await client.connectDevice(virtual);

  const batteryReadsOnConnect = packets.filter((p) => p.dir === "TX" && p.meta?.cmdId === W3632_CMD.READ_BATTERY);
  assert.equal(batteryReadsOnConnect.length, 0, "K68 should skip blocking battery probe on connect");

  // Wake read with skipPsd=true should NOT issue another PSD command (0x05)
  const beforeWake = packets.length;
  const wakeSnap = await client.readAll({ skipPsd: true });
  assert.equal(wakeSnap.online, true);
  assert.equal(wakeSnap.validSignature, true);
  const wakeTx = packets.slice(beforeWake).filter((p) => p.dir === "TX");
  assert.equal(wakeTx.some((p) => p.meta?.cmdId === W3632_CMD.READ_PSD), false, "Wake should reuse verified PSD");
  assert.equal(wakeTx.some((p) => p.meta?.cmdId === W3632_CMD.READ_BATTERY), false, "Wake should skip battery probe");

  // Single-key write + config128 byte patch round-trip
  await client.writeKeyBinding({ layer: 0, slotIndex: 0, binding: { type: 2, code1: 0x41, code2: 0 } });
  const patched = await client.patchConfig128Byte(30, 0x42, "TEST_PATCH");
  assert.equal(patched, true);
  const rawAfter = await client.readConfig128Raw();
  assert.equal(rawAfter[30], 0x42);

  // Read-only experimental readback probe on 2.4G wireless executes cleanly without throwing
  const probe24g = await client.probeExperimentalReadback();
  assert.equal(probe24g.transport, "24g");
  assert.equal(probe24g.keymap.cmdHex, "0x41");
  assert.equal(probe24g.macro.cmdHex, "0x43");

  await client.disconnect();

  // Also verify USB wired G5 transport + experimental readback probe (0x83/0x85)
  const wired = new VirtualKzziDevice({ deviceMeta: k68Device, transportMode: "g5" });
  await client.connectDevice(wired);
  const probeUsb = await client.probeExperimentalReadback();
  assert.equal(probeUsb.transport, "usb");
  assert.equal(probeUsb.keymap.cmdHex, "0x83");
  assert.equal(probeUsb.macro.cmdHex, "0x85");
  await client.disconnect();
});
