// KZZI M HUB Web - Unified Device Catalog, Keyboard Layouts, Localization & Key Actions Entrypoint
// Browser-native ES Module (zero external dependencies).

export {
  VENDOR_ID,
  PRIMARY_DEVICE_PID,
  PRESET_PALETTE_COLORS,
  WIRELESS_VID_PIDS,
  WEBHID_FILTERS,
  DEVICES,
  DEVICES_BY_PID,
  DEVICES_BY_WIRELESS_PID,
  DEVICES_BY_PSD,
  normalizePid,
  getDeviceByPid,
  getDeviceByPsd,
} from './devices.js';

export {
  LAYOUTS,
  getLayoutByPid,
} from './layouts.js';

export {
  RAW_TEXT_XML,
  RAW_LED_XML,
  LED_MODE_NAMES,
  UI_STRINGS,
  I18N,
  t,
} from './i18n.js';

export {
  KEY_ACTION_CATEGORIES,
  MODIFIER_BITS,
  VK_TO_HID_MAP,
  HID_TO_VK_MAP,
  KEY_ACTIONS,
  KEY_ACTIONS_BY_ID,
  KEY_ACTIONS_BY_VK,
  DOM_CODE_TO_ACTION,
  getActionById,
  getActionByVk,
  getActionByDomCode,
  getActionByHidUsage,
  getActionByTuple,
  formatActionLabel,
} from './keyActionsCatalog.js';
