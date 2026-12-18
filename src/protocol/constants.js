/**
 * KZZI RGB Keyboard (M HUB Web) — Verified Protocol Constants, VID/PIDs, Opcodes & Tables
 *
 * Reverse-engineered directly from `DeviceDriver.exe` (x86 PE32, ImageBase 0x00400000):
 *  - `Cfg.ini` & `InitDevIniNode` @ 0x447980..0x447e80
 *  - `IsWirelessVIDPID` @ 0x447ea0 & `FindWireless` @ 0x416230
 *  - `CDevG5KB` @ 0x40eae0 (Fw=1 & Fw=2 Wired 520B Feature Report)
 *  - `CDev3632` @ 0x40d2b0 (Fw=1 & Fw=2 2.4G/BT Wireless 20B Report ID 0x13)
 *  - `CDevRKKB` @ 0x413500 (Fw=0 Wired 65B Feature Report ID 0x0A)
 *  - `VK_TO_HID_TABLE` @ 0x5d80d0 (114 exact (vk, hid) byte pairs)
 */

export const KZZI_VENDOR_ID = 0x258a; // Sino Wealth Electronic Ltd. (9610)
export const K68_PRODUCT_ID = 0x0108; // Primary target: KZZI K68 (Kzzi-K68, Fw=1)
export const K68_PSD = Object.freeze([0x03, 0x00, 0x00, 0x00, 0x00, 0x02]);
export const K68_RGB_ORDER = Object.freeze([1, 0, 2]); // GRB (KB.ini RGBIndex=1,0,2)

/**
 * All 55 wired USB PIDs under VID 0x258A from `Cfg.ini` & `Dev/<PID>/KB.ini`, partitioned by `[OPT] Fw=`.
 */
export const WIRED_PIDS_BY_FW = Object.freeze({
  0: Object.freeze([
    0x0049, 0x004a, 0x004b, 0x004c, 0x004d, 0x004f, 0x0055, 0x0056,
    0x0059, 0x005a, 0x005b, 0x005c, 0x005d, 0x005e, 0x0064, 0x0065,
    0x0067, 0x0068, 0x0069, 0x006f, 0x0070, 0x0075, 0x0078, 0x0079,
    0x007a, 0x007c, 0x007d, 0x0089, 0x008c, 0x00a2, 0x00aa, 0x00c6,
  ]),
  1: Object.freeze([
    0x00cf, 0x0108, 0x0112, 0x0114, 0x0149, 0x0160, 0x017d, 0x0186,
    0x0195, 0x01aa, 0x01ae, 0x01b0, 0x01b6, 0x01d5, 0x0253, 0x0260,
    0x027d, 0x029b, 0x029f,
  ]),
  2: Object.freeze([
    0x01b2, 0x01c8, 0x01da, 0x024d,
  ]),
});

export const WIRED_PID_TO_FW = Object.freeze(
  Object.fromEntries(
    Object.entries(WIRED_PIDS_BY_FW).flatMap(([fw, pids]) =>
      pids.map((pid) => [pid, Number(fw)])
    )
  )
);

/**
 * Shared 2.4G wireless receivers & Bluetooth VID:PID pairs (`IsWirelessVIDPID` @ 0x447ea0).
 */
export const WIRELESS_VID_PIDS = Object.freeze([
  Object.freeze({ vendorId: 0x3554, productId: 0xfa09, transport: "2.4G", isBluetooth: false, label: "KZZI 2.4G Wireless Receiver (3554:FA09)" }),
  Object.freeze({ vendorId: 0x3554, productId: 0xfa07, transport: "BT",   isBluetooth: true,  label: "KZZI Bluetooth BLE (3554:FA07)" }),
  Object.freeze({ vendorId: 0x05ac, productId: 0x024f, transport: "BT",   isBluetooth: true,  label: "KZZI Bluetooth Classic/Mac (05AC:024F)" }),
  Object.freeze({ vendorId: 0x258a, productId: 0x0030, transport: "2.4G", isBluetooth: false, label: "Sino Wealth 2.4G Receiver (258A:0030)" }),
  Object.freeze({ vendorId: 0x258a, productId: 0x0148, transport: "2.4G", isBluetooth: false, label: "Sino Wealth 2.4G Receiver (258A:0148)" }),
  Object.freeze({ vendorId: 0x258a, productId: 0x0150, transport: "2.4G", isBluetooth: false, label: "Sino Wealth 2.4G Receiver (258A:0150)" }),
  Object.freeze({ vendorId: 0x258a, productId: 0x01bb, transport: "2.4G", isBluetooth: false, label: "Sino Wealth 2.4G Receiver (258A:01BB)" }),
  Object.freeze({ vendorId: 0x258a, productId: 0x0233, transport: "2.4G", isBluetooth: false, label: "KZZI 2.4G Receiver (258A:0233)" }),
]);

