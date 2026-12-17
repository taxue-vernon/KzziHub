import { uiText, escapeHtml } from "./i18nHelper.js";

const SLEEP_MINUTES = [0, 5, 10, 20];

function clampTapDelay(value) {
  const delay = Number(value ?? 20);
  return Number.isNaN(delay) ? 20 : Math.max(10, Math.min(127, Math.round(delay)));
}

export class SettingsPanel {
  constructor(panelEl, callbacks) {
    this.panelEl = panelEl;
    this.callbacks = callbacks;
    this.lang = "sc";
  }

  setState(state) {
    Object.assign(this, state);
  }

  render() {
    const L = (key) => uiText(this.lang, key);
    const s = this.settings;
    const device = this.device;
    const option = (name, value, current, label) =>
      `<button type="button" class="seg-pill ${value === current ? "active" : ""}" data-setting="${name}"
        data-value="${value}" aria-pressed="${value === current}">${label}</button>`;
    const toggle = (name, text) => `<label class="switch-inline setting-switch">
      <span class="switch-text">${text}</span>
      <input type="checkbox" role="switch" data-flag="${name}" ${s[name] ? "checked" : ""}>
      <span class="switch-track" aria-hidden="true"></span></label>`;
    const hex = (n) => n.toString(16).padStart(4, "0").toUpperCase();
    const psd = this.telemetry.psd?.map((byte) => byte.toString(16).padStart(2, "0").toUpperCase()).join(" ");
    const vid = this.hidDevice?.vendorId ?? device.vid;
    const pid = this.hidDevice?.productId ?? device.pid;
    const hardwareMode = Boolean(device?.features?.debounceHW?.length);

    const head = (icon, key) =>
      `<h2 class="heading-with-icon"><img src="./assets/icons/${icon}" class="card-icon-img" alt="" width="24" height="24"><span>${L(key)}</span></h2>`;

    this.panelEl.innerHTML = `
      <div class="settings-grid">
        <section class="setting-card">
          ${head("set-sleep.png", "set_sleep")}
          <p>${L("sleep_description")}</p>
          <div class="seg-pills">
            ${SLEEP_MINUTES.map((minutes) => option("sleepMinutes", minutes, s.sleepMinutes,
              minutes ? `${minutes} ${L("sleep_min")}` : L("sleep_never"))).join("")}
          </div>
        </section>
        ${hardwareMode ? `<section class="setting-card">
          ${head("cat-control.png", "set_work_mode")}
          <p>${L("set_work_mode_desc")}</p>
          <div class="seg-pills">
            ${option("gameMode", false, s.gameMode, L("mode_office"))}
            ${option("gameMode", true, s.gameMode, L("mode_gaming"))}
          </div>
        </section>` : ""}
        <section class="setting-card">
          ${head("set-tap.png", "tap_settings")}
          ${toggle("tapEnabled", L("tap_enable_label"))}
          <label class="setting-field">
            <span>${L("tap_delay")}</span>
            <input class="mhub-input" id="tap-delay" type="number" min="10" max="127" value="${clampTapDelay(s.tapDelay)}"
              ${s.tapEnabled ? "" : "disabled"}>
            <span class="unit">ms</span>
          </label>
        </section>
        <section class="setting-card">
          ${head("set-os.png", "os_layout")}
          <div class="seg-pills">
            ${option("osMode", "win", s.osMode, "Windows")}
            ${option("osMode", "mac", s.osMode, "macOS")}
          </div>
          <p>${L("os_layout_tip")}</p>
          ${s.osMode === "mac" ? `<div class="mac-fw-callout">
            <p>${L("mac_fw_warn")}</p>
            <button type="button" class="btn btn-outline-accent btn-xs" data-action="check-mac-fw">${L("mac_fw_check_btn")}</button>
          </div>` : ""}
        </section>
        ${device.isPrimaryUserDevice ? `<section class="setting-card">
          ${head("nav-keymap.png", "fnctrl_title")}
          <label class="switch-inline setting-switch">
            <span class="switch-text">${L("fnctrl_switch_label")}</span>
            <input type="checkbox" role="switch" id="chk-fnctrl-toggle" ${this.fnCtrlToggleEnabled ? "checked" : ""}>
            <span class="switch-track" aria-hidden="true"></span>
          </label>
          <p>${L("fnctrl_description")}</p>
          ${!this.fnCtrlToggleEnabled && this.isLiveHid ? `<div class="setting-actions">
            <button type="button" class="btn btn-outline-accent btn-sm" data-action="recover-frow">${L("fnctrl_recover_btn")}</button>
          </div>` : ""}
        </section>` : ""}
        <section class="setting-card">
          ${head("set-backup.png", "backup_title")}
          <p>${L("backup_description")}</p>
          <div class="setting-actions">
            <button type="button" class="btn btn-outline-accent" data-action="import">${L("backup_import")}</button>
            <button type="button" class="btn btn-ghost" data-action="json">${L("backup_json")}</button>
            <button type="button" class="btn btn-ghost" data-action="dct">${L("backup_dct")}</button>
            <button type="button" class="btn btn-ghost" data-action="local" ${this.localAvailable ? "" : "disabled"}
              title="${this.localAvailable ? "pro.dct" : L("local_missing")}">${L("backup_local")}</button>
          </div>
          <div class="snapshot-section">
            <div class="snapshot-section-head">
              <strong>${L("snapshot_title")}</strong>
              <span>${L("snapshot_desc")}</span>
            </div>
            ${Array.isArray(this.snapshots) && this.snapshots.length ? `<ul class="snapshot-list">
              ${this.snapshots.slice(0, 6).map((snap) => {
                const timeStr = new Date(snap.createdAt).toLocaleString(this.lang === "en" ? "en-US" : "zh-CN", {
                  month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
                });
                const reasonLabel = L(`snapshot_reason_${snap.reason}`, snap.reason);
                return `<li class="snapshot-row">
                  <span class="snapshot-meta"><strong class="mono">${escapeHtml(timeStr)}</strong> · ${escapeHtml(reasonLabel)}${snap.summary ? ` (${escapeHtml(snap.summary)})` : ""}</span>
                  <button type="button" class="btn btn-ghost btn-xs" data-restore-snapshot="${snap.id}">${L("snapshot_restore")}</button>
                </li>`;
              }).join("")}
            </ul>` : `<p class="snapshot-empty">${L("snapshot_empty")}</p>`}
          </div>
        </section>
        <section class="setting-card">
          ${head("nav-settings.png", "hardware_title")}
          <dl class="hardware-details">
            <div><dt>${L("device_connection")}</dt><dd>${L(`transport_${this.transport}`)}</dd></div>
            <div><dt>VID:PID</dt><dd class="mono">${hex(vid)}:${hex(pid)}</dd></div>
            <div><dt>${L("firmware_profile")}</dt><dd class="mono">FW ${device.fwType} · ${escapeHtml(psd || "—")}</dd></div>
          </dl>
          <div class="setting-actions">
            <button type="button" class="btn btn-danger" data-action="reset">${L("factory_reset_btn")}</button>
          </div>
        </section>
      </div>`;

    this.panelEl.querySelectorAll("[data-setting]").forEach((button) => {
      button.onclick = () => {
        const { setting, value } = button.dataset;
        const next = setting === "gameMode" ? value === "true" : setting === "sleepMinutes" ? Number(value) : value;
        this._patch({ [setting]: next });
        this.panelEl.querySelector(`[data-setting="${setting}"][data-value="${value}"]`)?.focus();
      };
    });
    this.panelEl.querySelectorAll("[data-flag]").forEach((input) => {
      input.onchange = () => {
        this._patch({ [input.dataset.flag]: input.checked });
        this.panelEl.querySelector(`[data-flag="${input.dataset.flag}"]`)?.focus();
      };
    });
    this.panelEl.querySelector("#tap-delay").onchange = (event) => {
      const tapDelay = clampTapDelay(event.target.valueAsNumber);
      event.target.value = String(tapDelay);
      this.callbacks.onSettingsChange({ tapDelay });
    };
    const fnCtrlToggle = this.panelEl.querySelector("#chk-fnctrl-toggle");
    if (fnCtrlToggle) {
      fnCtrlToggle.onchange = () => {
        this.callbacks.onToggleFnCtrl?.(fnCtrlToggle.checked);
        this.panelEl.querySelector("#chk-fnctrl-toggle")?.focus();
      };
    }
    const actions = {
      import: this.callbacks.onImport, json: () => this.callbacks.onExport("json"),
      dct: () => this.callbacks.onExport("dct"), local: this.callbacks.onLocalImport, reset: this.callbacks.onRequestFactoryReset,
      "recover-frow": this.callbacks.onRecoverFRow,
      "check-mac-fw": this.callbacks.onCheckMacFw,
    };
    this.panelEl.querySelectorAll("[data-action]").forEach((button) => {
      button.onclick = actions[button.dataset.action];
    });
    this.panelEl.querySelectorAll("[data-restore-snapshot]").forEach((button) => {
      button.onclick = () => this.callbacks.onRestoreSnapshot?.(Number(button.dataset.restoreSnapshot));
    });
  }

  _patch(delta) {
    this.callbacks.onSettingsChange(delta);
    this.render();
  }
}
