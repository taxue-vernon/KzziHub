/**
 * KZZI M HUB Web — Macro Studio (Live Keystroke Recorder & Event Timeline Editor)
 */

import { uiText, escapeHtml } from "./i18nHelper.js";
import { measureMacroBufferUsage } from "../protocol/macro.js";

const MOUSE_BUTTON_OPTIONS = [
  { code: 0x01, labelSc: "鼠标左键", labelEn: "Left Click" },
  { code: 0x02, labelSc: "鼠标右键", labelEn: "Right Click" },
  { code: 0x04, labelSc: "鼠标中键", labelEn: "Middle Click" },
  { code: 0x08, labelSc: "鼠标后退", labelEn: "Mouse Back" },
  { code: 0x10, labelSc: "鼠标前进", labelEn: "Mouse Forward" },
];

export class MacroPanel {
  constructor(panelEl, catalog, callbacks = {}) {
    this.panelEl = panelEl;
    this.catalog = catalog;
    this.callbacks = callbacks;

    this.lang = "sc";
    this.fwType = 1;
    this.macros = [];
    this.activeMacroId = "";
    this.selectedEventIdx = -1;

    // Recorder state
    this.isRecording = false;
    this.delayMode = "default"; // 'auto' | 'default' | 'fixed'
    this.fixedDelayMs = 35;
    this._lastRecordTimestamp = 0;
    this._heldKeys = new Map();

    // Manual insert state
    this.insertVk = 0x41; // 'A'
    this.insertKeyMode = "click"; // 'click' | 'down' | 'up'
    this.insertMouseBtn = 0x01;
    this.insertDelayMs = 50;

    this._onKeyDown = this._handleRecordKeyDown.bind(this);
    this._onKeyUp = this._handleRecordKeyUp.bind(this);
    window.addEventListener("keydown", this._onKeyDown, true);
    window.addEventListener("keyup", this._onKeyUp, true);
  }

  setCatalog(catalog) {
    this.catalog = catalog;
  }

  setState({ lang, macros, fwType }) {
    if (lang) this.lang = lang;
    if (fwType !== undefined) this.fwType = fwType;
    if (Array.isArray(macros)) {
      this.macros = macros;
      if (!this.macros.some((m) => m.id === this.activeMacroId)) {
        this.activeMacroId = this.macros[0]?.id || "";
      }
    }
  }

  getActiveMacro() {
    return this.macros.find((m) => m.id === this.activeMacroId) || null;
  }

  stopRecordingIfActive(commit = true) {
    if (!this.isRecording) return;
    this.isRecording = false;
    const active = this.getActiveMacro();
    if (active && this.recorded) {
      for (const key of this._heldKeys.values()) active.events.push({ kind: "keyup", ...key });
      if (commit) this._emitChange();
    }
    this._heldKeys.clear();
    this.render();
  }

