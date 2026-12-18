import {
  KzziHidClient,
  buildLayerMatrixBuffer,
  exportProDct,
  parseProDct,
  parseEffectDse,
  parseCurIdDct,
} from "../protocol/index.js";

export class ProtocolBridge {
  constructor(deviceMeta, layout, onPacket) {
    this.client = new KzziHidClient({ deviceMeta, layout, onPacket });
    this.hidDevice = null;
    this.transportType = "preview";
    this.telemetry = { online: true, battery: null, psd: null };
  }

  get isLiveHid() {
    return this.hidDevice !== null;
  }

  onSyncState(listener) {
    return this.client.onSyncState(listener);
  }

  onNotify(listener) {
    return this.client.onNotify((event) => {
      if (event.online !== undefined) this.telemetry.online = event.online;
      if (event.subEvent === 0x05 && event.arg1 >= 0 && event.arg1 <= 100 && !(event.arg1 === 0 && event.arg2 === 0)) {
        this.telemetry.battery = { level: event.arg1, charging: (event.arg2 & 0xf0) === 0x10 };
      }
      listener(event);
    });
  }

  async tryAutoReconnect(filters) {
    return this._useConnection(await this.client.reconnectAuthorized(filters));
  }

  async connectWebHid(filters) {
    return this._useConnection(await this.client.requestAndConnect(filters));
  }

  _useConnection(result) {
    if (!result || result.hidDevice.isVirtual) return null;
    this.hidDevice = result.hidDevice;
    this.transportType = result.isBluetooth ? "bt" : result.isWireless ? "24g" : "usb";
    this._updateTelemetry(result);
    return result;
  }

  _updateTelemetry(result) {
    this.telemetry.online = result.online;
    this.telemetry.battery = result.battery ?? this.telemetry.battery;
    this.telemetry.psd = result.psd ?? this.telemetry.psd;
  }

  async connectPreview() {
    await this.client.connectVirtual(this.client.deviceMeta);
  }

  setDeviceMeta(deviceMeta, layout) {
    return this.client.setDeviceMeta(deviceMeta, layout);
  }

  async disconnectWebHid() {
    this.hidDevice = null;
    this.transportType = "preview";
    this.telemetry = { online: true, battery: null, psd: null };
    await this.client.disconnect();
  }

  async readFromDevice(options = {}) {
    const device = this.hidDevice;
    if (!device) return null;
    const result = await this.client.readAll(options);
    if (device !== this.hidDevice) return null;
    this._updateTelemetry(result);
    return result;
  }

  async readHardwareProfile(options = {}) {
    const device = this.hidDevice;
    if (!device) return null;
    const result = await this.client.readHardwareProfile(options);
    if (device !== this.hidDevice) return null;
    return result;
  }

  syncCachedLayers(layers, layout) {
    this.client.layout = layout;
    // Seed the in-memory matrix baseline without marking it as written.
    for (let layer = 0; layer < 4; layer++) {
      this.client._cachedLayers[layer] = buildLayerMatrixBuffer({
        layer,
        layerBindings: layers[layer],
        defaultLayerBindings: layers[0],
        layout,
        fwType: this.client.fwType,
        fnNotToSet: true,
      });
    }
  }

  writeSingleKey(layer, keyDef, binding) {
    const matrixIndex = layer === 1 ? keyDef.fn1MatrixIndex : layer === 2 ? keyDef.fn2MatrixIndex : null;
    return this.client.writeKeyBinding({
      layer, slotIndex: keyDef.slotIndex, matrixIndex: matrixIndex ?? keyDef.matrixIndex, binding,
    });
  }

  writeFullLayer(layer, layerMap, layout, defaultLayerMap) {
    return this.client.writeKeymap(layer, layerMap, { defaultLayerMap, layout });
  }

  async writeLayers(layers, layout, indices, { force = false } = {}) {
    // A factory reset outside M HUB can invalidate the last-written matrix.
    if (force) for (const layer of indices) this.client._writtenLayers[layer] = null;
    const results = await Promise.allSettled(indices.map((layer) =>
      this.writeFullLayer(layer, layers[layer], layout, layers[0])));
    const failure = results.find((result) => result.status === "rejected");
    if (failure) throw failure.reason;
  }

  writeLighting(patch, mode) {
    const { modeId, ...params } = patch;
    if (modeId !== undefined) {
      Object.assign(params, { zeroIndex: mode.zeroIndex, hwMode: mode.hwMode, isCustom: mode.isCustom, isOff: mode.isOff });
    }
    if (patch.colorHex) params.colorChanged = true;
    return this.client.writeLighting(params);
  }

  writeCustomRgb(customRgb, device, customGroup) {
    return this.client.writeCustomRgb(customRgb, { rgbOrder: device.lighting?.rgbOrder, deviceMeta: device, customGroup });
  }

  writeMacro(macros) {
    return this.client.writeMacro(macros);
  }

  writeSettings(settings) {
    return this.client.writeSettings(settings);
  }

  readConfig128Raw() {
    return this.isLiveHid ? this.client.readConfig128Raw() : Promise.resolve(null);
  }

  patchConfig128Byte(index, value, label) {
    return this.isLiveHid ? this.client.patchConfig128Byte(index, value, label) : Promise.resolve(false);
  }

  probeExperimentalReadback() {
    return this.isLiveHid ? this.client.probeExperimentalReadback() : Promise.resolve(null);
  }

  applyFullProfile(profile, device, layout, modeDef, macros) {
    const lighting = { ...profile.lighting };
    if (lighting.rainbow || !lighting.colorEdited) delete lighting.colorHex;
    return this.client.applyProfile({ ...profile, lighting, device, layout, modeDef, macros });
  }

  factoryReset() {
    return this.client.factoryReset();
  }

  parseDctBuffer(buffer, layout, options) {
    return parseProDct(new Uint8Array(buffer), layout, options);
  }

  parseEffectDseBuffer(buffer, layout) {
    return parseEffectDse(new Uint8Array(buffer), layout);
  }

  parseCurId(buffer) {
    return parseCurIdDct(new Uint8Array(buffer));
  }

  exportDctBuffer(profiles, layout) {
    return exportProDct(profiles, layout);
  }
}