/**
 * Default WebHID requestDevice filters covering all 0x258A wired/dongle devices + 2.4G/BT dongles,
 * scoped to vendor control Usage Pages (`0xFF02`, `0xFF00`, `0xFF03`) so Chromium's WebHID chooser
 * hides duplicate Consumer/System HID interfaces on Windows and presents ONLY the exact control channel!
 */
export const ALL_WEBHID_FILTERS = Object.freeze([
  Object.freeze({ vendorId: 0x3554, productId: 0xfa09, usagePage: 0xff02, usage: 0x0002 }),
  Object.freeze({ vendorId: 0x3554, productId: 0xfa07, usagePage: 0xff02, usage: 0x0002 }),
  Object.freeze({ vendorId: 0x05ac, productId: 0x024f, usagePage: 0xff02, usage: 0x0002 }),
  Object.freeze({ vendorId: 0x258a, usagePage: 0xff00 }),
  Object.freeze({ vendorId: 0x258a, usagePage: 0xff02 }),
  Object.freeze({ vendorId: 0x258a, usagePage: 0xff03 }),
]);

/**
 * Complete 6-byte `Psd` wireless signature table (`Dev/<PID>/KB.ini` `[OPT] Psd=`)
 * used by `FindWireless` (@ 0x41634a) to identify the exact keyboard model behind a shared dongle.
 * Note: `0149` and `01AA` (both `Kzzi-K75Pro`) share `03:00:00:00:00:67`.
 */
export const PSD_HEX_TO_PID = Object.freeze({
  "02:00:00:00:00:36": "00CF", // Kzzi-K75 RGB
  "03:00:00:00:00:02": "0108", // Kzzi-K68
  "02:00:00:00:00:37": "0112", // Kzzi-K75 RGB key
  "03:00:00:00:00:04": "0114", // Kzzi-K84
  "03:00:00:00:00:67": "0149", // Kzzi-K75Pro (shared with 01AA)
  "06:00:00:00:00:01": "0160", // Kzzi-Z98
  "03:00:00:00:00:e0": "017D", // Kzzi-K20RGB
  "03:00:00:00:00:fc": "0186", // Kzzi-K68Pro
  "03:00:00:00:01:0a": "0195", // Kzzi-K98
  "03:00:00:00:01:34": "01AE", // Kzzi-K87
  "03:00:00:00:01:44": "01B0", // KZZI-K75RGB Lite
  "06:00:00:00:00:1d": "01B2", // Kzzi-K21 (Fw=2)
  "03:00:00:00:01:68": "01B6", // Kzzi-i75 RGB
  "0a:00:00:00:00:02": "01C8", // Kzzi-K98Pro (Fw=2)
  "03:00:00:00:01:d7": "01D5", // Kzzi-K87MAX
  "0a:00:00:00:00:08": "01DA", // Kzzi-K87Pro (Fw=2)
  "0a:00:00:00:00:2d": "024D", // Kzzi-K75V2Pro (Fw=2)
  "03:00:00:00:03:a2": "0253", // Kzzi-K75V2
  "03:00:00:00:03:bb": "0260", // Kzzi-Z75
  "03:00:00:00:03:d7": "027D", // Kzzi K98V2
  "03:00:00:00:03:f3": "029B", // Kzzi-i98
  "03:00:00:00:03:f7": "029F", // Kzzi-i20
});

/**
 * HID Interface & Framing Sizes
 */