  render() {
    const L = (key) => uiText(this.lang, key);
    const active = this.getActiveMacro();
    const basicKeys = this.catalog.KEY_ACTIONS.filter((action) =>
      (action.kzziTuple?.[0] ?? action.type) === 0x02 && Number(action.hidUsage) > 0);
    const usage = measureMacroBufferUsage(this.macros, this.fwType);
    const usageLevel = usage.overflow ? "danger" : usage.pct >= 80 ? "warn" : "ok";

    this.panelEl.innerHTML = `
      <div class="macro-studio">
        <section class="studio-card">
          <div class="studio-card-header">
            <h2 class="heading-with-icon"><img src="./assets/icons/nav-macro.png" class="card-icon-img" alt="" width="22" height="22"><span>${L("macro_list_title")}</span></h2>
            <button type="button" id="btn-macro-new" class="btn btn-primary btn-xs" ${this.macros.length >= 64 || usage.overflow ? "disabled" : ""}>${L("macro_new")}</button>
          </div>
          <div class="macro-capacity" data-level="${usageLevel}">
            <div class="macro-capacity-head">
              <span>${L("macro_capacity_label")}</span>
              <span class="mono">${usage.totalNeededBytes} / ${usage.maxBytes} B</span>
            </div>
            <div class="macro-capacity-track" role="progressbar" aria-valuemin="0" aria-valuemax="${usage.maxBytes}" aria-valuenow="${Math.min(usage.totalNeededBytes, usage.maxBytes)}" aria-label="${L("macro_capacity_label")}">
              <span class="macro-capacity-fill" style="width:${usage.pct}%"></span>
            </div>
            ${usage.overflow ? `<p class="macro-capacity-alert" role="alert">${L("macro_overflow_alert").replace("{count}", usage.droppedCount)}</p>` : ""}
          </div>
          <div class="studio-card-body macro-items">
            ${this.macros.map((macro) => {
              const info = usage.perMacroBytes[macro.id];
              const over = info && !info.fits;
              return `<button type="button" class="macro-list-item ${macro.id === this.activeMacroId ? "active" : ""} ${over ? "is-overflow" : ""}"
              data-macro-id="${escapeHtml(macro.id)}" aria-pressed="${macro.id === this.activeMacroId}">
              <strong class="mli-name">${escapeHtml(macro.name)}</strong>
              <span class="mli-meta">${macro.events.length} ${L("macro_steps")}${info ? ` · ${info.bytes} B` : ""}${over ? ` · ${L("macro_not_synced")}` : ""}</span>
            </button>`;
            }).join("")}
            ${this.macros.length ? "" : `<p class="empty-state">${L("macro_no_items")}</p>`}
          </div>
          <div class="setting-actions macro-actions">
            <button type="button" id="btn-macro-rename" class="btn btn-ghost btn-xs" ${active ? "" : "disabled"}>${L("macro_rename")}</button>
            <button type="button" id="btn-macro-delete" class="btn btn-danger btn-xs" ${active ? "" : "disabled"}>${L("macro_delete")}</button>
            <button type="button" id="btn-macro-import" class="btn btn-ghost btn-xs">${L("macro_import")}</button>
            <button type="button" id="btn-macro-export" class="btn btn-ghost btn-xs" ${active ? "" : "disabled"}>${L("macro_export")}</button>
            <input type="file" id="macro-file-input" accept=".json" hidden>
          </div>
        </section>
        <section class="studio-card">
          <div class="studio-card-header"><h2 class="heading-with-icon"><img src="./assets/icons/cat-control.png" class="card-icon-img" alt="" width="22" height="22"><span>${L("macro_timeline")}</span></h2><span class="panel-note">${L("macro_autosave")}</span></div>
          <div class="macro-recorder-bar">
            <button type="button" id="btn-macro-record" class="btn btn-record ${this.isRecording ? "recording" : ""}" ${active ? "" : "disabled"}>
              ${L(this.isRecording ? "macro_rec_stop" : "macro_rec_start")}</button>
            <div class="seg-pills">
              ${["auto", "default", "fixed"].map((mode) => `<button type="button" class="seg-pill ${this.delayMode === mode ? "active" : ""}"
                data-dmode="${mode}" aria-pressed="${this.delayMode === mode}">${L(`delay_${mode}`)}</button>`).join("")}
            </div>
            ${this.delayMode === "fixed" ? `<input type="number" id="input-fixed-delay" class="mhub-input number-input" aria-label="${L("delay_fixed")}"
              min="1" max="9999" value="${this.fixedDelayMs}">` : ""}
            <button type="button" id="btn-macro-clear-events" class="btn btn-ghost btn-xs" ${active?.events.length ? "" : "disabled"}>${L("macro_clear_events")}</button>
          </div>
          ${active ? `
            <div class="macro-loop">
              <span>${L("macro_loop_mode")}</span>
              <div class="seg-pills" role="group" aria-label="${L("macro_loop_mode")}">
                ${["loop_count_short", "loop_release_short", "loop_anykey_short"].map((label, index) =>
                  `<button type="button" class="seg-pill ${active.loopMode === index ? "active" : ""}" data-loop="${index}"
                    aria-pressed="${active.loopMode === index}">${L(label)}</button>`).join("")}
              </div>
              ${active.loopMode === 0 ? `<input type="number" id="macro-cycles-input" class="mhub-input number-input"
                min="1" max="255" value="${active.cycles || 1}" aria-label="${L("macro_cycles_label")}">` : ""}
            </div>` : ""}
          <div class="studio-card-body">
            ${
              !active || active.events.length === 0
                ? `<div class="empty-state">${L("macro_empty_hint")}</div>`
                : `<div class="timeline-list">
                     ${active.events
                       .map((ev, idx) => this._renderTimelineRow(ev, idx))
                       .join("")}
                   </div>`
            }
          </div>
          ${active ? `<details id="macro-manual" class="macro-manual" ${this.manualOpen ? "open" : ""}>
            <summary>${L("macro_insert_title")}</summary>
            <div class="macro-inserts">
            <div class="control-row">
              <span style="font-size:11.5px;font-weight:600;color:var(--text-secondary)">${L("macro_insert_key")}</span>
              <div style="display:grid;grid-template-columns:1fr 1.2fr;gap:6px">
                <select id="macro-ins-key-sel" class="mhub-select" style="min-width:0;width:100%">
                  ${basicKeys
                    .map((a) => {
                      const vk = a.vkCode ?? a.kzziTuple?.[1];
                      const lbl = this.lang === "en" ? a.labelEn || a.shortLabel : a.labelSc || a.shortLabel;
                      return `<option value="${vk}" ${vk === this.insertVk ? "selected" : ""}>${lbl}</option>`;
                    })
                    .join("")}
                </select>
                <select id="macro-ins-key-mode" class="mhub-select" style="min-width:0;width:100%">
                  <option value="click" ${this.insertKeyMode === "click" ? "selected" : ""}>${L("insert_press_release")}</option>
                  <option value="down" ${this.insertKeyMode === "down" ? "selected" : ""}>${L("insert_down_only")}</option>
                  <option value="up" ${this.insertKeyMode === "up" ? "selected" : ""}>${L("insert_up_only")}</option>
                </select>
              </div>
              <button type="button" id="btn-ins-key" class="btn btn-ghost btn-sm" ${!active ? "disabled" : ""}>+ ${L("macro_insert_key")}</button>
            </div>

            <div class="control-row">
              <span style="font-size:11.5px;font-weight:600;color:var(--text-secondary)">${L("macro_insert_mouse")}</span>
              <div style="display:flex;gap:6px">
                <select id="macro-ins-mouse-sel" class="mhub-select" style="flex:1">
                  ${MOUSE_BUTTON_OPTIONS.map(
                    (m) =>
                      `<option value="${m.code}" ${m.code === this.insertMouseBtn ? "selected" : ""}>${this.lang === "en" ? m.labelEn : m.labelSc}</option>`
                  ).join("")}
                </select>
                <button type="button" id="btn-ins-mouse" class="btn btn-ghost btn-sm" ${!active ? "disabled" : ""}>+</button>
              </div>
            </div>

            <div class="control-row">
              <span style="font-size:11.5px;font-weight:600;color:var(--text-secondary)">${L("macro_insert_delay")}</span>
              <div style="display:flex;gap:6px">
                <input type="number" id="macro-ins-delay-ms" class="mhub-input" style="flex:1" min="1" max="60000" value="${this.insertDelayMs}" />
                <button type="button" id="btn-ins-delay" class="btn btn-ghost btn-sm" ${!active ? "disabled" : ""}>+ ms</button>
              </div>
            </div>


            </div>
          </details>` : ""}
        </section>
      </div>`;
    this._bindEvents();
  }

