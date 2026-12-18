/**
 * KZZI RGB Keyboard (M HUB Web) — WebHID Transport Layer
 *
 * Implements the three exact hardware transports disassembled from `DeviceDriver.exe`:
 *  1. `G5WiredTransport` (`CDevG5KB::AccessData` @ `0x40f9d0`) — `Fw=1` & `Fw=2` Wired USB
 *     520-byte Feature Report (`1B ReportID + 7B Header + 512B Page`), `UsagePage 0xFF00` or `0xFF02`.
 *  2. `Wireless3632Transport` (`CDev3632` @ `0x40dae0 / 0x40dd80 / 0x40e510`) — `Fw=1` & `Fw=2` 2.4G / BT
 *     20-byte Output + Input Report `ID = 0x13` (`14B` chunks, `sum(buf[0..18]) & 0xFF` at `buf[19]`),
 *     `UsagePage 0xFF02, Usage 0x0002` (covers user's `0x3554:0xFA09` 2.4G dongle for KZZI K68 `0108`).
 *  3. `RkkbWiredTransport` (`CDevRKKB::WriteDevice` @ `0x4135e0`) — `Fw=0` Wired USB
 *     65-byte Feature Report `ID = 0x0A` (`1-based pkgIndex`, `62B` chunks), `UsagePage 0xFF00, Usage 0x0001`.
 */

import {
  HID_COLLECTION,
  G5_CMD,
  W3632_CMD,
  WIRED_PID_TO_FW,
  isWirelessVidPid,
  isBluetoothVidPid,
} from "./constants.js";

