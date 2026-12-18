/**
 * KZZI RGB Keyboard (M HUB Web) — Cycle-Accurate Virtual HID Hardware Simulator
 *
 * Emulates a physical **KZZI K68 (`0x258A:0x0108` Wired / `0x3554:0xFA09` 2.4G Wireless)**
 * (or any `Fw=0`, `Fw=1`, `Fw=2` model) directly at the WebHID `HIDDevice` interface level
 * (`sendFeatureReport`, `receiveFeatureReport`, `sendReport`, `addEventListener("inputreport")`)!
 *
 * Because `VirtualKzziDevice` speaks the exact 520-byte / 20-byte / 65-byte wire frames,
 * `KzziHidClient` runs the **exact same transport, framing, paging, and checksum code** in
 * Offline Virtual Mode as it does on physical USB / 2.4G hardware!
 */

import {
  KZZI_VENDOR_ID,
  K68_PRODUCT_ID,
  K68_PSD,
  HID_COLLECTION,
  G5_CMD,
  W3632_CMD,
  HW_MATRIX_BYTE_LENGTH,
  HW_CUSTOM_RGB_BYTE_LENGTH,
  HW_MACRO_MAX_BYTE_LENGTH,
} from "./constants.js";
import {
  createDefaultConfig128,
  buildPaletteBuffer,
} from "./lighting.js";
import { computeWirelessChecksum } from "./transport.js";

export class VirtualKzziDevice {
  /**
   * @param {object} [deviceMetaOrOptions]
   *   Accepts either a `Catalog.DEVICES[i]` metadata object directly (`new VirtualKzziDevice(deviceMeta)`)
   *   or `{ deviceMeta, transportMode: "w3632" | "g5" | "rkkb", online, batteryLevel, charging }`.
   */
  constructor(deviceMetaOrOptions = {}) {
    const isMeta =
      deviceMetaOrOptions &&
      !("deviceMeta" in deviceMetaOrOptions) &&
      ("pidHex" in deviceMetaOrOptions || "keyCount" in deviceMetaOrOptions || "lighting" in deviceMetaOrOptions);

    const opts = isMeta ? { deviceMeta: deviceMetaOrOptions } : (deviceMetaOrOptions || {});
    this.deviceMeta = opts.deviceMeta || null;
    this.fwType = opts.fwType ?? this.deviceMeta?.fwType ?? 1;

    // Default to 2.4G Wireless (`w3632`) or Wired (`g5`) — configurable at runtime!
    // Defaulting to `"g5"` (or `"w3632"` when `simulateWireless: true`) exercises full Read+Write frames cleanly.
    this.transportMode =
      opts.transportMode ||
      (this.fwType === 0 ? "rkkb" : opts.simulateWireless ? "w3632" : "g5");

    this.opened = false;
    this.isVirtual = true;

    this._listeners = new Map();
    this._pendingG5Response = new Uint8Array(HID_COLLECTION.G5_FEATURE_TOTAL_BYTES);
    this._w3632Reassembly = new Map();
    this._rkkbChunks = [];

    // Live simulated onboard memory
    this.online = opts.online ?? true;
    this.batteryLevel = opts.batteryLevel ?? 92; // 0..100 %
    this.charging = opts.charging ?? false;
    this.openUrl = "";

    this.setDeviceMeta(this.deviceMeta, { preserveMemory: false });
  }