  _renderTimelineRow(ev, idx) {
    let badgeClass = "tl-delay";
    let badgeText = "";
    let detailHtml = "";

    if (ev.kind === "keydown" || ev.kind === "keyup") {
      badgeClass = ev.kind === "keydown" ? "tl-down" : "tl-up";
      badgeText = ev.kind === "keydown" ? (this.lang === "en" ? "⬇ KeyDown" : "⬇ 按下") : (this.lang === "en" ? "⬆ KeyUp" : "⬆ 松开");
      detailHtml = `<span style="font-weight:600">${escapeHtml(ev.label || `VK 0x${(Number(ev.vk) || 0).toString(16).toUpperCase()}`)}</span>`;
    } else if (ev.kind === "mousedown" || ev.kind === "mouseup") {
      badgeClass = "tl-mouse";
      badgeText = ev.kind === "mousedown" ? "🖱 Down" : "🖱 Up";
      const mOpt = MOUSE_BUTTON_OPTIONS.find((m) => m.code === ev.button) || MOUSE_BUTTON_OPTIONS[0];
      detailHtml = `<span style="font-weight:600">${this.lang === "en" ? mOpt.labelEn : mOpt.labelSc}</span>`;
    } else {
      badgeClass = "tl-delay";
      badgeText = this.lang === "en" ? "⏱ Delay" : "⏱ 延时";
      detailHtml = `
        <span style="display:inline-flex;align-items:center;gap:4px">
          <input type="number" class="mhub-input" style="width:74px;height:24px;padding:2px 6px" min="1" max="60000" value="${Number(ev.delayMs) || 50}" data-edit-delay="${idx}" />
          <span style="color:var(--text-muted);font-size:11px">ms</span>
        </span>
      `;
    }

    return `
      <div class="timeline-row ${idx === this.selectedEventIdx ? "selected" : ""}" data-tl-idx="${idx}">
        <span class="tl-idx">#${String(idx + 1).padStart(2, "0")}</span>
        <span class="tl-badge ${badgeClass}">${badgeText}</span>
        <div>${detailHtml}</div>
        <div class="tl-actions">
          <button type="button" class="btn btn-ghost btn-xs" data-tl-up="${idx}" aria-label="${uiText(this.lang, "step_up")}" title="${uiText(this.lang, "step_up")}">↑</button>
          <button type="button" class="btn btn-ghost btn-xs" data-tl-down="${idx}" aria-label="${uiText(this.lang, "step_down")}" title="${uiText(this.lang, "step_down")}">↓</button>
          <button type="button" class="btn btn-ghost btn-xs" data-tl-del="${idx}" aria-label="${uiText(this.lang, "macro_delete")}" title="${uiText(this.lang, "macro_delete")}">✕</button>
        </div>
      </div>
    `;
  }