export function sleepMs(ms) {
  if (!ms || ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function reportProgress(onProgress, direction, cmdId, label, sent, total) {
  onProgress?.({ direction, cmdId, label, sent, total, progress: sent / total });
}

export function formatHexByte(b) {
  return `0x${(Number(b) & 0xff).toString(16).padStart(2, "0").toUpperCase()}`;
}

/**
 * Exact 8-bit sum checksum for 20-byte Wireless `0x13` packets (`0x40dc0c..0x40dc58`):
 * `buf[19] = (buf[0] + buf[1] + ... + buf[18]) & 0xFF` (includes `buf[0] = 0x13`!).
 */
export function computeWirelessChecksum(frame20) {
  let sum = 0;
  const limit = Math.min(19, frame20.length);
  for (let i = 0; i < limit; i++) {
    sum = (sum + frame20[i]) & 0xff;
  }
  return sum;
}

/**
 * Page CRC byte (`buf[3]`) used on `Fw=1/2` wired screen GIF frames when `ScreenCRC=1` (`0x40fa60`):
 * `(0xFF - (sum(payload[0..chunkLen-1]) & 0xFF)) & 0xFF`.
 */
export function computePageCrc(payload, chunkLen = payload.length) {
  let sum = 0;
  const limit = Math.min(chunkLen, payload.length);
  for (let i = 0; i < limit; i++) {
    sum = (sum + payload[i]) & 0xff;
  }
  return (0xff - sum) & 0xff;
}

export function computeSummaryByteSum(bytes) {
  let sum = 0;
  for (let i = 0; i < bytes.length; i++) {
    sum = (sum + bytes[i]) & 0xff;
  }
  return sum;
}

/**
 * Computes the total wire report length (including 1-byte Report ID) from a WebHID `HIDReportInfo`.
 */
export function calcReportTotalByteLength(reportInfo) {
  if (!reportInfo) return 0;
  if (typeof reportInfo.byteLength === "number") return reportInfo.byteLength;
  if (!Array.isArray(reportInfo.items) || reportInfo.items.length === 0) return 0;
  let totalBits = 0;
  for (const item of reportInfo.items) {
    totalBits += Number(item.reportSize || 0) * Number(item.reportCount || 0);
  }
  return totalBits > 0 ? 1 + Math.ceil(totalBits / 8) : 0;
}

/**
 * Inspects a single `HIDDevice` (real WebHID or `VirtualKzziDevice`) and determines
 * which KZZI vendor control transport (`"w3632"`, `"g5"`, `"rkkb"`, or `null`) it exposes.
 */
export function inspectHidDeviceTransport(hidDevice, hintFwType = null) {
  if (!hidDevice) return null;
  const vid = Number(hidDevice.vendorId || 0) & 0xffff;
  const pid = Number(hidDevice.productId || 0) & 0xffff;
  const wirelessId = isWirelessVidPid(vid, pid);
  const btId = isBluetoothVidPid(vid, pid);
  const collections = Array.isArray(hidDevice.collections) ? hidDevice.collections : [];

  for (const col of collections) {
    const up = Number(col.usagePage || 0);
    const u = Number(col.usage || 0);
    const featList = Array.isArray(col.featureReports) ? col.featureReports : [];
    const outList = Array.isArray(col.outputReports) ? col.outputReports : [];
    const inList = Array.isArray(col.inputReports) ? col.inputReports : [];

    // 1. Check 2.4G / BT Wireless `CDev3632`: UsagePage 0xFF02, Usage 0x0002, Output/Input Report 0x13 (20B)
    if (up === HID_COLLECTION.USAGE_PAGE_FF02 && u === HID_COLLECTION.USAGE_02) {
      const out13 = outList.find((r) => r.reportId === HID_COLLECTION.W3632_REPORT_ID);
      const feat520 = featList.find(
        (r) => calcReportTotalByteLength(r) === HID_COLLECTION.G5_FEATURE_TOTAL_BYTES
      );
      if (out13 || (wirelessId && !feat520)) {
        return {
          mode: "w3632",
          isWireless: true,
          isBluetooth: btId,
          usagePage: up,
          usage: u,
          reportId: HID_COLLECTION.W3632_REPORT_ID,
          reportByteLength: HID_COLLECTION.W3632_TOTAL_BYTES,
        };
      }
    }

    // 2. Check `Fw=1` / `Fw=2` Wired `CDevG5KB`: UsagePage 0xFF00 (Usage 1) or 0xFF02 (Usage 1/2), 520B Feature
    if (
      (up === HID_COLLECTION.USAGE_PAGE_FF00 && u === HID_COLLECTION.USAGE_01) ||
      (up === HID_COLLECTION.USAGE_PAGE_FF02 && (u === HID_COLLECTION.USAGE_01 || u === HID_COLLECTION.USAGE_02))
    ) {
      for (const fr of featList) {
        const len = calcReportTotalByteLength(fr);
        if (len === HID_COLLECTION.G5_FEATURE_TOTAL_BYTES || (len === 0 && fr.reportId !== 0x0a && hintFwType !== 0)) {
          return {
            mode: "g5",
            isWireless: false,
            isBluetooth: false,
            usagePage: up,
            usage: u,
            reportId: fr.reportId || HID_COLLECTION.G5_DEFAULT_REPORT_ID,
            reportByteLength: HID_COLLECTION.G5_FEATURE_TOTAL_BYTES,
          };
        }
        if (len === HID_COLLECTION.RKKB_FEATURE_TOTAL_BYTES || fr.reportId === HID_COLLECTION.RKKB_REPORT_ID) {
          return {
            mode: "rkkb",
            isWireless: false,
            isBluetooth: false,
            usagePage: up,
            usage: u,
            reportId: HID_COLLECTION.RKKB_REPORT_ID,
            reportByteLength: HID_COLLECTION.RKKB_FEATURE_TOTAL_BYTES,
          };
        }
      }

      // Fallback if browser omits report items array inside HIDCollectionInfo
      if (wirelessId && (outList.length > 0 || inList.length > 0)) {
        return {
          mode: "w3632",
          isWireless: true,
          isBluetooth: btId,
          usagePage: up,
          usage: u,
          reportId: HID_COLLECTION.W3632_REPORT_ID,
          reportByteLength: HID_COLLECTION.W3632_TOTAL_BYTES,
        };
      }

      if (featList.length > 0) {
        const knownFw = WIRED_PID_TO_FW[pid] ?? hintFwType ?? 1;
        if (knownFw === 0) {
          return {
            mode: "rkkb",
            isWireless: false,
            isBluetooth: false,
            usagePage: up,
            usage: u,
            reportId: featList[0].reportId || HID_COLLECTION.RKKB_REPORT_ID,
            reportByteLength: HID_COLLECTION.RKKB_FEATURE_TOTAL_BYTES,
          };
        }
        return {
          mode: "g5",
          isWireless: false,
          isBluetooth: false,
          usagePage: up,
          usage: u,
          reportId: featList[0].reportId || HID_COLLECTION.G5_DEFAULT_REPORT_ID,
          reportByteLength: HID_COLLECTION.G5_FEATURE_TOTAL_BYTES,
        };
      }
    }
  }

  return null;
}

/**
 * Picks the exact vendor control `HIDDevice` from a list returned by `navigator.hid.requestDevice()`
 * or `navigator.hid.getDevices()`.
 */
export function selectVendorControlDevice(hidDevices = [], hintFwType = 1) {
  const list = Array.isArray(hidDevices) ? hidDevices : [hidDevices].filter(Boolean);
  for (const dev of list) {
    const info = inspectHidDeviceTransport(dev, hintFwType);
    if (info) {
      return { device: dev, transportInfo: info };
    }
  }
  return null;
}

const G5_CMD_NAMES = Object.freeze({
  [G5_CMD.WRITE_KEY_MATRIX]: "G5_WRITE_KEY_MATRIX",
  [G5_CMD.WRITE_LED_CONFIG]: "G5_WRITE_LED_CONFIG_128B",
  [G5_CMD.WRITE_MACRO]: "G5_WRITE_MACRO_BUFFER",
  [G5_CMD.WRITE_CUSTOM_RGB]: "G5_WRITE_CUSTOM_RGB_PLANAR",
  [G5_CMD.WRITE_REALTIME_RGB]: "G5_WRITE_REALTIME_RGB",
  [G5_CMD.WRITE_PALETTE]: "G5_WRITE_MODE_PALETTES",
  [G5_CMD.WRITE_SCREEN_PARAM]: "G5_WRITE_SCREEN_SYSPARAM",
  [G5_CMD.WRITE_SCREEN_GIF]: "G5_WRITE_SCREEN_GIF_PAGE",
  [G5_CMD.WRITE_SCREEN_META]: "G5_WRITE_SCREEN_GIF_META",
  [G5_CMD.FACTORY_RESET]: "G5_FACTORY_RESET",
  [G5_CMD.WRITE_OPEN_URL]: "G5_WRITE_OPEN_URL",
  [G5_CMD.READ_PSD]: "G5_READ_PSD_SIGNATURE",
  [G5_CMD.READ_KEY_MATRIX]: "G5_READ_KEY_MATRIX",
  [G5_CMD.READ_LED_CONFIG]: "G5_READ_LED_CONFIG_128B",
  [G5_CMD.READ_MACRO]: "G5_READ_MACRO_BUFFER",
  [G5_CMD.READ_CUSTOM_RGB]: "G5_READ_CUSTOM_RGB_PLANAR",
  [G5_CMD.READ_BATTERY]: "G5_READ_BATTERY",
  [G5_CMD.READ_PALETTE]: "G5_READ_MODE_PALETTES",
});

const W3632_CMD_NAMES = Object.freeze({
  [W3632_CMD.WRITE_KEY_MATRIX]: "W24G_WRITE_KEY_MATRIX",
  [W3632_CMD.WRITE_CUSTOM_RGB]: "W24G_WRITE_CUSTOM_RGB_PLANAR",
  [W3632_CMD.WRITE_MACRO]: "W24G_WRITE_MACRO_BLOCK",
  [W3632_CMD.WRITE_LED_CONFIG]: "W24G_WRITE_LED_CONFIG_128B",
  [W3632_CMD.READ_PSD]: "W24G_READ_PSD_SIGNATURE",
  [W3632_CMD.FACTORY_RESET]: "W24G_FACTORY_RESET",
  [W3632_CMD.READ_ONLINE]: "W24G_QUERY_ONLINE_STATUS",
  [W3632_CMD.WRITE_PALETTE]: "W24G_WRITE_MODE_PALETTES",
  [W3632_CMD.NOTIFY_EVENT]: "W24G_ASYNC_NOTIFY",
  [W3632_CMD.WRITE_SCREEN_PARAM]: "W24G_WRITE_SCREEN_SYSPARAM",
  [W3632_CMD.WRITE_OPEN_URL]: "W24G_WRITE_OPEN_URL",
  [W3632_CMD.READ_KEY_MATRIX]: "W24G_READ_KEY_MATRIX",
  [W3632_CMD.READ_CUSTOM_RGB]: "W24G_READ_CUSTOM_RGB_PLANAR",
  [W3632_CMD.READ_MACRO]: "W24G_READ_MACRO_BLOCK",
  [W3632_CMD.READ_LED_CONFIG]: "W24G_READ_LED_CONFIG_128B",
  [W3632_CMD.READ_PALETTE]: "W24G_READ_MODE_PALETTES",
  [W3632_CMD.READ_BATTERY]: "W24G_READ_BATTERY",
  [W3632_CMD.WRITE_REALTIME_RGB]: "W24G_WRITE_REALTIME_RLE",
});

/**
 * ============================================================================
 * 1. `Fw=1` & `Fw=2` Wired USB Transport — 520-Byte Feature Report (`CDevG5KB`)
 * ============================================================================
 */
export class G5WiredTransport {
  constructor(hidDevice, { reportId = 0x06, simulated = false, onPacket = null, onNotify = null, onProgress = null, fastTiming = false } = {}) {
    this.device = hidDevice;
    this.mode = "g5";
    this.isWireless = false;
    this.isBluetooth = false;
    this.reportId = reportId & 0xff;
    this.simulated = Boolean(simulated);
    this.onPacket = onPacket;
    this.onNotify = onNotify;
    this.onProgress = onProgress;
    this.fastTiming = Boolean(fastTiming || simulated);
    this._boundInputHandler = (ev) => this._handleInputReport(ev);
  }

  async open() {
    if (!this.device.opened) {
      await this.device.open();
    }
    if (typeof this.device.addEventListener === "function") {
      this.device.addEventListener("inputreport", this._boundInputHandler);
    }
  }

  async close() {
    if (typeof this.device.removeEventListener === "function") {
      this.device.removeEventListener("inputreport", this._boundInputHandler);
    }
    if (this.device.opened && !this.simulated) {
      await this.device.close();
    }
  }

  _emit(pkt) {
    if (typeof this.onPacket === "function") {
      this.onPacket({ simulated: this.simulated, ...pkt });
    }
  }

  _handleInputReport(event) {
    const dv = event?.data;
    if (!dv) return;
    const raw = new Uint8Array(1 + dv.byteLength);
    raw[0] = (event.reportId ?? this.reportId) & 0xff;
    for (let i = 0; i < dv.byteLength; i++) raw[1 + i] = dv.getUint8(i);

    this._emit({
      dir: "RX",
      reportType: "Input",
      reportId: raw[0],
      commandName: "G5_ASYNC_NOTIFY",
      checksum: formatHexByte(computeSummaryByteSum(raw)),
      bytes: raw,
    });

    if (raw[1] === 0x0a && typeof this.onNotify === "function") {
      this.onNotify({ subEvent: raw[2], arg1: raw[3], arg2: raw[4], raw });
    }
  }

  /**
   * Normalizes Chromium `receiveFeatureReport(reportId)` DataView into the canonical 520-byte frame
   * (`frame[0] = reportId, frame[1..7] = header, frame[8..519] = 512B page`).
   */
  _normalizeFeatureRx(dv) {
    const out = new Uint8Array(HID_COLLECTION.G5_FEATURE_TOTAL_BYTES);
    out[0] = this.reportId;
    if (!dv) return out;
    if (dv.byteLength >= HID_COLLECTION.G5_FEATURE_TOTAL_BYTES && dv.getUint8(0) === this.reportId) {
      for (let i = 0; i < HID_COLLECTION.G5_FEATURE_TOTAL_BYTES; i++) {
        out[i] = dv.getUint8(i);
      }
    } else {
      const copyLen = Math.min(HID_COLLECTION.G5_FEATURE_DATA_BYTES, dv.byteLength);
      for (let i = 0; i < copyLen; i++) {
        out[1 + i] = dv.getUint8(i);
      }
    }
    return out;
  }

  /**
   * Writes an arbitrary-length payload via 512-byte Feature Report pages (`CDevG5KB::AccessData` `nOper=1`).
   */
  async write(cmdId, payload, { subCmd = 0, label = null, interDelayMs = null, usePageCrc = false, onProgress = this.onProgress } = {}) {
    const data = payload instanceof Uint8Array ? payload : Uint8Array.from(payload || []);
    const totalLen = Math.max(1, data.length);
    const totalPages = Math.ceil(totalLen / HID_COLLECTION.G5_PAGE_PAYLOAD_BYTES);

    const defaultDelay = cmdId === G5_CMD.WRITE_MACRO ? 120 : 6;
    const delay = this.fastTiming ? 0 : (interDelayMs ?? defaultDelay);
    const cmdTitle = label || G5_CMD_NAMES[cmdId] || `G5_CMD_${formatHexByte(cmdId)}`;
    reportProgress(onProgress, "write", cmdId, cmdTitle, 0, totalPages);

    for (let page = 0; page < totalPages; page++) {
      const start = page * HID_COLLECTION.G5_PAGE_PAYLOAD_BYTES;
      const chunk = data.subarray(start, Math.min(data.length, start + HID_COLLECTION.G5_PAGE_PAYLOAD_BYTES));
      const chunkLen = Math.max(1, chunk.length);

      const frame520 = new Uint8Array(HID_COLLECTION.G5_FEATURE_TOTAL_BYTES);
      const view = new DataView(frame520.buffer);
      frame520[0] = this.reportId;
      frame520[1] = cmdId & 0xff;
      frame520[2] = subCmd & 0xff;
      frame520[3] = usePageCrc ? computePageCrc(chunk, chunkLen) : 0x00;
      frame520[4] = totalPages & 0xff;
      frame520[5] = page & 0xff;
      view.setUint16(6, chunkLen, true);
      frame520.set(chunk, 8);

      if (page > 0 && delay > 0) {
        await sleepMs(delay);
      }

      const pageSuffix = totalPages > 1 ? ` [Page ${page + 1}/${totalPages}]` : "";

      let sent = false;
      let lastErr = null;
      for (let attempt = 0; attempt < 3 && !sent; attempt++) {
        try {
          await this.device.sendFeatureReport(this.reportId, frame520.subarray(1));
          sent = true;
        } catch (err) {
          lastErr = err;
          if (!this.fastTiming) await sleepMs(50);
        }
      }
      if (!sent) throw lastErr || new Error(`G5 sendFeatureReport failed for ${cmdTitle}`);

      this._emit({
        dir: "TX",
        reportType: "Feature",
        reportId: this.reportId,
        commandName: `${cmdTitle}${pageSuffix}`,
        checksum: formatHexByte(usePageCrc ? frame520[3] : computeSummaryByteSum(frame520)),
        bytes: frame520,
        meta: { cmdId, subCmd, page, totalPages, chunkLen },
      });
      reportProgress(onProgress, "write", cmdId, cmdTitle, page + 1, totalPages);
    }
    return true;
  }

  /**
   * Reads `byteLength` bytes via Feature Report request + `receiveFeatureReport` (`CDevG5KB::AccessData` `nOper=2`).
   */
  async read(cmdId, byteLength, { subCmd = 0, label = null, interDelayMs = 12, maxRetries = 2, verifyCmd = false, onProgress = this.onProgress } = {}) {
    const totalLen = Math.max(1, Number(byteLength) || 1);
    const totalPages = Math.ceil(totalLen / HID_COLLECTION.G5_PAGE_PAYLOAD_BYTES);
    const out = new Uint8Array(totalLen);
    const delay = this.fastTiming ? 0 : interDelayMs;
    const cmdTitle = label || G5_CMD_NAMES[cmdId] || `G5_READ_${formatHexByte(cmdId)}`;
    reportProgress(onProgress, "read", cmdId, cmdTitle, 0, totalPages);

    for (let page = 0; page < totalPages; page++) {
      const start = page * HID_COLLECTION.G5_PAGE_PAYLOAD_BYTES;
      const chunkLen = Math.min(HID_COLLECTION.G5_PAGE_PAYLOAD_BYTES, totalLen - start);

      const req520 = new Uint8Array(HID_COLLECTION.G5_FEATURE_TOTAL_BYTES);
      const view = new DataView(req520.buffer);
      req520[0] = this.reportId;
      req520[1] = cmdId & 0xff;
      req520[2] = subCmd & 0xff;
      req520[3] = 0x00;
      req520[4] = totalPages & 0xff;
      req520[5] = page & 0xff;
      view.setUint16(6, chunkLen, true);

      let dv;
      for (let attempt = 0; ; attempt++) {
        try {
          await this.device.sendFeatureReport(this.reportId, req520.subarray(1));
          this._emit({
            dir: "TX",
            reportType: "Feature",
            reportId: this.reportId,
            commandName: `${cmdTitle} [Req]`,
            checksum: formatHexByte(computeSummaryByteSum(req520.subarray(0, 8))),
            bytes: req520,
            meta: { cmdId, subCmd, page, totalPages, chunkLen },
          });
          const readDelay = attempt === 0 || this.fastTiming ? delay : Math.max(25, delay);
          if (readDelay > 0) await sleepMs(readDelay);
          dv = await this.device.receiveFeatureReport(this.reportId);
          break;
        } catch (error) {
          if (attempt >= maxRetries) throw error;
        }
      }
      const rx520 = this._normalizeFeatureRx(dv);

      this._emit({
        dir: "RX",
        reportType: "Feature",
        reportId: this.reportId,
        commandName: `${cmdTitle} [Resp]`,
        checksum: formatHexByte(computeSummaryByteSum(rx520.subarray(0, 8 + chunkLen))),
        bytes: rx520,
        meta: { cmdId: rx520[1], subCmd: rx520[2], chunkLen },
      });

      if (verifyCmd && rx520[1] !== (cmdId & 0xff)) {
        throw new Error(`G5_READ_CMD_UNMATCH_${formatHexByte(cmdId)}`);
      }

      out.set(rx520.subarray(8, 8 + chunkLen), start);
      reportProgress(onProgress, "read", cmdId, cmdTitle, page + 1, totalPages);
    }

    return out;
  }
}

/**
 * ============================================================================
 * 2. `Fw=1` & `Fw=2` Wireless 2.4G / BT Transport — 20-Byte Report `0x13` (`CDev3632`)
 * ============================================================================
 */
const W3632_PACING_MS = [0, 3, 8, 15];

export class Wireless3632Transport {
  constructor(hidDevice, { isBluetooth = false, simulated = false, onPacket = null, onNotify = null, onProgress = null, fastTiming = false, ackTimeoutMs = 1000 } = {}) {
    this.device = hidDevice;
    this.mode = "w3632";
    this.isWireless = true;
    this.isBluetooth = Boolean(isBluetooth);
    this.reportId = HID_COLLECTION.W3632_REPORT_ID; // 0x13
    this.simulated = Boolean(simulated);
    this.onPacket = onPacket;
    this.onNotify = onNotify;
    this.onProgress = onProgress;
    this.fastTiming = Boolean(fastTiming || simulated);
    this.ackTimeoutMs = ackTimeoutMs;

    this._lastTxTime = -Infinity;
    this._adaptivePacingMs = 0;
    this._cleanAckCount = 0;
    this._acceptResponses = false;
    this._rxQueue = [];
    this._rxWaiters = [];
    this._boundInputHandler = (ev) => this._handleInputReport(ev);
  }

  async open() {
    if (!this.device.opened) {
      await this.device.open();
    }
    if (typeof this.device.addEventListener === "function") {
      this.device.addEventListener("inputreport", this._boundInputHandler);
    }
  }

  async close() {
    if (typeof this.device.removeEventListener === "function") {
      this.device.removeEventListener("inputreport", this._boundInputHandler);
    }
    this._clearWaiters(new Error("Transport closed"));
    if (this.device.opened && !this.simulated) {
      await this.device.close();
    }
  }

  _emit(pkt) {
    if (typeof this.onPacket === "function") {
      this.onPacket({ simulated: this.simulated, ...pkt });
    }
  }

  _clearWaiters(err) {
    this._acceptResponses = false;
    while (this._rxWaiters.length > 0) {
      const w = this._rxWaiters.shift();
      clearTimeout(w.timer);
      w.reject(err);
    }
    this._rxQueue.length = 0;
  }

  _endResponseWindow() {
    this._acceptResponses = false;
    this._rxQueue.length = 0;
  }

  _handleInputReport(event) {
    const rid = (event?.reportId ?? 0) & 0xff;
    if (rid !== 0x13 && rid !== 0x00) return;

    const dv = event?.data;
    if (!dv) return;

    const frame20 = new Uint8Array(HID_COLLECTION.W3632_TOTAL_BYTES);
    frame20[0] = HID_COLLECTION.W3632_REPORT_ID;
    if (dv.byteLength >= 20 && dv.getUint8(0) === 0x13) {
      for (let i = 0; i < 20; i++) frame20[i] = dv.getUint8(i);
    } else {
      const copyLen = Math.min(19, dv.byteLength);
      for (let i = 0; i < copyLen; i++) frame20[1 + i] = dv.getUint8(i);
    }

    // Async notification `cmdId === 0x0A` (`0x40d5f0` in `ServiceThread_3632`):
    // `rx[5]` = subEvent (`0x02` = online/sleep change, `0x05` = battery, `0x08` = LED change)
    if (frame20[1] === W3632_CMD.NOTIFY_EVENT) {
      this._emit({
        dir: "RX",
        reportType: "Input",
        reportId: 0x13,
        commandName: `W24G_ASYNC_NOTIFY [ev=${formatHexByte(frame20[5])}]`,
        checksum: formatHexByte(frame20[19]),
        bytes: frame20,
        meta: { subEvent: frame20[5], arg1: frame20[6], arg2: frame20[7] },
      });
      if (typeof this.onNotify === "function") {
        this.onNotify({
          subEvent: frame20[5],
          arg1: frame20[6],
          arg2: frame20[7],
          online: frame20[5] === 0x02 ? frame20[6] !== 0 : undefined,
          raw: frame20,
        });
      }
      return;
    }

    // ACKs and read data only belong to an outstanding request. Notifications above
    // are dispatched even during pacing, between requests, or after a timeout.
    if (!this._acceptResponses) return;
    if (this._rxWaiters.length > 0) {
      const waiter = this._rxWaiters.shift();
      clearTimeout(waiter.timer);
      waiter.resolve(frame20);
    } else {
      this._rxQueue.push(frame20);
      if (this._rxQueue.length > 128) this._rxQueue.shift();
    }
  }

  _nextPacket(timeoutMs = this.ackTimeoutMs) {
    if (this._rxQueue.length > 0) {
      return Promise.resolve(this._rxQueue.shift());
    }
    return new Promise((resolve, reject) => {
      const waiter = {
        resolve,
        reject,
        timer: setTimeout(() => {
          const idx = this._rxWaiters.indexOf(waiter);
          if (idx >= 0) this._rxWaiters.splice(idx, 1);
          reject(new Error("W3632_TIMEOUT"));
        }, timeoutMs),
      };
      this._rxWaiters.push(waiter);
    });
  }

  /**
   * Waits for an Input Report `0x13` matching `(rx[1] & 0x7F) === (cmdId & 0x7F)`,
   * discarding up to 20 stale packets (`0x40d680` in `DeviceDriver.exe`).
   */
  async _waitForCmdPacket(cmdId, timeoutMs = this.ackTimeoutMs) {
    const expected = cmdId & 0x7f;
    for (let skipped = 0; skipped < 20; skipped++) {
      const pkt = await this._nextPacket(timeoutMs);
      if ((pkt[1] & 0x7f) === expected) {
        return pkt;
      }
    }
    throw new Error(`W3632_CMD_UNMATCH_0x${cmdId.toString(16)}`);
  }

  /**
   * Sends a single 20-byte frame (`buf[0] = 0x13`, `buf[19] = sum(buf[0..18]) & 0xFF`)
   * over WebHID `device.sendReport(0x13, buf.subarray(1, 20))`.
   */
  async _sendFrame20(frame20, commandName, meta = null) {
    frame20[0] = 0x13;
    frame20[19] = computeWirelessChecksum(frame20);
    this._lastTxTime = performance.now();
    await this.device.sendReport(0x13, frame20.subarray(1, 20));
    this._emit({
      dir: "TX",
      reportType: "Output",
      reportId: 0x13,
      commandName,
      checksum: formatHexByte(frame20[19]),
      bytes: new Uint8Array(frame20),
      meta,
    });
  }

  /**
   * Writes a block up to 512 bytes via 14-byte chunks (`CDev3632::AccessData` @ `0x40dae0`).
   * For payloads > 512 bytes (Macro `cmd 0x03`), `writeMacro` slices into 512B blocks first (`0x40e060`).
   */
  async writeBlock(cmdId, payload, { subCmd = 0, label = null, interDelayMs = null, maxRetries = 5, onProgress = this.onProgress } = {}) {
    const data = payload instanceof Uint8Array ? payload : Uint8Array.from(payload || []);
    const totalLen = Math.max(1, Math.min(HID_COLLECTION.W3632_MAX_BLOCK_BYTES, data.length));
    const totalPkts = Math.ceil(totalLen / HID_COLLECTION.W3632_CHUNK_PAYLOAD_BYTES);
    const expectsAck = (cmdId & 0x80) === 0 && cmdId !== W3632_CMD.FACTORY_RESET;
    const cmdTitle = label || W3632_CMD_NAMES[cmdId] || `W24G_CMD_${formatHexByte(cmdId)}`;
    reportProgress(onProgress, "write", cmdId, cmdTitle, 0, totalPkts);

    for (let pktIdx = 0; pktIdx < totalPkts; pktIdx++) {
      const start = pktIdx * HID_COLLECTION.W3632_CHUNK_PAYLOAD_BYTES;
      const chunk = data.subarray(start, Math.min(totalLen, start + HID_COLLECTION.W3632_CHUNK_PAYLOAD_BYTES));
      const chunkLen = Math.max(1, chunk.length);

      const frame20 = new Uint8Array(20);
      frame20[0] = 0x13;
      frame20[1] = cmdId & 0xff;
      frame20[2] = totalPkts & 0xff;
      frame20[3] = pktIdx & 0xff;
      frame20[4] = (((subCmd & 0x0f) << 4) | (chunkLen & 0x0f)) & 0xff;
      frame20.set(chunk, 5);

      const pktSuffix = totalPkts > 1 ? ` [${pktIdx + 1}/${totalPkts}]` : "";

      let acked = false;
      let lastErr = null;
      for (let attempt = 0; attempt <= maxRetries && !acked; attempt++) {
        const pacing = interDelayMs ?? (this.fastTiming ? 0 : this._adaptivePacingMs);
        const wait = pacing - (performance.now() - this._lastTxTime);
        if (wait > 0) await sleepMs(wait);

        this._acceptResponses = expectsAck;
        try {
          await this._sendFrame20(frame20, `${cmdTitle}${pktSuffix}`, {
            cmdId,
            subCmd,
            pktIdx,
            totalPkts,
            chunkLen,
            attempt,
          });
          if (!expectsAck) {
            acked = true;
            break;
          }

          const ack = await this._waitForCmdPacket(cmdId, this.ackTimeoutMs);
          this._emit({
            dir: "RX",
            reportType: "Input",
            reportId: 0x13,
            commandName: `${cmdTitle}${pktSuffix} [ACK]`,
            checksum: formatHexByte(ack[19]),
            bytes: ack,
            meta: { cmdId: ack[1], status: ack[2] },
          });

          // `(ack[2] & 0x80) !== 0` or `(ack[1] & 0x80) !== 0` indicates CRC/NACK (`0x40d6a5`)
          if ((ack[2] & 0x80) !== 0 || (ack[1] & 0x80) !== 0) {
            throw new Error(`W3632_CRC_NACK cmd=${formatHexByte(cmdId)} pkt=${pktIdx}`);
          }
          acked = true;
          if (attempt === 0 && this._adaptivePacingMs > 0 && ++this._cleanAckCount === 16) {
            const step = W3632_PACING_MS.indexOf(this._adaptivePacingMs);
            this._adaptivePacingMs = W3632_PACING_MS[step - 1];
            this._cleanAckCount = 0;
          }
        } catch (err) {
          lastErr = err;
          this._cleanAckCount = 0;
          if (err?.message === "W3632_TIMEOUT" || err?.message?.startsWith("W3632_CRC_NACK")) {
            const step = W3632_PACING_MS.indexOf(this._adaptivePacingMs);
            this._adaptivePacingMs = W3632_PACING_MS[Math.min(step + 1, W3632_PACING_MS.length - 1)];
          }
        } finally {
          this._endResponseWindow();
        }
      }

      if (!acked) {
        throw lastErr || new Error(`W3632 write failed for ${cmdTitle} packet ${pktIdx}`);
      }
      reportProgress(onProgress, "write", cmdId, cmdTitle, pktIdx + 1, totalPkts);
    }

    return true;
  }

  /**
   * Writes payloads of any size, slicing macro buffers > 512B into 512B blocks with `subCmd = blockIdx`
   * and a 60 ms inter-block delay in WebHID.
   */
  async write(cmdId, payload, options = {}) {
    const data = payload instanceof Uint8Array ? payload : Uint8Array.from(payload || []);
    const { onProgress = this.onProgress } = options;
    const cmdTitle = options.label || W3632_CMD_NAMES[cmdId] || `W24G_CMD_${formatHexByte(cmdId)}`;
    if (cmdId === W3632_CMD.FACTORY_RESET) {
      const frame20 = new Uint8Array(20);
      frame20[0] = 0x13;
      frame20[1] = W3632_CMD.FACTORY_RESET;
      frame20[2] = 0x01;
      frame20[3] = 0x00;
      frame20[4] = 0x00;
      reportProgress(onProgress, "write", cmdId, cmdTitle, 0, 1);
      await this._sendFrame20(frame20, cmdTitle, { cmdId });
      reportProgress(onProgress, "write", cmdId, cmdTitle, 1, 1);
      return true;
    }

    if (data.length <= HID_COLLECTION.W3632_MAX_BLOCK_BYTES) {
      return this.writeBlock(cmdId, data, options);
    }

    const blockBytes = HID_COLLECTION.W3632_MAX_BLOCK_BYTES;
    const chunkBytes = HID_COLLECTION.W3632_CHUNK_PAYLOAD_BYTES;
    const totalBlocks = Math.ceil(data.length / blockBytes);
    const packetsPerBlock = Math.ceil(blockBytes / chunkBytes);
    const lastBlockBytes = data.length - (totalBlocks - 1) * blockBytes;
    const totalPkts = (totalBlocks - 1) * packetsPerBlock + Math.ceil(lastBlockBytes / chunkBytes);
    reportProgress(onProgress, "write", cmdId, cmdTitle, 0, totalPkts);
    for (let blk = 0; blk < totalBlocks; blk++) {
      const start = blk * blockBytes;
      const slice = data.subarray(start, start + blockBytes);
      await this.writeBlock(cmdId, slice, {
        ...options,
        subCmd: blk,
        label: `${cmdTitle} [Blk ${blk + 1}/${totalBlocks}]`,
        onProgress: ({ sent }) => {
          if (sent > 0) reportProgress(onProgress, "write", cmdId, cmdTitle, blk * packetsPerBlock + sent, totalPkts);
        },
      });
      if (!this.fastTiming && blk + 1 < totalBlocks) {
        await sleepMs(60);
      }
    }
    return true;
  }

  /**
   * Sends a 1-packet Wireless Read command and reassembles `N = rx[2] & 0x7F` 14-byte Input Reports
   * (`CDev3632::SendCMD` @ `0x40dd80` & `SendCMD_3632` @ `0x40e510`).
   *
   * Note on `argByte4`:
   *  - `0x06` for `READ_PSD` (`cmd = 0x05`) -> `[0x13, 0x05, 0x01, 0x00, 0x06, 0..0, 0x1F]`
   *  - `0x00` for `READ_ONLINE` (`cmd = 0x07`) -> `[0x13, 0x07, 0x01, 0x00, 0x00, 0..0, 0x1B]`
   *  - `0x00` for `READ_LED_CONFIG` (`cmd = 0x44`, 128B) & `READ_BATTERY` (`cmd = 0x4A`, 2B).
   */
  async read(
    cmdId,
    expectedLen,
    {
      argByte4 = 0x00,
      reqByte5 = 0x00,
      label = null,
      maxRetries = 2,
      maxEmptyRetries = null,
      timeoutMs = this.ackTimeoutMs,
      onProgress = this.onProgress,
    } = {}
  ) {
    const targetLen = Math.max(1, Number(expectedLen) || 1);
    const cmdTitle = label || W3632_CMD_NAMES[cmdId] || `W24G_READ_${formatHexByte(cmdId)}`;
    let lastErr = null;

    // Preserve checksum-verified packets across retries so 1-2 RF drops in a 36/37-packet
    // un-ACKed burst are seamlessly healed by the next attempt without losing earlier chunks.
    const out = new Uint8Array(targetLen);
    const seenIndices = new Set();
    let expectedTotalPkts = null;
    let firstSubCmd = null;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      reportProgress(
        onProgress,
        "read",
        cmdId,
        cmdTitle,
        seenIndices.size,
        expectedTotalPkts ?? Math.ceil(targetLen / HID_COLLECTION.W3632_CHUNK_PAYLOAD_BYTES)
      );
      this._acceptResponses = true;
      try {
        const req20 = new Uint8Array(20);
        req20[0] = 0x13;
        req20[1] = cmdId & 0xff;
        req20[2] = 0x01;
        req20[3] = 0x00;
        req20[4] = argByte4 & 0xff;
        req20[5] = reqByte5 & 0xff;

        await this._sendFrame20(req20, `${cmdTitle} [Req]`, {
          cmdId,
          argByte4,
          ...(reqByte5 ? { reqByte5 } : {}),
          expectedLen: targetLen,
          attempt,
        });

        let attemptLastIdx = -1;
        while (true) {
          const rx = await this._waitForCmdPacket(cmdId, timeoutMs);
          this._emit({
            dir: "RX",
            reportType: "Input",
            reportId: 0x13,
            commandName: `${cmdTitle} [Resp ${(rx[3] & 0xff) + 1}/${(rx[2] & 0x7f) || 1}]`,
            checksum: formatHexByte(rx[19]),
            bytes: rx,
            meta: { cmdId: rx[1], totalPkts: rx[2] & 0x7f, pktIdx: rx[3], subCmd: (rx[4] >>> 4) & 0x0f },
          });

          if ((rx[1] & 0x80) !== 0 || (rx[2] & 0x80) !== 0) {
            throw new Error(`W3632_READ_CRC_ERR cmd=${formatHexByte(cmdId)}`);
          }
          if (computeWirelessChecksum(rx) !== rx[19]) {
            continue;
          }

          const totalPkts = Math.max(1, rx[2] & 0x7f);
          const pktIdx = rx[3] & 0xff;
          if (pktIdx >= totalPkts) throw new Error(`W3632_PACKAGE_INDEX ${pktIdx}/${totalPkts}`);
          if (expectedTotalPkts == null) {
            expectedTotalPkts = totalPkts;
            firstSubCmd = (rx[4] >>> 4) & 0x0f;
          } else if (expectedTotalPkts !== totalPkts) {
            expectedTotalPkts = totalPkts;
            seenIndices.clear();
            out.fill(0);
          }

          if (!seenIndices.has(pktIdx)) {
            const offset = pktIdx * HID_COLLECTION.W3632_CHUNK_PAYLOAD_BYTES;
            let chunkLen = rx[4] & 0x0f;
            if (chunkLen === 0 || chunkLen > 14) {
              chunkLen = Math.min(14, Math.max(0, targetLen - offset));
            }
            const copyLen = Math.max(0, Math.min(chunkLen, 14, targetLen - offset));
            if (copyLen > 0) {
              out.set(rx.subarray(5, 5 + copyLen), offset);
            }
            seenIndices.add(pktIdx);
            reportProgress(onProgress, "read", cmdId, cmdTitle, seenIndices.size, expectedTotalPkts);
          }

          attemptLastIdx = Math.max(attemptLastIdx, pktIdx);
          if (pktIdx >= expectedTotalPkts - 1) {
            if (seenIndices.size >= expectedTotalPkts) {
              out._meta = { totalPkts: expectedTotalPkts, subCmd: firstSubCmd, attempts: attempt + 1 };
              return out;
            }
            throw new Error(`W3632_PACKAGE_LEAK got=${seenIndices.size}/${expectedTotalPkts}`);
          }
        }
      } catch (err) {
        lastErr = err;
        // If we already healed every packet before a trailing timeout, succeed cleanly!
        if (expectedTotalPkts != null && seenIndices.size >= expectedTotalPkts) {
          out._meta = { totalPkts: expectedTotalPkts, subCmd: firstSubCmd, attempts: attempt + 1 };
          return out;
        }
      } finally {
        this._endResponseWindow();
      }
      if (maxEmptyRetries != null && seenIndices.size === 0 && attempt >= maxEmptyRetries) {
        break;
      }
      if (!this.fastTiming && attempt < maxRetries) {
        await sleepMs(90);
      }
    }

    throw lastErr || new Error(`W3632 read failed for ${cmdTitle}`);
  }
}

/**
 * ============================================================================
 * 3. `Fw=0` Legacy Wired USB Transport — 65-Byte Feature Report `0x0A` (`CDevRKKB`)
 * ============================================================================
 */
export class RkkbWiredTransport {
  constructor(hidDevice, { reportId = 0x0a, simulated = false, onPacket = null, onProgress = null, fastTiming = false } = {}) {
    this.device = hidDevice;
    this.mode = "rkkb";
    this.isWireless = false;
    this.isBluetooth = false;
    this.reportId = reportId & 0xff;
    this.simulated = Boolean(simulated);
    this.onPacket = onPacket;
    this.onProgress = onProgress;
    this.fastTiming = Boolean(fastTiming || simulated);
  }

  async open() {
    if (!this.device.opened) {
      await this.device.open();
    }
  }

  async close() {
    if (this.device.opened && !this.simulated) {
      await this.device.close();
    }
  }

  _emit(pkt) {
    if (typeof this.onPacket === "function") {
      this.onPacket({ simulated: this.simulated, ...pkt });
    }
  }

  /**
   * Splits `payload` into 62-byte chunks with **1-based `pkgIndex`** (`1..totalPkgs`)
   * over Feature Report `0x0A` (`CDevRKKB::WriteDevice` @ `0x4135e0`).
   */
  async writePayload(payload, { label = "RKKB_WRITE", interDelayMs = 8, onProgress = this.onProgress } = {}) {
    const data = payload instanceof Uint8Array ? payload : Uint8Array.from(payload || []);
    const totalPkgs = Math.max(1, Math.ceil(data.length / HID_COLLECTION.RKKB_CHUNK_PAYLOAD_BYTES));
    const delay = this.fastTiming ? 0 : interDelayMs;
    const cmdId = data[0] ?? null;
    reportProgress(onProgress, "write", cmdId, label, 0, totalPkgs);

    for (let idx0 = 0; idx0 < totalPkgs; idx0++) {
      const start = idx0 * HID_COLLECTION.RKKB_CHUNK_PAYLOAD_BYTES;
      const chunk = data.subarray(start, Math.min(data.length, start + HID_COLLECTION.RKKB_CHUNK_PAYLOAD_BYTES));

      const frame65 = new Uint8Array(HID_COLLECTION.RKKB_FEATURE_TOTAL_BYTES);
      frame65[0] = this.reportId;
      frame65[1] = totalPkgs & 0xff;
      frame65[2] = (idx0 + 1) & 0xff; // 1-BASED chunk index (`inc bl` from 1 @ 0x413627)!
      frame65.set(chunk, 3);

      if (idx0 > 0 && delay > 0) await sleepMs(delay);
      await this.device.sendFeatureReport(this.reportId, frame65.subarray(1));

      this._emit({
        dir: "TX",
        reportType: "Feature",
        reportId: this.reportId,
        commandName: totalPkgs > 1 ? `${label} [${idx0 + 1}/${totalPkgs}]` : label,
        checksum: formatHexByte(computeSummaryByteSum(frame65)),
        bytes: frame65,
        meta: { totalPkgs, pkgIndex: idx0 + 1 },
      });
      reportProgress(onProgress, "write", cmdId, label, idx0 + 1, totalPkgs);
    }
    return true;
  }
}
