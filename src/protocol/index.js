/**
 * KZZI RGB Keyboard (M HUB Web) — Public WebHID Protocol & `.dct`/`.dse` Codec Entry Point
 *
 * Pure, dependency-free browser ES Module surface consumed by `src/ui/protocolBridge.js`
 * and `src/app.js`.
 */

export * from "./constants.js";
export * from "./actions.js";
export { stripLegacyFnCtrlToggle } from "./actions.js";
export * from "./macro.js";
export * from "./lighting.js";
export * from "./dct.js";
export * from "./transport.js";
export { VirtualKzziDevice, VirtualKzziDevice as KzziVirtualDevice } from "./virtualDevice.js";
export { KzziHidClient, KzziHidClient as KzziClient, KzziHidClient as default } from "./client.js";
