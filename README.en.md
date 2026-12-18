<div align="center">

<img src="./assets/icons/icon-192.png" width="108" height="108" alt="KzziHub Logo" />

# KzziHub

---

**Ditch the bloated desktop driver. Configure your KZZI keyboard straight from the browser.**

**Native WebHID over 2.4G / USB / Bluetooth with auto-sync keymaps, RGB lighting, hardware macros, and offline Desktop PWA support.**

<p>
  <a href="./README.md">简体中文</a> |
  <a href="./README.en.md">English</a> |
  <a href="https://taxue-vernon.github.io/KzziHub/">Launch Web App</a> |
  <a href="./docs/PROTOCOL.md">Protocol Docs</a> |
  <a href="./docs/ADDING_NEW_KEYBOARD.md">Add Keyboard Guide</a>
</p>

<p>
  <a href="https://taxue-vernon.github.io/KzziHub/"><img src="https://img.shields.io/badge/Web%20App-KzziHub%20Live-2563eb?style=flat&logo=googlechrome&logoColor=white" alt="Web App" /></a>
  <a href="https://github.com/taxue-vernon/KzziHub/actions/workflows/pages.yml"><img src="https://img.shields.io/github/actions/workflow/status/taxue-vernon/KzziHub/pages.yml?branch=main&label=deploy&style=flat" alt="Deploy Status" /></a>
  <a href="https://github.com/taxue-vernon/KzziHub/stargazers"><img src="https://img.shields.io/github/stars/taxue-vernon/KzziHub?style=flat&color=eab308" alt="GitHub Stars" /></a>
  <a href="https://github.com/taxue-vernon/KzziHub/network/members"><img src="https://img.shields.io/github/forks/taxue-vernon/KzziHub?style=flat&color=3b82f6" alt="GitHub Forks" /></a>
  <a href="https://github.com/taxue-vernon/KzziHub/issues"><img src="https://img.shields.io/github/issues/taxue-vernon/KzziHub?style=flat&color=f59e0b" alt="GitHub Issues" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/github/license/taxue-vernon/KzziHub?style=flat&color=22c55e" alt="MIT License" /></a>
</p>

<p>
  <img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-111827?style=flat" alt="Platform" />
  <img src="https://img.shields.io/badge/WebHID-Native%20ES%20Modules-0ea5e9?style=flat&logo=javascript&logoColor=white" alt="WebHID" />
  <img src="https://img.shields.io/badge/PWA-Offline%20Ready-6366f1?style=flat" alt="PWA Offline Ready" />
  <img src="https://img.shields.io/badge/Keyboard-KZZI%20K68%20(0108)-7c3aed?style=flat" alt="KZZI K68" />
  <img src="https://img.shields.io/badge/Dependencies-Zero-10b981?style=flat" alt="Zero Dependencies" />
</p>

<br />

<a href="https://taxue-vernon.github.io/KzziHub/">
  <img src="./docs/screenshots/kzzihub-preview.png" alt="KzziHub Workbench Preview" width="92%" />
</a>

</div>

<br />

> [!TIP]
> **No Installer & Offline Ready**: Open [KzziHub](https://taxue-vernon.github.io/KzziHub/) in desktop Chrome or Edge and click the **Install** icon in the address bar to install it as a standalone Desktop PWA on Windows, macOS, or Linux. All assets are precached by `sw.js` so it opens offline anytime.

> [!NOTE]
> The web configurator currently targets **KZZI K68 (`PID 0x0108`, 67 keys, `Fw=1`)**. Complete protocol specifications and hardware tables for all 55 KZZI models are documented in [`docs/PROTOCOL.md`](./docs/PROTOCOL.md) and [`docs/ADDING_NEW_KEYBOARD.md`](./docs/ADDING_NEW_KEYBOARD.md).

---

## Highlights

- **Multi-OS & Multi-Layer Keymaps**: Dedicated **Win / Mac** layouts with **Base, FN1, FN2, and Tap** layers, 104-key visual picker, live key capture, combo builder, and strict Win/Mac shortcut separation.
- **Accidental `Fn+Ctrl` F-Row Lock Guard**: Off by default to prevent `Ctrl+Fn+Esc` mis-triggers, with a safe two-way toggle that checks F-row lock state before disabling plus one-click number-row recovery.
- **Full RGB Lighting & Live Keypress Sync**: All 19 K68 lighting effects with 60 fps canvas preview, 7-color palette sync, per-key RGB painter, and real-time physical keydown/keyup tracking on both Keymap and Lighting tabs—animating keycap depression and reactive RGB effects (Flash Away, Ripple, Row Reaction, Shadow Disappear) in sync with your physical keyboard.
- **Hardware Macro Studio (4096 B Capacity Guard)**: Keystroke recorder, timeline editor, 700 ms write debouncing, and real-time 4096-byte onboard memory meter preventing silent macro truncation.
- **True Full Onboard Read-Back & Safety Net**: Goes beyond the official Windows driver using silicon-verified firmware read-back opcodes (`0x41 / 0x42 / 0x43 / 0x49`) with 2.4G cross-attempt burst packet healing—automatically reading all **4 real keymap layers, onboard hardware macros, per-key custom RGB, 7-color palettes, and global settings** on connect; backed by a 30-step `Ctrl+Z` / `Cmd+Z` undo stack, 12 rolling IndexedDB auto-snapshots, automatic write retry with backoff, `beforeunload` protection, multi-tab singleton lock, and auto-reconnect on USB/dongle replug.
- **Backup & Protocol Inspector**: Import/export full JSON backups as well as native `pro.dct` / `effect.dse` files, plus a live HID packet inspector with safe read-only probe (`0x83 / 0x41`).

## Quick Start & Tests

Open [https://taxue-vernon.github.io/KzziHub/](https://taxue-vernon.github.io/KzziHub/) directly in Chrome or Edge—no local server required.

For optional local hosting (needed only for one-click auto-import of Windows `pro.dct`) or running the zero-dependency protocol tests:

```bash
# Optional local server (http://localhost:8765)
python server.py

# Run protocol unit tests
node --test tests/protocol.test.mjs
```

---

<div align="center">
  <sub>MIT License © 2026 <a href="https://github.com/taxue-vernon">taxue-vernon</a></sub>
</div>
