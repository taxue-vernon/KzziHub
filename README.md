<div align="center">

<img src="./assets/icons/icon-192.png" width="108" height="108" alt="KzziHub Logo" />

# KzziHub

---

**告别臃肿客户端，打开浏览器即刻掌控你的珂芝键盘。**

**支持 2.4G / USB / 蓝牙 WebHID 直连，连接自动全量读回真实配置，改键、灯效、宏增量同步，还可一键安装为离线桌面 PWA。**

<p>
  <a href="./README.md">简体中文</a> |
  <a href="./README.en.md">English</a> |
  <a href="https://taxue-vernon.github.io/KzziHub/">在线使用</a> |
  <a href="./docs/PROTOCOL.md">通信协议文档</a> |
  <a href="./docs/ADDING_NEW_KEYBOARD.md">接入新机型</a>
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
> **免安装客户端 & 离线可用**：使用桌面版 Chrome 或 Edge 打开 [KzziHub 在线版](https://taxue-vernon.github.io/KzziHub/) 后，点击地址栏右侧的 **安装** 图标即可把 KzziHub 装成独立窗口的桌面应用；内置 Service Worker 全量缓存，首次打开后**断网也能直接双击改键盘**。

> [!NOTE]
> 当前网页端已完整适配 **珂芝 KZZI K68（`PID 0x0108`，67 键，`Fw=1`）**；原厂客户端涵盖的其余 **54 款珂芝机型**的通信协议、灯效表与配列规范也已全部逆向整理在 [`docs/PROTOCOL.md`](./docs/PROTOCOL.md) 与 [`docs/ADDING_NEW_KEYBOARD.md`](./docs/ADDING_NEW_KEYBOARD.md) 中，方便按文档快速扩展。

---

## 核心特性

| 模块 | 亮点说明 |
| :--- | :--- |
| **按键映射** | 支持 **Win / Mac** 双系统布局与 **默认层 / FN1 / FN2 / Tap** 4 层映射；直接显示当前层生效功能（中文提供 `数/F`、`锁Win`、`侧灯`、`复位`、`电量`、`亮+`/`速+` 等短标签）；内置全尺寸 104 键选键器、物理键捕获、组合键构建器与 Win/Mac 严格隔离的办公多媒体动作库。 |
| **防误触保护** | 默认关闭原厂 `Fn + 左 Ctrl` 切换数字行 / F 区功能，避免 `Ctrl + Fn + Esc` 误触；设备设置中提供双向开关，关闭前自动检测 F 区锁定状态并支持一键恢复数字行。 |
| **RGB 灯效与实机同步** | 完整覆盖 K68 全部 **19 种灯效模式**，在「按键设置」与「灯效设置」均支持实时监听物理按键（含已改键位）并精准复刻交互灯效——「一触即发」按硬件行号点亮整行、「涟漪扩散」全盘波纹、「如影随形」单键拖尾、「踏雪无痕」按压熄灭；全套动画按 K68 实机速率与 7 色呼吸节奏标定，并在**发完 HID 协议 ACK 后与键盘同步相位点亮**；自定义模式支持画笔、框选、橡皮擦与分区预设。 |
| **硬件宏管理** | 支持实时录制、真实/默认/固定延时模式、手动插入键鼠步骤与循环方式；实时监测 **4096 B** 硬件宏容量并在超限时拦截提示，编辑采用 700 ms 防抖合并写入。 |
| **自动同步与全量硬件读回** | **突破官方驱动限制**：逆向并实机验证了 K68 固件隐藏读回指令（`0x41 / 0x42 / 0x43 / 0x49`），连接即自动从板载存储完整读回 **4 层真实按键、硬件宏、单键自定义 RGB、7 色调色板与全局设置**（自动识别 Win/Mac 布局）；2.4G 突发读包支持跨次丢包自动拼包修复；内置 **`Ctrl+Z` 30 步撤销栈**、**IndexedDB 最近 12 份自动快照**、写入失败自动退避重试、离开页面防丢拦截、多标签页互斥锁与重新插拔自动重连。 |
| **备份与协议调试** | 支持完整 JSON 与原厂 `pro.dct` / `effect.dse` 导入导出；左下角 `</>` 抽屉提供实时 HID 报文抓包、Hex 复制导出及一键只读全量读回探测（`0x41 / 0x42 / 0x43 / 0x49` 与有线 `0x83 / 0x85 / 0x86 / 0x8A`）。 |

---

## 快速开始

### 方式一：在线直接用 / 安装桌面 PWA（推荐）

1. 使用桌面版 **Chrome** 或 **Edge** 打开：**[https://taxue-vernon.github.io/KzziHub/](https://taxue-vernon.github.io/KzziHub/)**
2. 连接方式支持 **2.4G 无线接收器**（`3554:FA09`）、**USB 有线**（`258A:0108`）以及兼容蓝牙 WebHID 通道；
3. 点击 **连接我的键盘** 并在弹窗中选择 K68（若原厂 Windows 驱动正在后台运行，请先彻底退出）；
4. 建议点击地址栏右侧的 **安装 KzziHub** 图标，后续直接从桌面或程序坞打开独立窗口使用。

### 方式二：本地启动（可选，支持一键迁移本机 `pro.dct`）

项目采用纯原生 HTML / CSS / ES Modules，**零 npm 依赖**：

- **Windows**：双击 [`start-kzzihub.bat`](./start-kzzihub.bat)
- **macOS / Linux**：运行 `./start-kzzihub.sh`
- **命令行**：运行 `python server.py`（或 `python3 server.py`），浏览器打开 `http://localhost:8765`

### 运行自动化测试

使用 Node.js 内置 `node:test` 运行器（无需安装任何依赖）：

```bash
node --test tests/protocol.test.mjs
```

---

## 项目结构

```text
KzziHub/
├── index.html                  # 主页面入口
├── manifest.webmanifest        # PWA 应用清单（含 192px / 512px 图标）
├── sw.js                       # 全量离线缓存 Service Worker
├── assets/icons/               # 3D 液态玻璃图标与 PWA 桌面图标
├── src/
│   ├── app.js                  # 应用状态、自动同步、撤销栈、快照与多标签页锁
│   ├── styles/main.css         # 珍珠白浅色 / 深色毛玻璃主题样式
│   ├── protocol/               # WebHID 协议栈（G5 有线 / 3632 无线 / RKKB / 虚拟设备 / dct 编解码）
│   ├── ui/                     # 键盘画布、按键/灯效/宏/设置面板、IndexedDB 快照与协议抽屉
│   └── data/                   # 设备元数据、67 键物理配列、动作库与中英词典
├── docs/
│   ├── PROTOCOL.md             # 逆向通信协议、报文结构与全系 55 款型号汇总
│   ├── ADDING_NEW_KEYBOARD.md  # 接入其他 KZZI 键盘型号的扩展指南
│   └── screenshots/            # README 预览截图
├── scripts/extract_devices.py  # 从原厂驱动提取设备与配列数据的辅助脚本
├── tests/protocol.test.mjs     # 协议层与编解码自动化单元测试
├── server.py                   # 可选本地服务与本机 pro.dct 迁移桥接
├── start-kzzihub.bat           # Windows 一键启动脚本
└── start-kzzihub.sh            # macOS / Linux 一键启动脚本
```

---

## 常见问题

<details>
<summary><b>换一台新电脑或清空浏览器缓存后，能直接读取键盘里原有的按键和宏吗？</b></summary>

**可以！** 虽然官方 Windows 驱动 `DeviceDriver.exe` 仅调用 `0x84 / 0x44` 读取 128 字节灯效设置（按键与宏依赖本机 `%LOCALAPPDATA%\KZZIRGB\0108\pro.dct`），但我们已在实机 K68 上验证并完整接入了固件底层的隐藏读回指令：

- **`0x41` / `0x83`**：读回全部 4 层按键矩阵（默认层 / FN1 / FN2 / Tap，自动识别 Win/Mac 布局）
- **`0x42` / `0x86`**：读回单键自定义 RGB 配色
- **`0x43` / `0x85`**：按目录头动态读回硬件宏并反编译出宏名称与步骤
- **`0x49` / `0x8A`**：读回全部 19 种灯效的 7 色调色板

连接 K68 后 KzziHub 会自动完成全量读回（2.4G 突发读包自动跨次拼包防丢包），工具栏亮起绿色「`✓ 已与键盘硬件同步`」即可直接改键；若接入不支持读回的老款 `Fw=0` 机型，则会自动回退到基线确认与本地/备份导入流程。
</details>

<details>
<summary><b>macOS 下 Command 和 Option 键反了怎么办？</b></summary>

使用 KzziHub 的 Mac 层时，请保持键盘硬件自身处于 Windows 固件模式（按一次 `Fn + A`），避免与键盘固件自带的 Mac 模式（`Fn + S`）叠加造成双重互换；可在「设备设置 → 系统布局 → 检测键盘 Win/Mac 固件模式」中一键检测。
</details>

<details>
<summary><b>为什么连接时提示被占用或找不到设备？</b></summary>

请先彻底退出原厂 Windows 客户端（包括右下角系统托盘图标），避免 HID 控制接口被独占；浏览器需使用桌面版 Chrome 或 Edge（Safari / Firefox 暂不支持 WebHID）。
</details>

<details>
<summary><b>为什么 K68 在网页里不显示实时电量？</b></summary>

原厂驱动中 K68（`0108`）的 `ShowPower` 默认为 `0`，固件不响应 USB / 2.4G 电量查询命令。查看电量请直接在键盘上按 `Fn + Enter` 通过灯珠指示查看。
</details>

---

<div align="center">
  <sub>MIT License © 2026 <a href="https://github.com/taxue-vernon">taxue-vernon</a> · Crafted with Native WebHID & Zero Dependencies</sub>
</div>