  setDeviceMeta(deviceMeta, { preserveMemory = false } = {}) {
    this.deviceMeta = deviceMeta || null;
    this.fwType = deviceMeta?.fwType ?? this.fwType ?? 1;
    if (this.fwType === 0) {
      this.transportMode = "rkkb";
    } else if (this.transportMode === "rkkb") {
      this.transportMode = "g5";
    }

    const isW3632 = this.transportMode === "w3632";
    this.vendorId = isW3632 ? 0x3554 : (deviceMeta?.vid ?? KZZI_VENDOR_ID);
    this.productId = isW3632 ? 0xfa09 : (deviceMeta?.pid ?? K68_PRODUCT_ID);
    this.productName = isW3632
      ? `${deviceMeta?.name || "Kzzi-K68"} (Virtual 2.4G Receiver)`
      : `${deviceMeta?.name || "Kzzi-K68"} (Virtual USB)`;

    this.psd = Uint8Array.from(
      Array.isArray(deviceMeta?.psd) && deviceMeta.psd.length === 6 ? deviceMeta.psd : K68_PSD
    );

    // Build authentic WebHID `collections` descriptor matching Windows HIDP_CAPS
    if (this.transportMode === "w3632") {
      this.collections = [
        {
          usagePage: HID_COLLECTION.USAGE_PAGE_FF02,
          usage: HID_COLLECTION.USAGE_02,
          featureReports: [],
          outputReports: [
            { reportId: 0x13, items: [{ reportSize: 8, reportCount: 19 }] },
          ],
          inputReports: [
            { reportId: 0x13, items: [{ reportSize: 8, reportCount: 19 }] },
          ],
        },
      ];
    } else if (this.transportMode === "rkkb") {
      this.collections = [
        {
          usagePage: HID_COLLECTION.USAGE_PAGE_FF00,
          usage: HID_COLLECTION.USAGE_01,
          featureReports: [
            { reportId: 0x0a, items: [{ reportSize: 8, reportCount: 64 }] },
          ],
          outputReports: [],
          inputReports: [],
        },
      ];
    } else {
      this.collections = [
        {
          usagePage: HID_COLLECTION.USAGE_PAGE_FF00,
          usage: HID_COLLECTION.USAGE_01,
          featureReports: [
            { reportId: 0x06, items: [{ reportSize: 8, reportCount: 519 }] },
          ],
          outputReports: [],
          inputReports: [
            { reportId: 0x06, items: [{ reportSize: 8, reportCount: 7 }] },
          ],
        },
      ];
    }

    if (!preserveMemory || !this.config128) {
      this.resetHardwareMemory();
    }
  }

  setTransportMode(mode) {
    this.transportMode = mode;
    this.setDeviceMeta(this.deviceMeta, { preserveMemory: true });
  }

  resetHardwareMemory() {
    this.config128 = createDefaultConfig128(this.fwType, this.deviceMeta);
    this.layerMatrices = [
      new Uint8Array(HW_MATRIX_BYTE_LENGTH),
      new Uint8Array(HW_MATRIX_BYTE_LENGTH),
      new Uint8Array(HW_MATRIX_BYTE_LENGTH),
      new Uint8Array(HW_MATRIX_BYTE_LENGTH),
    ];
    // Pre-seed K68 Fn key (matrixIndex 65 = 0x0000000D) across all simulated layers on power-up
    if (this.fwType !== 0) {
      for (let l = 0; l < 4; l++) {
        new DataView(this.layerMatrices[l].buffer).setUint32(65 * 4, 0x0000000d, true);
      }
    }
    this.macroBuffer = new Uint8Array(HW_MACRO_MAX_BYTE_LENGTH);
    this.paletteBuffer = buildPaletteBuffer({
      modeCount: this.deviceMeta?.lighting?.modes?.length || 19,
      fwType: this.fwType,
      rgbOrder: this.deviceMeta?.lighting?.rgbOrder || [1, 0, 2],
    });
    this.customRgbGroups = Array.from(
      { length: 10 },
      () => new Uint8Array(HW_CUSTOM_RGB_BYTE_LENGTH)
    );
    this.realtimeRgb = new Uint8Array(HW_CUSTOM_RGB_BYTE_LENGTH);
    this.rkkbLedConfig = new Uint8Array(60);
    this.openUrl = "";
  }

  async open() {
    this.opened = true;
  }

  async close() {
    this.opened = false;
  }

  /**
   * Emits an authentic `0x13` wireless async notification (`cmdId = 0x0A, subEvent = 0x02`)
   * simulating 2.4G keyboard wake-up (`online = true`) or sleep (`online = false`).
   */
  simulateOnlineChange(online = true) {
    this.online = Boolean(online);
    if (this.transportMode === "w3632") {
      const rx20 = new Uint8Array(20);
      rx20[0] = 0x13;
      rx20[1] = W3632_CMD.NOTIFY_EVENT;
      rx20[2] = 0x01;
      rx20[4] = 0x03;
      rx20[5] = 0x02; // Online/sleep sub-event (`0x40d611`)
      rx20[6] = this.online ? 0x01 : 0x00;
      rx20[19] = computeWirelessChecksum(rx20);
      this._dispatchInputReport(0x13, rx20.subarray(1));
    }
  }

  addEventListener(type, listener) {
    if (!this._listeners.has(type)) this._listeners.set(type, new Set());
    this._listeners.get(type).add(listener);
  }

  removeEventListener(type, listener) {
    this._listeners.get(type)?.delete(listener);
  }