  _bindEvents() {
    const active = this.getActiveMacro();
    const manual = this.panelEl.querySelector("#macro-manual");
    if (manual) manual.ontoggle = () => { this.manualOpen = manual.open; };

    this.panelEl.querySelectorAll("[data-macro-id]").forEach((el) => {
      el.addEventListener("click", () => {
        this.stopRecordingIfActive();
        this.activeMacroId = el.dataset.macroId;
        this.selectedEventIdx = -1;
        this.render();
      });
    });

    this.panelEl.querySelector("#btn-macro-new")?.addEventListener("click", () => {
      this.stopRecordingIfActive();
      const id = `macro_${Date.now()}`;
      const newMacro = {
        id,
        name: `${this.lang === "en" ? "Macro" : "新建宏"} ${this.macros.length + 1}`,
        loopMode: 0,
        cycles: 1,
        events: [],
      };
      if (this._wouldOverflow([...this.macros, newMacro])) return;
      this.macros.push(newMacro);
      this.activeMacroId = id;
      this._emitChange();
      this.render();
    });

    this.panelEl.querySelector("#btn-macro-rename")?.addEventListener("click", () => {
      if (!active || !this.callbacks.onPromptRename) return;
      this.stopRecordingIfActive();
      this.callbacks.onPromptRename(this.getActiveMacro(), (newName) => {
        if (newName && newName.trim()) {
          const cur = this.getActiveMacro();
          const prevName = cur.name;
          cur.name = newName.trim();
          if (this._wouldOverflow(this.macros)) {
            cur.name = prevName;
            return;
          }
          this._emitChange();
          this.render();
        }
      });
    });

    this.panelEl.querySelector("#btn-macro-delete")?.addEventListener("click", () => {
      if (!active) return;
      this.stopRecordingIfActive();
      this.macros = this.macros.filter((m) => m.id !== active.id);
      this.activeMacroId = this.macros[0]?.id || "";
      this._emitChange();
      this.render();
    });

    const fileInput = this.panelEl.querySelector("#macro-file-input");
    this.panelEl.querySelector("#btn-macro-import")?.addEventListener("click", () => fileInput?.click());
    fileInput?.addEventListener("change", async () => {
      try {
        const f = fileInput.files?.[0];
        if (!f) return;
        this.stopRecordingIfActive();
        const parsed = JSON.parse(await f.text());
        const list = (Array.isArray(parsed) ? parsed : [parsed]).filter((item) => Array.isArray(item?.events));
        if (!list.length) throw new Error("Invalid macro data");
        const candidates = [];
        for (const item of list) {
          if (this.macros.length + candidates.length >= 64) break;
          const id = `macro_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
          candidates.push({
            id,
            name: item.name || "Imported Macro",
            loopMode: item.loopMode ?? 0,
            cycles: item.cycles ?? 1,
            events: item.events,
          });
        }
        if (this._wouldOverflow([...this.macros, ...candidates])) return;
        this.macros.push(...candidates);
        this.activeMacroId = candidates.at(-1)?.id || this.activeMacroId;
        this._emitChange();
        this.render();
      } catch {
        this.callbacks.onToast?.(uiText(this.lang, "macro_import_invalid"), "warn");
      } finally {
        fileInput.value = "";
      }
    });

    this.panelEl.querySelector("#btn-macro-export")?.addEventListener("click", () => {
      if (!active) return;
      const blob = new Blob([JSON.stringify(active, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${active.name.replace(/\s+/g, "_")}.macro.json`;
      a.click();
      URL.revokeObjectURL(url);
    });

    // Recorder controls
    this.panelEl.querySelector("#btn-macro-record")?.addEventListener("click", () => {
      if (!active) return;
      if (this.isRecording) {
        this.stopRecordingIfActive();
        this.panelEl.querySelector("#btn-macro-record")?.focus();
        return;
      }
      this.isRecording = true;
      this.recorded = false;
      this._lastRecordTimestamp = 0;
      this._heldKeys.clear();
      this.render();
    });

    this.panelEl.querySelectorAll("[data-dmode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.delayMode = btn.dataset.dmode;
        this.render();
      });
    });