export const HID_COLLECTION = Object.freeze({
  USAGE_PAGE_FF00: 0xff00,
  USAGE_PAGE_FF02: 0xff02,
  USAGE_PAGE_FF03: 0xff03, // Secondary Screen GIF collection when ShowScreen=2
  USAGE_01: 0x0001,
  USAGE_02: 0x0002,

  G5_FEATURE_TOTAL_BYTES: 520,   // 1B Report ID + 7B Header + 512B Page Payload
  G5_FEATURE_DATA_BYTES: 519,    // Passed to WebHID sendFeatureReport(reportId, Uint8Array(519))
  G5_PAGE_PAYLOAD_BYTES: 512,
  G5_DEFAULT_REPORT_ID: 0x06,

  W3632_REPORT_ID: 0x13,
  W3632_TOTAL_BYTES: 20,         // 1B Report ID (0x13) + 19B Data (incl. 1B sum checksum at [19])
  W3632_DATA_BYTES: 19,          // Passed to WebHID sendReport(0x13, Uint8Array(19))
  W3632_CHUNK_PAYLOAD_BYTES: 14, // Bytes [5..18] per 20B packet
  W3632_MAX_BLOCK_BYTES: 512,    // Macro blocks sliced into 512B blocks

  RKKB_REPORT_ID: 0x0a,
  RKKB_FEATURE_TOTAL_BYTES: 65,  // 1B Report ID (0x0A) + 2B [totalPkgs, pkgIdx1Based] + 62B Chunk
  RKKB_FEATURE_DATA_BYTES: 64,   // Passed to WebHID sendFeatureReport(0x0A, Uint8Array(64))
  RKKB_CHUNK_PAYLOAD_BYTES: 62,
});

/**
 * Fw=1 & Fw=2 Wired Opcodes (`CDevG5KB::AccessData` @ 0x40f9d0, 520B Feature Report)
 */
export const G5_CMD = Object.freeze({
  WRITE_KEY_MATRIX: 0x03,   // subCmd = layer (0..3), 504B (126 * uint32 LE)
  WRITE_LED_CONFIG: 0x04,   // subCmd = 0, 128B ending in 0x5A, 0xA5
  WRITE_MACRO: 0x05,        // subCmd = 0, up to 4096B (200ms page delay)
  WRITE_CUSTOM_RGB: 0x06,   // subCmd = group (0..9), 378B planar [Ch0[126], Ch1[126], Ch2[126]]
  WRITE_REALTIME_RGB: 0x08, // subCmd = 0, 378B interleaved (10ms delay)
  NOTIFY_EVENT: 0x0a,       // 8B Input Report async event
  WRITE_PALETTE: 0x0a,      // subCmd = 0, (modeCount + 1) * 21B (7 * 3B per mode)
  WRITE_SCREEN_PARAM: 0x0b, // subCmd = 0, 14B SysParam (vol, cpu, mem, date/time)
  WRITE_SCREEN_GIF: 0x0c,   // subCmd = frameIdx, RGB565/mono pages
  WRITE_SCREEN_META: 0x0d,  // subCmd = 0, 5B GIF metadata
  FACTORY_RESET: 0x11,      // subCmd = 0, 1B [0x00] (when CmdReset=1)
  WRITE_OPEN_URL: 0x12,     // subCmd = 0, ASCII URL bytes (up to 81B)

  READ_PSD: 0x82,           // subCmd = 1, 6B Psd signature
  READ_KEY_MATRIX: 0x83,    // subCmd = layer (0..3), 504B (126 * uint32 LE)
  READ_LED_CONFIG: 0x84,    // subCmd = 0, 128B config block (0x5A, 0xA5 at [126..127])
  READ_MACRO: 0x85,         // subCmd = 0, up to 4096B compiled macro buffer
  READ_CUSTOM_RGB: 0x86,    // subCmd = group (0..9), 378B planar custom RGB
  READ_BATTERY: 0x87,       // subCmd = 0, 2B [percent (0..100), chargeFlags]
  READ_REALTIME: 0x88,      // subCmd = 0
  READ_PALETTE: 0x8a,       // subCmd = 0, (modeCount + 1) * 21B mode 7-color palettes
});

/**
 * Fw=1 & Fw=2 Wireless Opcodes (`CDev3632` @ 0x40dae0 / 0x40dd80 / 0x40e510, 20B Report 0x13)
 */