  _dispatchInputReport(reportId, dataWithoutReportId) {
    const set = this._listeners.get("inputreport");
    if (!set || set.size === 0) return;
    const copy = new Uint8Array(dataWithoutReportId);
    const dv = new DataView(copy.buffer, copy.byteOffset, copy.byteLength);
    const event = { device: this, reportId, data: dv };
    queueMicrotask(() => {
      for (const fn of set) {
        try {
          fn(event);
        } catch {
          // Ignore listener errors in simulator
        }
      }
    });
  }

  /**
   * Emulates `device.sendFeatureReport(reportId, data)` for `Fw=1/2` (519B) and `Fw=0` (64B).
   */
  async sendFeatureReport(reportId, data) {
    const bytes =
      data instanceof Uint8Array
        ? data
        : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);

    // Fw=0 64B data (65B incl. Report ID 0x0A)
    if (reportId === 0x0a && bytes.length <= 64) {
      const totalPkgs = bytes[0] || 1;
      const pkgIdx1 = bytes[1] || 1;
      if (pkgIdx1 === 1) this._rkkbChunks = [];
      this._rkkbChunks.push(new Uint8Array(bytes.subarray(2, 64)));
      if (pkgIdx1 >= totalPkgs) {
        const merged = new Uint8Array(this._rkkbChunks.length * 62);
        this._rkkbChunks.forEach((c, i) => merged.set(c, i * 62));
        this._applyRkkbPayload(merged);
        this._rkkbChunks = [];
      }
      return;
    }

    // Fw=1/2 519B data (520B incl. Report ID)
    const cmdId = bytes[0];
    const subCmd = bytes[1];
    const totalPages = Math.max(1, bytes[3]);
    const pageIdx = bytes[4];
    const chunkLen = Math.min(512, bytes[5] | (bytes[6] << 8));
    const pagePayload = bytes.subarray(7, 7 + chunkLen);

    if ((cmdId & 0x80) !== 0) {
      // Read request -> prepare 520B Feature response for next `receiveFeatureReport`
      const resp = new Uint8Array(HID_COLLECTION.G5_FEATURE_TOTAL_BYTES);
      resp[0] = reportId & 0xff;
      resp[1] = cmdId;
      resp[2] = subCmd;
      resp[4] = totalPages;
      resp[5] = pageIdx;
      resp[6] = chunkLen & 0xff;
      resp[7] = (chunkLen >>> 8) & 0xff;

      if (cmdId === G5_CMD.READ_PSD) {
        resp.set(this.psd, 8);
      } else if (cmdId === G5_CMD.READ_KEY_MATRIX) {
        const src = this.layerMatrices[subCmd & 0x03];
        resp.set(src.subarray(0, Math.min(src.length, chunkLen)), 8);
      } else if (cmdId === G5_CMD.READ_LED_CONFIG) {
        resp.set(this.config128, 8);
      } else if (cmdId === G5_CMD.READ_MACRO) {
        const start = pageIdx * 512;
        resp.set(this.macroBuffer.subarray(start, Math.min(this.macroBuffer.length, start + chunkLen)), 8);
      } else if (cmdId === G5_CMD.READ_CUSTOM_RGB) {
        const grp = this.customRgbGroups[subCmd % 10];
        resp.set(grp.subarray(0, Math.min(grp.length, chunkLen)), 8);
      } else if (cmdId === G5_CMD.READ_PALETTE) {
        const start = pageIdx * 512;
        resp.set(this.paletteBuffer.subarray(start, Math.min(this.paletteBuffer.length, start + chunkLen)), 8);
      } else if (cmdId === G5_CMD.READ_BATTERY) {
        resp[8] = this.batteryLevel & 0xff;
        resp[9] = this.charging ? 0x10 : 0x00;
      }
      this._pendingG5Response = resp;
      return;
    }

