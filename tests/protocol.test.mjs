import test from "node:test";
import assert from "node:assert/strict";

import {
  KzziHidClient,
  VirtualKzziDevice,
  Wireless3632Transport,
  computeWirelessChecksum,
  encodeBindingToHwDword,
  decodeHwDwordToBinding,
  buildLayerMatrixBuffer,
  parseLayerMatrixBuffer,
  buildConfig128,
  parseConfig128,
  hasValidConfig128Signature,
  buildPaletteBuffer,
  parsePaletteBuffer,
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

test("Wireless3632Transport.read heals 2.4G RF drops & bad checksums across retries and fast-fails empty reads", async () => {
  const expected = new Uint8Array(504);
  for (let i = 0; i < expected.length; i++) expected[i] = (i * 37 + 11) & 0xff;

  const listeners = new Set();
  let reqCount = 0;
  let emptyReqCount = 0;

  const mockHid = {
    opened: true,
    async open() { this.opened = true; },
    async close() {},
    addEventListener(type, fn) { if (type === "inputreport") listeners.add(fn); },
    removeEventListener(type, fn) { if (type === "inputreport") listeners.delete(fn); },
    async sendReport(reportId, data) {
      const cmd = data[0];
      if (cmd === 0x49) {
        emptyReqCount++;
        return; // Simulate unsupported opcode -> 0 packets returned
      }
      const attempt = reqCount++;
      const totalPkts = 36;
      for (let i = 0; i < totalPkts; i++) {
        // Attempt 0 drops packets 15 and 29 (mirroring real K68 34/36 capture)
        if (attempt === 0 && (i === 15 || i === 29)) continue;
        // Attempt 1 drops packet 5 and also corrupts checksum on packet 10
        if (attempt === 1 && i === 5) continue;
        const frame20 = new Uint8Array(20);
        frame20[0] = 0x13;
        frame20[1] = cmd;
        frame20[2] = totalPkts;
        frame20[3] = i;
        frame20[4] = (0x01 << 4) | 14; // subCmd = 1, chunkLen = 14
        frame20.set(expected.subarray(i * 14, i * 14 + 14), 5);
        frame20[19] = computeWirelessChecksum(frame20);
        if (attempt === 1 && i === 10) frame20[19] ^= 0xff; // corrupted checksum
        const payload19 = frame20.subarray(1);
        queueMicrotask(() => {
          const dv = new DataView(payload19.buffer, payload19.byteOffset, payload19.byteLength);
          for (const fn of listeners) fn({ reportId: 0x13, data: dv });
        });
      }
    },
  };

  const transport = new Wireless3632Transport(mockHid, { fastTiming: true });
  await transport.open();

  const recovered = await transport.read(0x41, 504, {
    argByte4: 0x10,
    maxRetries: 4,
    maxEmptyRetries: 1,
    timeoutMs: 80,
  });
  assert.deepEqual(Array.from(recovered), Array.from(expected), "Recovered 504B matrix must match byte-for-byte");
  assert.equal(recovered._meta.attempts, 2);
  assert.equal(recovered._meta.totalPkts, 36);
  assert.equal(recovered._meta.subCmd, 1);

  await assert.rejects(
    () => transport.read(0x49, 420, { maxRetries: 4, maxEmptyRetries: 1, timeoutMs: 25 }),
    /W3632_TIMEOUT/
  );
  assert.equal(emptyReqCount, 2, "maxEmptyRetries=1 must stop after 2 attempts when 0 packets arrive");

  await transport.close();
});

test("Full hardware readback round-trips 4 keymap layers, multi-block macros, custom RGB & palettes on 2.4G and USB", async () => {
  // 1. Direct decoder sanity checks
  const palBuf = buildPaletteBuffer({
    modes: k68Device.lighting.modes,
    modeCount: 19,
    modePalettes: { 2: ["#123456", "#00ff00", "#0000ff", "#ffff00", "#00ffff", "#ff00ff", "#ffffff"] },
    fwType: 1,
    rgbOrder: k68Device.lighting.rgbOrder,
  });
  const parsedPal = parsePaletteBuffer(palBuf, {
    modes: k68Device.lighting.modes,
    modeCount: 19,
    fwType: 1,
    rgbOrder: k68Device.lighting.rgbOrder,
  });
  assert.equal(parsedPal[2][0], "#123456");
  assert.equal(parsedPal[0][0], "#ff0000");

  // Build both a compact (<512B) macro set and a multi-block (>512B) macro set
  const compactMacros = [
    {
      id: "m1",
      name: "快速复制换行 (Copy+Line)",
      events: [
        { kind: "keydown", vk: 0x43, hid: 0x06 },
        { kind: "delay", delayMs: 25 },
        { kind: "keyup", vk: 0x43, hid: 0x06 },
      ],
    },
  ];
  const multiBlockMacros = [
    {
      id: "mb1",
      name: "LongComboA",
      events: Array.from({ length: 160 }, (_, i) => ({
        kind: i % 2 === 0 ? "keydown" : "keyup",
        vk: 0x41,
        hid: 0x04,
      })),
    },
    {
      id: "mb2",
      name: "LongComboB",
      events: [
        { kind: "keydown", vk: 0x42, hid: 0x05 },
        { kind: "keyup", vk: 0x42, hid: 0x05 },
      ],
    },
  ];

  for (const mode of ["w3632", "g5"]) {
    const dev = new VirtualKzziDevice({ deviceMeta: k68Device, transportMode: mode });
    const writer = new KzziHidClient({ deviceMeta: k68Device, layout: k68Layout });
    await writer.connectDevice(dev);

    // Seed all 4 factory layers onto the virtual flash, then apply custom remaps
    await writer.writeKeymap(0, { 0: { type: 2, code1: 0xc0, code2: 0 } }, { layout: k68Layout }); // Esc -> `~
    await writer.writeKeymap(1, { 14: { type: 2, code1: 0x24, code2: 0 } }, { layout: k68Layout }); // FN1 Del -> Home
    await writer.writeKeymap(2, {}, { layout: k68Layout });
    await writer.writeKeymap(3, { 58: { type: 2, code1: 0x0d, code2: 0 } }, { layout: k68Layout }); // Tap Space -> Enter

    // Write custom per-key RGB and single-color palette
    await writer.writeCustomRgb(new Map([[1, "#ff2288"], [7, "#00ccff"]]), {
      deviceMeta: k68Device,
      customGroup: 0,
    });
    await writer.setLighting({ modeId: 2, rainbow: false, colorHex: "#123456" });

    // Write compact macros first (<512B -> should read only 1 block on 2.4G!)
    await writer.writeMacro(compactMacros);
    await writer.disconnect();

    // Reconnect with a brand-new KzziHidClient instance (zero local cache!)
    const reader = new KzziHidClient({ deviceMeta: k68Device, layout: k68Layout });
    await reader.connectDevice(dev);
    const hwCompact = await reader.readHardwareProfile({ layout: k68Layout, customGroup: 0 });
    assert.equal(hwCompact.supported, true, `${mode} readHardwareProfile must succeed`);
    assert.equal(hwCompact.layersRead, 4);
    assert.equal(hwCompact.layers[0][0]?.code1, 0xc0, `${mode} L0 Esc remap must round-trip`);
    assert.equal(hwCompact.layers[0][1], undefined, `${mode} unmodified factory key must stay sparse`);
    assert.equal(hwCompact.layers[1][14]?.code1, 0x24, `${mode} FN1 Del remap must round-trip`);
    assert.equal(hwCompact.layers[3][58]?.code1, 0x0d, `${mode} Tap layer remap must round-trip`);
    assert.equal(hwCompact.customRgb.get(1), "#ff2288");
    assert.equal(hwCompact.customRgb.get(7), "#00ccff");
    assert.equal(hwCompact.modePalettes[1][0], "#123456");
    assert.equal(hwCompact.macroBlocksRead, 1, `${mode} compact macros must finish in 1 block`);
    assert.equal(hwCompact.macros.length, 1);
    assert.equal(hwCompact.macros[0].name, "快速复制换行 (Copy+Line)");

    // Now test multi-block macros (>512B -> automatically reads >= 2 blocks!)
    await reader.writeMacro(multiBlockMacros);
    const hwMulti = await reader.readHardwareProfile({ layout: k68Layout, customGroup: 0 });
    assert.ok(hwMulti.macroBlocksRead >= 2, `${mode} multi-block macros must auto-read >= 2 blocks`);
    assert.equal(hwMulti.macros.length, 2);
    assert.equal(hwMulti.macros[0].name, "LongComboA");
    assert.equal(hwMulti.macros[1].name, "LongComboB");

    // Also verify parseLayerMatrixBuffer directly matches L0
    const directL0 = parseLayerMatrixBuffer(hwMulti.rawMatrices[0], { layer: 0, layout: k68Layout, fwType: 1 });
    assert.equal(directL0[0]?.code1, 0xc0);

    await reader.disconnect();
  }
});