export const W3632_CMD = Object.freeze({
  WRITE_KEY_MATRIX: 0x01,   // subCmd = layer (0..3), 504B (36 * 14B packets)
  WRITE_CUSTOM_RGB: 0x02,   // subCmd = group (0..9), 378B planar (27 * 14B packets)
  WRITE_MACRO: 0x03,        // subCmd = 512B blockIdx (0..7), up to 4096B
  WRITE_LED_CONFIG: 0x04,   // subCmd = 0, 128B (10 * 14B packets)
  READ_PSD: 0x05,           // SendCMD_3632(cmd=0x05, arg2=0x06, len=6)
  FACTORY_RESET: 0x06,      // 1B [0x00], fire-and-forget (no ACK)
  READ_ONLINE: 0x07,        // SendCMD_3632(cmd=0x07, arg2=0x00, len=1) -> 1=awake, 0=sleeping
  WRITE_PALETTE: 0x09,      // subCmd = 0, (modeCount + 1) * 21B
  NOTIFY_EVENT: 0x0a,       // Async Input Report 0x13 notification (rx[5]=subEvent)
  WRITE_SCREEN_PARAM: 0x0b, // subCmd = 0, 14B SysParam
  WRITE_OPEN_URL: 0x12,     // subCmd = 0, ASCII URL bytes
  READ_KEY_MATRIX: 0x41,    // Multi-packet read: argByte4=(layer<<4), 504B (36 Input Reports)
  READ_CUSTOM_RGB: 0x42,    // Multi-packet read: argByte4=(group<<4), 378B planar (27 Input Reports)
  READ_MACRO: 0x43,         // Multi-packet read: argByte4=(blockIdx<<4), 512B/block (37 Input Reports)
  READ_LED_CONFIG: 0x44,    // Multi-packet read: 128B (10 Input Reports)
  READ_PALETTE: 0x49,       // Multi-packet read: (modeCount + 1) * 21B (35 Input Reports on K68)
  READ_BATTERY: 0x4a,       // Read 2B: [percent (0..100), statusFlags]
  WRITE_REALTIME_RGB: 0x88, // RLE color-grouped payload <=200B, fire-and-forget (no ACK)
});

/**
 * Fw=0 (`CDevRKKB` @ 0x4135e0) 2-byte Payload Headers over Feature Report 0x0A
 */
export const RKKB_HEADER = Object.freeze({
  KEY_MATRIX_DEFAULT: Object.freeze([0x01, 0xf8]), // + 504B = 506B
  KEY_MATRIX_FN1: Object.freeze([0x10, 0xf8]),     // + 504B = 506B
  LED_CONFIG: Object.freeze([0x02, 0x29]),         // 60B total
  CUSTOM_RGB: Object.freeze([0x03, 0x7e]),         // + 1B group + 378B interleaved = 381B
  MACRO_BUFFER: Object.freeze([0x04, 0x00]),       // + 10 * 192B = 1922B
  MUSIC_RGB: Object.freeze([0x06, 0x00]),
});

/**
 * Hardware Matrix & Config Constants
 */
export const HW_MATRIX_KEY_COUNT = 126;          // 126 * 4B = 504B per layer, 126 * 3B = 378B RGB
export const HW_MATRIX_BYTE_LENGTH = 504;
export const HW_CUSTOM_RGB_BYTE_LENGTH = 378;
export const HW_CONFIG128_BYTE_LENGTH = 128;
export const HW_MACRO_MAX_BYTE_LENGTH = 4096;
export const CFG128_MAGIC_0 = 0x5a;              // cfg[126]
export const CFG128_MAGIC_1 = 0xa5;              // cfg[127]

/**
 * Desktop Binary File Format Constants (`.dct` / `.dse`)
 */
