import { uiText, escapeHtml } from "./i18nHelper.js";

function hex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0").toUpperCase()).join(" ");
}

function dump(bytes) {
  const rows = [];
  for (let offset = 0; offset < bytes.length; offset += 16) {
    const row = bytes.subarray(offset, offset + 16);
    const ascii = Array.from(row, (byte) => byte >= 32 && byte <= 126 ? String.fromCharCode(byte) : ".").join("");
    rows.push(`${offset.toString(16).padStart(4, "0")}  ${hex(row).padEnd(47)}  ${ascii}`);
  }
  return rows.join("\n");
}

export class ProtocolInspector {
  constructor(drawer, callbacks) {
    this.drawer = drawer;
    this.callbacks = callbacks;
    this.lang = "sc";
    this.packets = [];
    this.filter = "all";
    this.nextId = 1;
    this.selectedId = null;
    this.probeResult = null;
    this.probeBusy = false;
  }

  setProbeState({ busy = false, result = undefined } = {}) {
    this.probeBusy = busy;
    if (result !== undefined) this.probeResult = result;
    if (this.open) this.render();
  }

  setLang(lang) {
    this.lang = lang;
    if (this.open) this.render();
  }

  setOpen(open) {
    this.open = open;
    this.drawer.classList.toggle("open", open);
    this.drawer.setAttribute("aria-hidden", String(!open));
    this.drawer.inert = !open;
    if (open) this.render();
  }