    const fixedInput = this.panelEl.querySelector("#input-fixed-delay");
    fixedInput?.addEventListener("change", () => {
      this.fixedDelayMs = Math.max(1, Math.min(9999, Number(fixedInput.value) || 35));
    });

    this.panelEl.querySelector("#btn-macro-clear-events")?.addEventListener("click", () => {
      if (!active) return;
      active.events = [];
      this.selectedEventIdx = -1;
      this._emitChange();
      this.render();
    });

    // Timeline row interactions
    this.panelEl.querySelectorAll("[data-tl-idx]").forEach((row) => {
      row.addEventListener("click", (e) => {
        if (e.target.closest("button") || e.target.closest("input")) return;
        this.selectedEventIdx = Number(row.dataset.tlIdx);
        this.render();
      });
    });

    this.panelEl.querySelectorAll("[data-edit-delay]").forEach((inp) => {
      inp.addEventListener("change", () => {
        if (!active) return;
        const idx = Number(inp.dataset.editDelay);
        if (active.events[idx]) {
          active.events[idx].delayMs = Math.max(1, Math.min(60000, Number(inp.value) || 50));
          this._emitChange();
        }
      });
    });

    this.panelEl.querySelectorAll("[data-tl-up]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!active) return;
        const idx = Number(btn.dataset.tlUp);
        if (idx > 0) {
          [active.events[idx - 1], active.events[idx]] = [active.events[idx], active.events[idx - 1]];
          this.selectedEventIdx = idx - 1;
          this._emitChange();
          this.render();
        }
      });
    });

    this.panelEl.querySelectorAll("[data-tl-down]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!active) return;
        const idx = Number(btn.dataset.tlDown);
        if (idx < active.events.length - 1) {
          [active.events[idx + 1], active.events[idx]] = [active.events[idx], active.events[idx + 1]];
          this.selectedEventIdx = idx + 1;
          this._emitChange();
          this.render();
        }
      });
    });

    this.panelEl.querySelectorAll("[data-tl-del]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!active) return;
        const idx = Number(btn.dataset.tlDel);
        active.events.splice(idx, 1);
        this._emitChange();
        this.render();
      });
    });

    // Manual Insertion
    const keySel = this.panelEl.querySelector("#macro-ins-key-sel");
    keySel?.addEventListener("change", () => { this.insertVk = Number(keySel.value); });
    const keyMode = this.panelEl.querySelector("#macro-ins-key-mode");
    keyMode?.addEventListener("change", () => { this.insertKeyMode = keyMode.value; });

    this.panelEl.querySelector("#btn-ins-key")?.addEventListener("click", () => {
      if (!active) return;
      const act = this.catalog?.getActionByVk ? this.catalog.getActionByVk(this.insertVk) : null;
      const label = act ? (act.shortLabel || act.labelEn) : `VK 0x${this.insertVk.toString(16).toUpperCase()}`;
      const hid = act?.hidUsage ?? this.catalog?.VK_TO_HID_MAP?.[this.insertVk] ?? 0x04;
      const toInsert = [];
      if (this.insertKeyMode === "click") {
        toInsert.push({ kind: "keydown", vk: this.insertVk, hid, label });
        toInsert.push({ kind: "delay", delayMs: 35 });
        toInsert.push({ kind: "keyup", vk: this.insertVk, hid, label });
      } else if (this.insertKeyMode === "down") {
        toInsert.push({ kind: "keydown", vk: this.insertVk, hid, label });
      } else {
        toInsert.push({ kind: "keyup", vk: this.insertVk, hid, label });
      }
      this._spliceEvents(active, toInsert);
    });

    const mouseSel = this.panelEl.querySelector("#macro-ins-mouse-sel");
    mouseSel?.addEventListener("change", () => { this.insertMouseBtn = Number(mouseSel.value); });

    this.panelEl.querySelector("#btn-ins-mouse")?.addEventListener("click", () => {
      if (!active) return;
      this._spliceEvents(active, [
        { kind: "mousedown", button: this.insertMouseBtn },
        { kind: "delay", delayMs: 35 },
        { kind: "mouseup", button: this.insertMouseBtn },
      ]);
    });

    const delayInp = this.panelEl.querySelector("#macro-ins-delay-ms");
    delayInp?.addEventListener("change", () => {
      this.insertDelayMs = Math.max(1, Math.min(60000, Number(delayInp.value) || 50));
    });

    this.panelEl.querySelector("#btn-ins-delay")?.addEventListener("click", () => {
      if (!active) return;
      this._spliceEvents(active, [{ kind: "delay", delayMs: this.insertDelayMs }]);
    });

    this.panelEl.querySelectorAll("[data-loop]").forEach((button) => {
      button.onclick = () => {
        if (!active) return;
        active.loopMode = Number(button.dataset.loop);
        this._emitChange({ loopId: active.id });
        this.render();
      };
    });
    const cycles = this.panelEl.querySelector("#macro-cycles-input");
    if (cycles) cycles.onchange = () => {
      active.cycles = Math.max(1, Math.min(255, Number(cycles.value) || 1));
      cycles.value = active.cycles;
      this._emitChange({ loopId: active.id });
    };
  }

  _wouldOverflow(candidateMacros) {
    const usage = measureMacroBufferUsage(candidateMacros, this.fwType);
    if (!usage.overflow) return false;
    this.callbacks.onToast?.(
      uiText(this.lang, "macro_overflow_toast")
        .replace("{used}", usage.totalNeededBytes)
        .replace("{max}", usage.maxBytes),
      "error"
    );
    return true;
  }

  _spliceEvents(active, items) {
    const pos = this.selectedEventIdx >= 0 ? this.selectedEventIdx + 1 : active.events.length;
    active.events.splice(pos, 0, ...items);
    if (this._wouldOverflow(this.macros)) {
      active.events.splice(pos, items.length);
      return;
    }
    this.selectedEventIdx = pos + items.length - 1;
    this._emitChange();
    this.render();
  }

  _computeRecordedDelay(now) {
    if (this._lastRecordTimestamp === 0) {
      this._lastRecordTimestamp = now;
      return 0;
    }
    const elapsed = Math.max(1, Math.round(now - this._lastRecordTimestamp));
    this._lastRecordTimestamp = now;
    if (this.delayMode === "auto") return Math.min(10000, elapsed);
    if (this.delayMode === "fixed") return this.fixedDelayMs;
    return 50;
  }

  _resolveRecordedKey(ev) {
    let act = this.catalog?.getActionByDomCode ? this.catalog.getActionByDomCode(ev.code) : null;
    if (!act && this.catalog?.getActionByVk && ev.keyCode) {
      act = this.catalog.getActionByVk(ev.keyCode);
    }
    const vk = act?.vkCode ?? act?.kzziTuple?.[1] ?? ev.keyCode ?? 0x41;
    const hid = act?.hidUsage ?? this.catalog?.VK_TO_HID_MAP?.[vk] ?? 0x04;
    const label = act?.shortLabel || act?.labelEn || ev.key || ev.code;
    return { vk, hid, label };
  }

  _handleRecordKeyDown(ev) {
    if (!this.isRecording) return;
    const active = this.getActiveMacro();
    if (!active) return;
    ev.preventDefault();
    ev.stopPropagation();

    if (this._heldKeys.has(ev.code)) return; // ignore OS key-repeat
    const key = this._resolveRecordedKey(ev);
    this._heldKeys.set(ev.code, key);

    const delay = this._computeRecordedDelay(performance.now());
    const added = [];
    if (delay > 0) added.push({ kind: "delay", delayMs: delay });
    added.push({ kind: "keydown", ...key });
    active.events.push(...added);
    // Reserve 4 bytes for the matching keyup event so recording stops cleanly without overflow.
    const usage = measureMacroBufferUsage(this.macros, this.fwType);
    if (usage.overflow || usage.totalNeededBytes + 4 > usage.maxBytes) {
      active.events.splice(active.events.length - added.length, added.length);
      this._heldKeys.delete(ev.code);
      this.callbacks.onToast?.(
        uiText(this.lang, "macro_overflow_toast")
          .replace("{used}", usage.totalNeededBytes)
          .replace("{max}", usage.maxBytes),
        "error"
      );
      this.stopRecordingIfActive(true);
      return;
    }
    this.recorded = true;
    this.render();
  }

  _handleRecordKeyUp(ev) {
    if (!this.isRecording) return;
    const active = this.getActiveMacro();
    if (!active) return;
    ev.preventDefault();
    ev.stopPropagation();

    const key = this._heldKeys.get(ev.code);
    if (!key) return;
    this._heldKeys.delete(ev.code);
    const delay = this._computeRecordedDelay(performance.now());
    if (delay > 0) {
      active.events.push({ kind: "delay", delayMs: delay });
    }
    active.events.push({ kind: "keyup", ...key });
    this.render();
  }

  _emitChange(change) {
    this.stopRecordingIfActive(false);
    this.callbacks.onMacrosChange(this.macros, change);
  }
}