export const DCT_CONSTANTS = Object.freeze({
  PRO_MAGIC: 0xfcfb999a,
  PRO_RECORD_SIZE: 0x3e18,      // 15,896 bytes per profile
  PRO_PROFILE_COUNT: 4,         // 4 * 15,896 = 63,584 bytes in pro.dct
  PRO_TOTAL_SIZE: 63584,
  PRO_SLOT_COUNT: 132,          // 132 * 16B = 2,112B (0x840) per layer
  PRO_SLOT_SIZE: 16,
  PRO_LAYER_COUNT: 4,           // 0=Default, 1=FN1, 2=FN2, 3=Tap

  // Exact profile offsets inside each 0x3E18 record (verified @ 0x45e440 & 0108/pro.dct)
  OFF_MAGIC: 0x0000,
  OFF_PROFILE_ID: 0x0004,
  OFF_NAME_UTF16: 0x0008,       // 40 bytes (wchar_t[20])
  OFF_KEY_DIRTY_MASK: 0x0030,
  OFF_ACTIVE_LAYER: 0x0034,
  OFF_LAYER_0: 0x0038,
  OFF_LAYER_1: 0x0878,
  OFF_LAYER_2: 0x10b8,
  OFF_LAYER_3: 0x18f8,
  OFF_REALTIME_ACTIVE: 0x2138,
  OFF_ACTIVE_LED_MODE: 0x213c,  // 0-based mode index (0..18 on K68)
  OFF_LED_MODES: 0x2140,        // 24 * 0x24B (36 bytes per mode)
  OFF_ACTIVE_CUSTOM_GRP: 0x24a0,
  OFF_CUSTOM_DIRTY_MASK: 0x24a4,
  OFF_CUSTOM_RGB_GROUPS: 0x24a8,// 10 * 132 * 4B COLORREF (0x00BBGGRR)
  OFF_ACTIVE_MUSIC_MODE: 0x3b5c,
  OFF_MUSIC_MODES: 0x3b60,      // 8 * 0x24B
  OFF_PROFILE_FLAGS: 0x3c80,    // uint16 (0x0001)
  OFF_DEBOUNCE_INDEX: 0x3c82,   // uint8
  OFF_AUTO_OS_FLAG: 0x3c83,     // uint8 (1 = Auto OS)
  OFF_TAP_DISABLED: 0x3c84,     // uint32 (1 = Tap off, 0 = Tap enabled)
  OFF_TAP_DELAY: 0x3c88,        // uint32 (default 20)
  OFF_SIDE_LED_MODE: 0x3c90,
  OFF_SIDE_LED_MODES: 0x3c94,   // 8 * 0x24B
  OFF_SLEEP_INDEX: 0x3db8,      // uint32 (1=5m, 2=10m, 3=20m, 4=Never)
  OFF_TOUCH_ENABLED: 0x3dc4,    // uint8
  OFF_OPEN_URL_STR: 0x3dc5,     // up to 81 bytes + null

  EFFECT_DSE_MAGIC: 0xa0a19999,
  EFFECT_DSE_RECORD_SIZE: 0x4e8,// 1,256 bytes per record (+ 4B curId header = 1,260B)

  MAC_DCT_MAGIC: 0xfafb88a0,
  MAC_DCT_RECORD_SIZE: 0x342,   // 834 bytes per macro record
});

/**
 * Default 7 palette colors per LED mode (`DeviceDriver.exe` @ 0x45e000, RGB hex)
 */
export const DEFAULT_MODE_PALETTE_7 = Object.freeze([
  "#FF0000",
  "#00FF00",
  "#0000FF",
  "#FFFF00",
  "#FF00FF",
  "#00FFFF",
  "#FFFFFF",
]);

/**
 * Exact 114-entry Windows Virtual-Key (VK) <-> USB HID Usage table
 * extracted verbatim from `DeviceDriver.exe` `.rdata` @ `0x5d80d0` (file offset `0x1d68d0`, 228 bytes),
 * plus generic Win32 modifier VK aliases (`0x10..0x12`) at the end.
 */
export const VK_HID_PAIRS = Object.freeze([
  [0xe2, 0x64], [0x1b, 0x29], [0x70, 0x3a], [0x71, 0x3b], [0x72, 0x3c], [0x73, 0x3d],
  [0x74, 0x3e], [0x75, 0x3f], [0x76, 0x40], [0x77, 0x41], [0x78, 0x42], [0x79, 0x43],
  [0x7a, 0x44], [0x7b, 0x45], [0x41, 0x04], [0x42, 0x05], [0x43, 0x06], [0x44, 0x07],
  [0x45, 0x08], [0x46, 0x09], [0x47, 0x0a], [0x48, 0x0b], [0x49, 0x0c], [0x4a, 0x0d],
  [0x4b, 0x0e], [0x4c, 0x0f], [0x4d, 0x10], [0x4e, 0x11], [0x4f, 0x12], [0x50, 0x13],
  [0x51, 0x14], [0x52, 0x15], [0x53, 0x16], [0x54, 0x17], [0x55, 0x18], [0x56, 0x19],
  [0x57, 0x1a], [0x58, 0x1b], [0x59, 0x1c], [0x5a, 0x1d], [0x31, 0x1e], [0x32, 0x1f],
  [0x33, 0x20], [0x34, 0x21], [0x35, 0x22], [0x36, 0x23], [0x37, 0x24], [0x38, 0x25],
  [0x39, 0x26], [0x30, 0x27], [0x09, 0x2b], [0x14, 0x39], [0x0d, 0x28], [0x08, 0x2a],
  [0x20, 0x2c], [0xdb, 0x2f], [0xdd, 0x30], [0xdc, 0x31], [0xba, 0x33], [0xde, 0x34],
  [0xbc, 0x36], [0xbe, 0x37], [0xbf, 0x38], [0xc0, 0x35], [0xbb, 0x2e], [0xbd, 0x2d],
  [0x2c, 0x46], [0x91, 0x47], [0x13, 0x48], [0x2d, 0x49], [0x24, 0x4a], [0x21, 0x4b],
  [0x2e, 0x4c], [0x23, 0x4d], [0x22, 0x4e], [0x26, 0x52], [0x28, 0x51], [0x25, 0x50],
  [0x27, 0x4f], [0x61, 0x59], [0x62, 0x5a], [0x63, 0x5b], [0x64, 0x5c], [0x65, 0x5d],
  [0x66, 0x5e], [0x67, 0x5f], [0x68, 0x60], [0x69, 0x61], [0x60, 0x62], [0x6b, 0x57],
  [0x6d, 0x56], [0x6a, 0x55], [0x6f, 0x54], [0x90, 0x53], [0xfd, 0x58], [0x6e, 0x63],
  [0xa2, 0xe0], [0xa0, 0xe1], [0xa4, 0xe2], [0x5b, 0xe3], [0xa3, 0xe4], [0xa1, 0xe5],
  [0xa5, 0xe6], [0x5c, 0xe7], [0x5d, 0x65], [0xc2, 0x85], [0xc1, 0x87], [0xc3, 0x89],
  [0xd8, 0x32], [0xda, 0x8a], [0xd7, 0x88], [0xeb, 0x8b], [0xc4, 0x90], [0xc5, 0x91],
  // Extra F13..F24 & generic Win32 Shift/Ctrl/Alt VK aliases
  [0x7c, 0x68], [0x7d, 0x69], [0x7e, 0x6a], [0x7f, 0x6b], [0x80, 0x6c], [0x81, 0x6d],
  [0x82, 0x6e], [0x83, 0x6f], [0x84, 0x70], [0x85, 0x71], [0x86, 0x72], [0x87, 0x73],
  [0x10, 0xe1], [0x11, 0xe0], [0x12, 0xe2],
]);