  addPacket(packet) {
    this.packets.unshift({
      ...packet,
      id: this.nextId++,
      time: new Date().toLocaleTimeString("en-GB", { hour12: false }),
      bytes: new Uint8Array(packet.bytes),
    });
    if (this.packets.length > 300) this.packets.length = 300;
    if (!this.open || this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = null;
      if (this.open) this.render();
    });
  }

  render() {
    const L = (key) => uiText(this.lang, key);
    const list = this.packets.filter((packet) => this.filter === "all" || packet.dir.toLowerCase() === this.filter);
    const selected = list.find((packet) => packet.id === this.selectedId) ?? list[0];
    const tableScroll = this.drawer.querySelector(".packet-table-wrap")?.scrollTop ?? 0;
    const detailScroll = this.drawer.querySelector(".packet-detail-pane")?.scrollTop ?? 0;
    const focused = this.drawer.contains(document.activeElement) ? document.activeElement.dataset : null;
    this.drawer.innerHTML = `
      <div class="inspector-wrap">
        <div class="inspector-toolbar">
          <h2>${L("insp_title")}</h2>
          <div class="seg-pills">
            ${["all", "tx", "rx"].map((filter) => `<button type="button" class="seg-pill ${filter === this.filter ? "active" : ""}"
              data-filter="${filter}" aria-pressed="${filter === this.filter}">${L(`insp_filter_${filter}`)}</button>`).join("")}
          </div>
          <div class="inspector-actions">
            <button type="button" class="btn btn-outline-accent btn-xs" data-inspect="probe" ${this.probeBusy ? "disabled" : ""}>${L("insp_probe_readback")}</button>
            <button type="button" class="btn btn-ghost btn-xs" data-inspect="copy" ${selected ? "" : "disabled"}>${L("insp_copy_hex")}</button>
            <button type="button" class="btn btn-ghost btn-xs" data-inspect="export" ${this.packets.length ? "" : "disabled"}>${L("insp_export_log")}</button>
            <button type="button" class="btn btn-ghost btn-xs" data-inspect="clear" ${this.packets.length ? "" : "disabled"}>${L("insp_clear")}</button>
            <button type="button" class="btn btn-ghost btn-xs" data-inspect="close" aria-label="${L("insp_close")}">×</button>
          </div>
        </div>
        ${this.probeResult ? `<div class="inspector-probe-banner">
          <pre class="probe-report-pre mono">${escapeHtml(this.probeResult)}</pre>
          ${this.probeBusy ? "" : `<button type="button" class="btn btn-outline-accent btn-xs" data-inspect="copy-probe">${L("insp_probe_copy")}</button>`}
        </div>` : ""}
        <div class="inspector-split">
          <div class="packet-table-wrap">
            ${list.length ? `<table class="packet-table">
              <thead><tr>
                ${["time", "dir", "cmd", "len", "sum"].map((key) => `<th scope="col">${L(`insp_col_${key}`)}</th>`).join("")}
              </tr></thead>
              <tbody>${list.map((packet) => `
                <tr class="${packet.id === selected?.id ? "selected" : ""}" data-packet-row="${packet.id}">
                  <td class="mono">${packet.time}</td>
                  <td><span class="dir-pill" data-dir="${packet.dir}">${escapeHtml(packet.dir)}${packet.simulated ? " · SIM" : ""}</span></td>
                  <td><button type="button" class="packet-command" data-packet="${packet.id}">${escapeHtml(packet.commandName)}</button></td>
                  <td class="mono">${packet.bytes.length}</td>
                  <td class="mono">${escapeHtml(packet.checksum ?? "—")}</td>
                </tr>`).join("")}</tbody>
            </table>` : `<p class="empty-state">${L("insp_empty")}</p>`}
          </div>
          <div class="packet-detail-pane">
            ${selected ? `<strong>${escapeHtml(selected.commandName)}</strong>
              <p class="panel-note mono">${escapeHtml(selected.reportType)} · ID 0x${selected.reportId.toString(16).toUpperCase()} · ${selected.bytes.length} B</p>
              ${selected.meta ? `<p class="panel-note mono">${escapeHtml(JSON.stringify(selected.meta))}</p>` : ""}
              <pre class="hex-dump-pre">${escapeHtml(dump(selected.bytes))}</pre>` :
              `<p class="empty-state">${L("insp_select")}</p>`}
          </div>
        </div>
      </div>`;
    this.drawer.querySelector(".packet-table-wrap").scrollTop = tableScroll;
    this.drawer.querySelector(".packet-detail-pane").scrollTop = detailScroll;
    if (focused) {
      const selector = focused.packet ? `[data-packet="${focused.packet}"]` :
        focused.filter ? `[data-filter="${focused.filter}"]` : `[data-inspect="${focused.inspect}"]`;
      this.drawer.querySelector(selector)?.focus({ preventScroll: true });
    }
    this.drawer.onclick = async (event) => {
      const button = event.target.closest("button");
      const row = event.target.closest("[data-packet-row]");
      if (row) {
        this.selectedId = Number(row.dataset.packetRow);
        this.render();
      } else if (button?.dataset.filter) {
        this.filter = button.dataset.filter;
        this.render();
      } else if (button?.dataset.inspect === "close") {
        this.callbacks.onCloseDrawer();
      } else if (button?.dataset.inspect === "probe") {
        this.callbacks.onProbeReadback?.();
      } else if (button?.dataset.inspect === "copy-probe" && this.probeResult) {
        try {
          await navigator.clipboard.writeText(this.probeResult);
          this.callbacks.onToast(L("insp_probe_copied"));
        } catch {
          this.callbacks.onToast(L("insp_copy_error"));
        }
      } else if (button?.dataset.inspect === "clear") {
        this.packets = [];
        this.selectedId = null;
        this.render();
      } else if (button?.dataset.inspect === "copy" && selected) {
        try {
          await navigator.clipboard.writeText(hex(selected.bytes));
          this.callbacks.onToast(L("insp_copied"));
        } catch {
          this.callbacks.onToast(L("insp_copy_error"));
        }
      } else if (button?.dataset.inspect === "export") {
        const data = this.packets.map(({ bytes, ...packet }) => ({ ...packet, hex: hex(bytes) }));
        const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
        const link = document.createElement("a");
        link.href = url;
        link.download = "kzzi-hid-packets.json";
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    };
  }
}