    // Write command
    if (cmdId === G5_CMD.WRITE_KEY_MATRIX) {
      const target = this.layerMatrices[subCmd & 0x03];
      target.set(pagePayload.subarray(0, Math.min(target.length, chunkLen)), 0);
    } else if (cmdId === G5_CMD.WRITE_LED_CONFIG) {
      this.config128.set(pagePayload.subarray(0, Math.min(128, chunkLen)), 0);
    } else if (cmdId === G5_CMD.WRITE_MACRO) {
      const start = pageIdx * 512;
      if (start + chunkLen <= this.macroBuffer.length) {
        this.macroBuffer.set(pagePayload, start);
      }
    } else if (cmdId === G5_CMD.WRITE_CUSTOM_RGB) {
      const grp = this.customRgbGroups[subCmd % 10];
      grp.set(pagePayload.subarray(0, Math.min(grp.length, chunkLen)), 0);
    } else if (cmdId === G5_CMD.WRITE_PALETTE) {
      const start = pageIdx * 512;
      if (start + chunkLen > this.paletteBuffer.length) {
        const next = new Uint8Array(start + chunkLen);
        next.set(this.paletteBuffer);
        this.paletteBuffer = next;
      }
      this.paletteBuffer.set(pagePayload, start);
    } else if (cmdId === G5_CMD.WRITE_REALTIME_RGB) {
      this.realtimeRgb.set(pagePayload.subarray(0, Math.min(378, chunkLen)), 0);
    } else if (cmdId === G5_CMD.FACTORY_RESET) {
      this.resetHardwareMemory();
    } else if (cmdId === G5_CMD.WRITE_OPEN_URL) {
      this.openUrl = new TextDecoder().decode(pagePayload).replace(/\0.*$/, "");
    }
  }

  async receiveFeatureReport(reportId) {
    const resp = this._pendingG5Response || new Uint8Array(HID_COLLECTION.G5_FEATURE_TOTAL_BYTES);
    resp[0] = reportId & 0xff;
    const copy = new Uint8Array(resp);
    return new DataView(copy.buffer, copy.byteOffset, copy.byteLength);
  }

  /**
   * Emulates `device.sendReport(0x13, data19)` for 2.4G / BT Wireless (`CDev3632`).
   */
  async sendReport(reportId, data) {
    if (reportId !== 0x13) return;
    const bytes =
      data instanceof Uint8Array
        ? data
        : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);

    const frame20 = new Uint8Array(20);
    frame20[0] = 0x13;
    frame20.set(bytes.subarray(0, Math.min(19, bytes.length)), 1);

    const expectedSum = computeWirelessChecksum(frame20);
    const cmdId = frame20[1];
    const totalPkts = Math.max(1, frame20[2]);
    const pktIdx = frame20[3];
    const subAndLen = frame20[4];

    // Verify wireless checksum (`sum(buf[0..18]) & 0xFF === buf[19]`)
    if (frame20[19] !== expectedSum) {
      const nack = new Uint8Array(20);
      nack[0] = 0x13;
      nack[1] = cmdId;
      nack[2] = 0x80; // CRC error flag
      nack[19] = computeWirelessChecksum(nack);
      this._dispatchInputReport(0x13, nack.subarray(1));
      return;
    }

    // Read commands: `0x07` (Online), `0x05` (Psd), `0x41` (Keymap), `0x42` (Custom RGB),
    //                `0x43` (Macro 512B block), `0x44` (128B Config), `0x49` (Palette), `0x4A` (Battery)
    if (
      cmdId === W3632_CMD.READ_ONLINE ||
      cmdId === W3632_CMD.READ_PSD ||
      cmdId === W3632_CMD.READ_KEY_MATRIX ||
      cmdId === W3632_CMD.READ_CUSTOM_RGB ||
      cmdId === W3632_CMD.READ_MACRO ||
      cmdId === W3632_CMD.READ_LED_CONFIG ||
      cmdId === W3632_CMD.READ_PALETTE ||
      cmdId === W3632_CMD.READ_BATTERY
    ) {
      const reqSubCmd = (subAndLen >>> 4) & 0x0f;
      let respPayload;
      let respSubCmd = 0;
      if (cmdId === W3632_CMD.READ_ONLINE) {
        respPayload = Uint8Array.from([this.online ? 0x01 : 0x00]);
      } else if (cmdId === W3632_CMD.READ_PSD) {
        respPayload = this.psd;
      } else if (cmdId === W3632_CMD.READ_KEY_MATRIX) {
        respSubCmd = reqSubCmd & 0x03;
        respPayload = this.layerMatrices[respSubCmd];
      } else if (cmdId === W3632_CMD.READ_CUSTOM_RGB) {
        respSubCmd = reqSubCmd % 10;
        respPayload = this.customRgbGroups[respSubCmd];
      } else if (cmdId === W3632_CMD.READ_MACRO) {
        respSubCmd = reqSubCmd & 0x07;
        const start = respSubCmd * 512;
        respPayload = this.macroBuffer.subarray(start, Math.min(this.macroBuffer.length, start + 512));
      } else if (cmdId === W3632_CMD.READ_LED_CONFIG) {
        respPayload = this.config128;
      } else if (cmdId === W3632_CMD.READ_PALETTE) {
        respPayload = this.paletteBuffer;
      } else {
        respPayload = Uint8Array.from([this.batteryLevel & 0xff, this.charging ? 0x10 : 0x00]);
      }

      const nPkts = Math.max(1, Math.ceil(respPayload.length / 14));
      for (let i = 0; i < nPkts; i++) {
        const slice = respPayload.subarray(i * 14, Math.min(respPayload.length, (i + 1) * 14));
        const rx20 = new Uint8Array(20);
        rx20[0] = 0x13;
        rx20[1] = cmdId;
        rx20[2] = nPkts & 0x7f;
        rx20[3] = i & 0xff;
        rx20[4] = (((respSubCmd & 0x0f) << 4) | (slice.length & 0x0f)) & 0xff;
        rx20.set(slice, 5);
        rx20[19] = computeWirelessChecksum(rx20);
        this._dispatchInputReport(0x13, rx20.subarray(1));
      }
      return;
    }

    if (cmdId === W3632_CMD.FACTORY_RESET) {
      this.resetHardwareMemory();
      return; // Fire-and-forget, no ACK
    }

    if (cmdId === W3632_CMD.WRITE_REALTIME_RGB) {
      return; // Fire-and-forget, no ACK
    }

    // Multi-packet reassembly for wireless write commands (`0x01, 0x02, 0x03, 0x04, 0x09, 0x0B, 0x12`)
    const subCmd = (subAndLen >>> 4) & 0x0f;
    const chunkLen = subAndLen & 0x0f || 14;
    const key = `${cmdId}:${subCmd}`;
    if (pktIdx === 0 || !this._w3632Reassembly.has(key)) {
      this._w3632Reassembly.set(key, new Uint8Array(totalPkts * 14));
    }
    const accum = this._w3632Reassembly.get(key);
    accum.set(frame20.subarray(5, 5 + chunkLen), pktIdx * 14);

    if (pktIdx >= totalPkts - 1) {
      const validLen = (totalPkts - 1) * 14 + chunkLen;
      const complete = accum.subarray(0, validLen);
      this._applyWirelessWrite(cmdId, subCmd, complete);
      this._w3632Reassembly.delete(key);
    }

    // Send 20-byte ACK Input Report (`rx[1] == cmdId, rx[2] == 0x00`)
    const ack20 = new Uint8Array(20);
    ack20[0] = 0x13;
    ack20[1] = cmdId;
    ack20[2] = 0x00;
    ack20[3] = pktIdx;
    ack20[19] = computeWirelessChecksum(ack20);
    this._dispatchInputReport(0x13, ack20.subarray(1));
  }

  _applyWirelessWrite(cmdId, subCmd, payload) {
    if (cmdId === W3632_CMD.WRITE_KEY_MATRIX) {
      const target = this.layerMatrices[subCmd & 0x03];
      target.set(payload.subarray(0, Math.min(target.length, payload.length)), 0);
    } else if (cmdId === W3632_CMD.WRITE_CUSTOM_RGB) {
      const grp = this.customRgbGroups[subCmd % 10];
      grp.set(payload.subarray(0, Math.min(grp.length, payload.length)), 0);
    } else if (cmdId === W3632_CMD.WRITE_MACRO) {
      const start = subCmd * 512;
      if (start + payload.length <= this.macroBuffer.length) {
        this.macroBuffer.set(payload, start);
      }
    } else if (cmdId === W3632_CMD.WRITE_LED_CONFIG) {
      this.config128.set(payload.subarray(0, Math.min(128, payload.length)), 0);
    } else if (cmdId === W3632_CMD.WRITE_PALETTE) {
      if (payload.length > this.paletteBuffer.length) {
        this.paletteBuffer = new Uint8Array(payload.length);
      }
      this.paletteBuffer.set(payload, 0);
    } else if (cmdId === W3632_CMD.WRITE_OPEN_URL) {
      this.openUrl = new TextDecoder().decode(payload).replace(/\0.*$/, "");
    }
  }

  _applyRkkbPayload(payload) {
    if (payload[0] === 0x01 && payload[1] === 0xf8) {
      this.layerMatrices[0].set(payload.subarray(2, 506), 0);
    } else if (payload[0] === 0x10 && payload[1] === 0xf8) {
      this.layerMatrices[1].set(payload.subarray(2, 506), 0);
    } else if (payload[0] === 0x02 && payload[1] === 0x29) {
      this.rkkbLedConfig.set(payload.subarray(0, 60), 0);
    } else if (payload[0] === 0x03 && payload[1] === 0x7e) {
      const grp = (payload[2] + 9) % 10;
      this.customRgbGroups[grp].set(payload.subarray(3, 381), 0);
    }
  }
}