export const VK_TO_HID = Object.freeze(Object.fromEntries(VK_HID_PAIRS));

export const HID_TO_VK = Object.freeze(
  Object.fromEntries(
    // Process in reverse so canonical VK codes (0xA0..0xA5) win over generic aliases (0x10..0x12)
    [...VK_HID_PAIRS].reverse().map(([vk, hid]) => [hid, vk])
  )
);

/**
 * Modifier Bitmask <-> VK / HID Usage Mapping (`0x410b00`)
 */
export const MODIFIER_INFO = Object.freeze([
  Object.freeze({ mask: 0x01, vk: 0xa2, genericVk: 0x11, hid: 0xe0, name: "LCtrl" }),
  Object.freeze({ mask: 0x02, vk: 0xa0, genericVk: 0x10, hid: 0xe1, name: "LShift" }),
  Object.freeze({ mask: 0x04, vk: 0xa4, genericVk: 0x12, hid: 0xe2, name: "LAlt" }),
  Object.freeze({ mask: 0x08, vk: 0x5b, genericVk: 0x5b, hid: 0xe3, name: "LWin" }),
  Object.freeze({ mask: 0x10, vk: 0xa3, genericVk: 0x11, hid: 0xe4, name: "RCtrl" }),
  Object.freeze({ mask: 0x20, vk: 0xa1, genericVk: 0x10, hid: 0xe5, name: "RShift" }),
  Object.freeze({ mask: 0x40, vk: 0xa5, genericVk: 0x12, hid: 0xe6, name: "RAlt" }),
  Object.freeze({ mask: 0x80, vk: 0x5c, genericVk: 0x5c, hid: 0xe7, name: "RWin" }),
]);

export function isWirelessVidPid(vendorId, productId) {
  const vid = Number(vendorId) & 0xffff;
  const pid = Number(productId) & 0xffff;
  return WIRELESS_VID_PIDS.some((entry) => entry.vendorId === vid && entry.productId === pid);
}

export function isBluetoothVidPid(vendorId, productId) {
  const vid = Number(vendorId) & 0xffff;
  const pid = Number(productId) & 0xffff;
  return WIRELESS_VID_PIDS.some(
    (entry) => entry.vendorId === vid && entry.productId === pid && entry.isBluetooth
  );
}

export function formatPsdKey(psdBytes) {
  if (!psdBytes || psdBytes.length < 6) return "";
  return Array.from(psdBytes.slice(0, 6))
    .map((b) => (Number(b) & 0xff).toString(16).padStart(2, "0").toLowerCase())
    .join(":");
}

export function resolvePidFromPsd(psdBytes) {
  const key = formatPsdKey(psdBytes);
  return PSD_HEX_TO_PID[key] || null;
}
