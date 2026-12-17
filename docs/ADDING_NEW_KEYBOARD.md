# KZZI M HUB Web — 新增键盘型号扩展指南 (`ADDING_NEW_KEYBOARD.md`)

本文档完整记录了原厂客户端（`KZZI RGB Keyboard`）全部设备定义与布局配置文件的结构规范，并说明如何在 **KZZI M HUB Web** 项目中通过脚本一键提取或纯手工方式扩展新的 KZZI 键盘型号。

> **当前默认出厂范围**：仓库默认生成的 `src/data/devices.js` 与 `src/data/layouts.js` 仅内置 **KZZI K68 (`VID 0x258A`, `PID 0x0108`)**，以保持前端首屏体量精简。整个数据注册表（`DEVICES`、`LAYOUTS`、`DEVICES_BY_PID`、`DEVICES_BY_WIRELESS_PID`、`DEVICES_BY_PSD`）与 WebHID 协议层已按多机型可扩展架构设计——一旦向 `src/data/` 添加新机型，前端顶栏会自动启用型号切换器，WebHID 有线（按 USB `PID`）与 2.4G/蓝牙无线连接（按 6 字节 `Psd` 握手码）均可自动识别并切换到对应键盘。

---

## 目录

1. [数据层模块化架构概览](#1-数据层模块化架构概览)
2. [快速上手：两种新增键盘的方法](#2-快速上手两种新增键盘的方法)
   - [方法 A：使用 `scripts/extract_devices.py` 一键提取（推荐）](#21-方法-a使用-scriptsextract_devicespy-一键提取推荐)
   - [方法 B：跨平台纯手工新增机型（无需原厂 Windows 客户端）](#22-方法-b跨平台纯手工新增机型无需原厂-windows-客户端)
3. [原厂配置文件体系深度解析](#3-原厂配置文件体系深度解析)
   - [3.1 文件编码与 INI 语法避坑指南](#31-文件编码与-ini-语法避坑指南)
   - [3.2 全局配置 `Cfg.ini` 字段详解](#32-全局配置-cfgini-字段详解)
   - [3.3 单机型配置 `Dev/<PID>/KB.ini` `[OPT]` 全字段字典](#33-单机型配置-devpidkbini-opt-全字段字典)
   - [3.4 `[KEY]` 按键几何坐标与双索引机制 (`slotIndex` vs `matrixIndex`)](#34-key-按键几何坐标与双索引机制-slotindex-vs-matrixindex)
   - [3.5 `[FN1]` / `[FN2]` 默认层与动作三元组 `[type, code1, code2]` 编码规范](#35-fn1--fn2-默认层与动作三元组-type-code1-code2-编码规范)
   - [3.6 多语言与灯效字典 (`Text/*/text.xml` & `Dev/*/led.xml`)](#36-多语言与灯效字典-texttextxml--devledxml)
4. [有线与 2.4G / 蓝牙无线识别机制](#4-有线与-24g--蓝牙无线识别机制)
5. [新增机型自检清单](#5-新增机型自检清单)
6. [附录：`Cfg.ini` 全部 55 款 KZZI 键盘硬件参数速查表](#6-附录cfgini-全部-55-款-kzzi-键盘硬件参数速查表)

---

## 1. 数据层模块化架构概览

项目数据层位于 `src/data/`，采用零依赖浏览器原生 ES Modules，统一由 `src/data/index.js` 导出：

| 文件路径 | 职责说明 |
| :--- | :--- |
| `scripts/extract_devices.py` | Python 3 提取与代码生成工具（只读解析原厂客户端目录，自动归一化按键矢量几何、键帽字符、矩阵索引与灯效表） |
| `src/data/devices.js` | 设备硬件元数据注册表：`VENDOR_ID`、`PRIMARY_DEVICE_PID` (`'0108'`)、`WEBHID_FILTERS`、`WIRELESS_VID_PIDS`、`DEVICES`、`DEVICES_BY_PID`、`DEVICES_BY_WIRELESS_PID`、`DEVICES_BY_PSD`、`getDeviceByPid()`、`getDeviceByPsd()` |
| `src/data/layouts.js` | 键盘物理矢量布局表：`LAYOUTS`（按 4 位大写十六进制 PID 索引）与 `getLayoutByPid()`，包含键帽像素坐标、`1u` 归一化单位坐标、ISO 回车多边形、虚拟旋钮槽位与屏幕位置 |
| `src/data/i18n.js` | 完整简体中文 (`sc`) 与英文 (`en`) 词条字典（合并 `Text/*/text.xml` 246 个标签、`Dev/*/led.xml` 灯效名以及 M HUB Web 界面词条） |
| `src/data/keyActionsCatalog.js` | 12 大类、196 项可分配按键功能目录（基础键、F1–F24、修饰/层切换、编辑方向、小键盘、多媒体、Windows 快捷键、鼠标功能、板载灯光与系统控制、宏定义、禁用按键）及 `VK` ↔ `HID` ↔ `DOM KeyboardEvent.code` 双向映射 |
| `src/data/index.js` | 聚合导出入口（供 `src/app.js`、`src/ui/*` 与 `src/protocol/*` 引用） |

---

## 2. 快速上手：两种新增键盘的方法

### 2.1 方法 A：使用 `scripts/extract_devices.py` 一键提取（推荐）

如果当前机器已安装原厂客户端（默认路径 `C:\Program Files (x86)\KZZI RGB Keyboard`，或将原厂目录复制到任意位置通过 `--client-dir` 指定），只需一行命令即可提取并重新生成 `src/data/*.js`：

```bash
# 1. 默认模式：仅生成 KZZI K68 (PID 0108)
python scripts/extract_devices.py

# 2. 在保留 KZZI K68 (0108) 的基础上，增量添加 1 款或多款新键盘
#    例如添加 Kzzi-K75Pro (0149) 和 Kzzi-K75V2Pro (024D)：
python scripts/extract_devices.py --pid 0149 024D
#    （注：若使用逗号分隔，在 Windows PowerShell 中请加引号：--pid "0149,024D"）

# 3. 严格仅生成指定 PID（不自动附带 0108）：
python scripts/extract_devices.py --pid 0160 --exact

# 4. 一次性提取 Cfg.ini 中的全部 55 款 KZZI 键盘：
python scripts/extract_devices.py --all

# 5. 在 macOS / Linux 上从挂载或拷贝的原厂配置目录提取：
python3 scripts/extract_devices.py --client-dir /path/to/KZZI_RGB_Keyboard --pid 0108 0195
```

生成完成后无需任何构建或打包步骤，直接刷新浏览器（`http://localhost:8765`）即可看到新增键盘及其完整矢量键位、FN 层副刻字与专属灯效列表。

---

### 2.2 方法 B：跨平台纯手工新增机型（无需原厂 Windows 客户端）

在没有原厂安装包的环境下，你可以直接参考本文档第 6 节附录参数表，向 `src/data/devices.js` 与 `src/data/layouts.js` 手工追加条目：

#### 第一步：在 `src/data/devices.js` 的 `DEVICES` 数组中追加 `DeviceMeta`

```js
{
  id: "0149",                      // 4 位大写十六进制 PID（不带 0x）
  folderName: "0149",
  devIndex: 37,                    // Cfg.ini 中的序号（自定义机型可递增）
  vid: 0x258A,                     // 有线 USB Vendor ID（中颖 Sino Wealth 0x258A）
  pid: 0x0149,                     // 数值型 USB Product ID
  pidHex: "0x0149",
  wirelessVid: null,               // 若该机型有专属 2.4G PID（如 024D 为 0x258A），填数值，否则 null
  wirelessPid: null,               // 如 024D 为 0x0233，常规 0x3554:0xFA09 共享接收器机型填 null
  wirelessPidHex: null,
  name: "Kzzi-K75Pro",
  displayName: "Kzzi-K75Pro",
  formFactor: "75%",               // '60%' | '65%' | '70%' | '75%' | '80%' | '98%' | '100%' | 'Numpad'
  isIso: false,                    // ISO L 形回车机型设为 true
  isPrimaryUserDevice: false,
  keyCount: 82,                    // 可见实体按键数量
  totalKeySlots: 82,               // 含 0,0,0,0 虚拟旋钮槽位在内的总 [KEY] 条目数
  layoutKeyNum: 84,                // KB.ini 中的 LayoutKeyNum
  kbLayout: 5,                     // KB.ini 中的 KbLayout
  fwType: 1,                       // 固件协议代数：0 (CDevRKKB) | 1 (CDevG5KB/3632) | 2 (扩展 G5)
  psd: [0x03, 0x00, 0x00, 0x00, 0x00, 0x67], // Fw=1/2 必填 6 字节 Psd 握手码；Fw=0 填 null
  layers: {
    count: 4,
    layerNum: 4,
    layerMask: 0,                  // bit2(0x04)=隐藏FN2, bit3(0x08)=隐藏Tap
    supportsFn1: true,
    supportsFn2: true,
    supportsTap: true,
    hasFn1Defaults: true,
    hasFn2Defaults: false
  },
  lighting: {
    rgbKb: true,
    rgbOrder: [1, 0, 2],           // 极其重要：[1,0,2]=GRB（如 K68/K75Pro），[0,1,2]=RGB
    musicRgbOrder: [1, 0, 2],
    ledCatalogType: "eft",         // Fw=0 用 'led_mode' (21种)，Fw=1/2 用 'eft' (19种)
    defLedIndex: 10,               // 默认灯效序号（1基，10=川流不息）
    customModeIndex: 17,           // 自定义灯光 0基索引（Fw=0 为 13，Fw=1/2 为 17）
    ledMask: 0x2000,               // 按位隐藏不支持的灯效（0x2000 隐藏 bit13 即第14种“左右扫描”）
    defBri: 4,
    briNum: null,
    lightUI: [0, 1, 2, 3, 4],
    lightHW: [0, 1, 2, 3, 4],
    speedParam: null,
    maxEftKeyIndex: null,
    keyNotToSetColor: null,
    presetColors: PRESET_PALETTE_COLORS,
    gamePresets: {},
    modes: [ /* 参照 0108 条目填写 19 或 21 个灯效对象 */ ]
  },
  features: {
    hasScreen: false,
    screenSize: null,
    maxScreenFrame: null,
    rgbScreen: false,
    hasKnob: false,
    showSleepTime: true,
    showAutoDetect: true,
    showMusic: true,
    showRealTime: true,
    debounceUI: [1, 2],
    debounceHW: [1, 4],
    debounceName: 1,
    packageTime: null,
    channel: null,
    cmdReset: false,
    kbImgUse: "0149"
  }
}
```

> `DEVICES_BY_PID`、`DEVICES_BY_WIRELESS_PID` 与 `DEVICES_BY_PSD` 均在模块加载时由 `DEVICES` 自动推导生成，无需重复维护。

#### 第二步：在 `src/data/layouts.js` 的 `LAYOUTS` 对象中追加 `KeyboardLayout`

```js
"0149": {
  pid: "0149",
  name: "Kzzi-K75Pro",
  formFactor: "75%",
  isIso: false,
  board: {
    width: 846,
    height: 392,
    contentBox: { x: 40, y: 58, width: 766, height: 280 },
    unitSize: 36,                  // 1u 标准字母键像素宽度
    unitHeight: 42,                // 1u 标准字母键像素高度
    aspectRatio: 2.7357
  },
  keys: [
    {
      id: "K1",
      kNum: 1,
      slotIndex: 0,                // 0..N-1：严格对应 pro.dct 每层 132 槽位的下标
      matrixIndex: 0,              // 硬件物理矩阵/LED 灯珠索引（KB.ini 第 8 列）
      label: "Esc",                // 主刻字
      shortLabel: "Esc",           // 窄键紧凑刻字
      fullName: "Esc",
      subLabel: "",                // Shift 上档符号（如数字 '1' 填 '!'）
      fn1Label: "`~",              // FN1 层功能副刻字徽章
      fn2Label: "",
      rawComment: "Esc",
      vkCode: 0x1B,                // 默认 Windows Virtual-Key 键码
      hidUsage: 0x29,              // 标准 USB HID Usage ID
      code: "Escape",              // 浏览器 KeyboardEvent.code
      keyCategory: "f-row",        // 'alpha'|'number'|'f-row'|'modifier'|'nav'|'arrow'|'numpad'|'media'|'knob'
      x: 40, y: 58, w: 36, h: 42,  // 像素坐标与宽高（须保证任意两可见键不重叠）
      ux: 0, uy: 0, uw: 1, uh: 1,  // 归一化 key-unit 坐标
      rawRect: [40, 58, 76, 100],
      shape: "rect",               // 'rect' | 'iso-enter' | 'pill' | 'knob'
      polygon: null,               // shape === 'iso-enter' 时填入 [[x,y], ...] 顶点数组
      visible: true,               // 0,0,0,0 虚拟旋钮槽位必须设为 false
      isEncoder: false,
      defaultAction: { type: 2, code1: 0x1B, code2: 0 },
      fn1Action: { type: 2, code1: 0xC0, code2: 0 },
      fn2Action: null
    }
    // ... 其余按键 K2..Kn
  ],
  virtualControls: [],             // 若存在 isEncoder: true 的虚拟旋钮槽位，在此提供 suggestedRect
  screenRect: null                 // 带屏幕机型可填入 { x, y, w, h, pixelWidth, pixelHeight }
}
```

---

## 3. 原厂配置文件体系深度解析

原厂 Windows 驱动客户端目录（默认 `C:\Program Files (x86)\KZZI RGB Keyboard`）包含以下与设备定义相关的核心资源：

```text
KZZI RGB Keyboard/
├── Cfg.ini                  # 全局 VID、55 个 PID 列表与 DevName1..55 型号名称映射
├── DeviceDriver.exe         # 原厂 x86 主程序（含三代 HID 传输协议与无线 VID/PID 表）
├── Text/
│   ├── sc/text.xml          # 简体中文界面、按键动作、宏、多媒体、办公与系统控制词条（246 项）
│   └── en/text.xml          # 英文词条（246 项）
├── Dev/
│   ├── sc/led.xml           # 简体中文三套灯效名称表（tc_led_mode1..21 / tc_led1..20 / tc_eft1..19）
│   ├── en/led.xml           # 英文三套灯效名称表
│   ├── 0108/                # Kzzi-K68 配置目录（仅含 KB.ini，底图尺寸复用 KbImgUse=0x0186）
│   │   └── KB.ini
│   ├── 0160/                # Kzzi-Z98 带屏幕机型（含 KB.ini, kbled.png, keyimg.png, screen.gif）
│   ├── 024D/                # Kzzi-K75V2Pro（UTF-16LE 编码 KB.ini + Cartoon/ + ET/ 动画帧）
│   └── <PID>/KB.ini         # 共 55 个型号目录
└── ET/
    └── <KbLayout>/*.txt     # 按 KbLayout 分组的软件音乐律动/动画采样网格
```

### 3.1 文件编码与 INI 语法避坑指南

编写解析器或手工阅读原厂配置时，必须注意以下 **4 个原厂历史遗留细节**（`scripts/extract_devices.py` 已全部自动兼容）：

1. **多编码混用**：
   - `Cfg.ini` 及多数 `Dev/*/KB.ini`（如 `0108\KB.ini`）为 **GB18030 / UTF-8（无 BOM 或带 BOM）**；
   - 部分新款 `KB.ini`（如 `024D\KB.ini`）及全部 `Text/*/*.xml`、`Dev/*/*.xml` 为 **UTF-16LE（带 `FF FE` BOM）**。
   - 读取时切勿硬编码单一字符集，应先检测 `FF FE` / `FE FF` BOM 与偶数字节 `0x00` 比例，再按 `utf-8-sig -> gb18030 -> latin1` 回退。
2. **行内注释 (`;`)**：
   - 除整行以 `;` 开头的注释外，部分 `KB.ini`（如 `024D`）存在行尾注释：`LedOpt1=  1,0,1,0,1,1 ;常亮`。解析 `key=value` 前必须先剥离 `;` 及其右侧内容，同时保留上一行独立 `;KeyName` 注释用于提取按键原始名称。
3. **无 `0x` 前缀的裸十六进制数值**：
   - `[FN1]` / `[FN2]` 中偶见遗漏 `0x` 的写法，例如 `0108\KB.ini` 中的 `K57=09,0x01,0x07000001`，以及 `029B`/`029F` 中的 8 位前导零十六进制 `00080007`（在 Python 中直接调用 `int('00080007', 0)` 会因前导 `0` 触发八进制 `ValueError`！）。
   - `[OPT]` 中的 `Psd=` 与 `GaoshouKey1/2=` **全部是不带 `0x` 的十六进制字节序列**（例如 `Psd=a,0,0,0,0,2D` 代表 `[0x0A, 0x00, 0x00, 0x00, 0x00, 0x2D]`）。
4. **文件夹大小写不一致**：
   - `Cfg.ini` 中可能写作 `029b`、`01ae`、`00cf`，而 `Dev\` 子目录名为 `029B`、`01AE`、`007c`。查找目录时必须按大小写不敏感归一为 4 位大写十六进制字符串（如 `'029B'`）。

---

### 3.2 全局配置 `Cfg.ini` 字段详解

`Cfg.ini` 位于客户端根目录，只有一个 `[OPT]` 节，核心字段如下：

| 字段名 | 示例值 (`Cfg.ini`) | 含义说明 |
| :--- | :--- | :--- |
| `VID` | `0x258A` | 默认有线 USB Vendor ID（Sino Wealth 中颖电子） |
| `PID` | `029F,029b,01B2,...,0108,...,0055` | 客户端轮询枚举的全部 55 个 USB Product ID 列表（逗号分隔 4 位十六进制） |
| `DevName1`..`DevName55` | `DevName35=0108,Kzzi-K68` | 型号注册表，格式为 `<4位十六进制PID>,<显示型号名称>` |
| `appdir` | `KZZIRGB` | 本地二进制配置存档子目录名（对应 `%LOCALAPPDATA%\KZZIRGB\<PID>\pro.dct`） |
| `KbDrawType` | `1` | `1` 表示客户端直接根据 `KB.ini` 矩形坐标矢量绘制键框（因此 `0108` 等新机型目录下不再附带 `kbled.png`/`keyimg.png` 位图） |
| `RGBKb` | `1` | 全局启用全彩 RGB 调色盘支持 |
| `MinDelay` | `1` | 宏录制最小延时（1 ms） |
| `MacroHasMsKey` | `0x07` | 宏编辑器允许插入鼠标左/右/中键事件的位掩码 |

---

### 3.3 单机型配置 `Dev/<PID>/KB.ini` `[OPT]` 全字段字典

每个 `Dev/<PID>/KB.ini` 的 `[OPT]` 节定义了该键盘的固件协议代数、无线握手 ID、板载层数、RGB 通道顺序与灯效开关。经对全部 55 个 `KB.ini` 及 `DeviceDriver.exe` (`0x52600..0x52C00`) 反汇编交叉核对，全部字段定义如下：

#### (1) 固件协议与身份识别字段

| 字段名 | 默认值 | 示例 (`0108` K68 等) | 详细语义与协议关联 |
| :--- | :--- | :--- | :--- |
| `Fw` | `0`（省略时） | `Fw=1` (`0108`)、`Fw=2` (`024D`) | **固件协议代数**（决定底层传输类与灯效集）：<br>• `0`（未写 `Fw` 的 32 款早期机型 `0049..00C6`）：使用 `CDevRKKB` 65 字节 Feature Report (`ReportID=0x0A`)，灯效采用 21 种 `tc_led_mode1..21`。<br>• `1`（含 **`0108` Kzzi-K68** 在内的 19 款主力三模机型）：有线使用 `CDevG5KB` 520 字节 Feature Report，2.4G/蓝牙无线使用 `CDev3632` 20 字节 Report `0x13`，灯效采用 19 种 `tc_eft1..19`。<br>• `2`（`01B2, 01C8, 01DA, 024D` 4 款新架构机型）：同属 520B / 20B 传输，但 `LedOpt<N>` 第 1 列显式指定硬件灯效编号 `hwMode`，且矩阵索引最高扩展至 `125`。 |
| `Psd` | 无 | `Psd=3,0,0,0,0,2` (`0108`) | **6 字节十六进制无线身份握手码**（仅 `Fw=1/2` 具备）。当键盘通过共享 2.4G 接收器（如 `0x3554:0xFA09`）或蓝牙连接时，主机无法仅凭接收器 USB PID 区分具体键盘型号，必须读取固件 `cmd=0x05, offset=6` 返回的 6 字节并与 `Psd` 精确比对（例如 `03:00:00:00:00:02` 唯一锁定 `0108` `Kzzi-K68`）。 |
| `VID_Wireless` / `PID_Wireless` | 无 | `0x258a` / `0x0233` (`024D`) | 少数使用独立 USB PID 2.4G 接收器的机型在此声明其专属无线接收器 VID/PID。 |
| `Channel` | `0x0FFF` | `Channel=0x1f` (`017D`) | 协议通信通道掩码。 |
| `PackageTime` | `0` | `12` (`0160`), `30` (`024D`) | 分包写入帧间延时（毫秒）。 |
| `CmdReset` | `0` | `CmdReset=1` (`029B`) | 恢复出厂设置是否使用独立硬件复位指令。 |

#### (2) 物理布局、几何与层级字段

| 字段名 | 默认值 | 示例 | 详细语义 |
| :--- | :--- | :--- | :--- |
| `LayoutKeyNum` | `100` | `84` (`0108`), `68` (`0049`), `104` (`0160`) | 固件矩阵布局基准键数档位（常见值：`61, 68, 84, 90, 100, 104, 111`）。注意它代表固件矩阵规格，**不等于**实际物理按键个数（例如 K68 实际 67 键，但复用 84 键矩阵固件，故 `LayoutKeyNum=84`）。 |
| `KbLayout` | `1` | `22` (`0108`), `5` (`0149`), `50` (`017D`) | 布局模板编号，同时对应 `ET\<KbLayout>\*.txt` 音乐律动/软件灯效空间网格目录。 |
| `KbImgUse` | 无 | `KbImgUse=0x0186` (`0108`) | 当本目录不含 `kbled.png` 时，借用指定 PID 目录（如 `Dev\0186\kbled.png`，尺寸 `989×355`）作为画布基准宽高坐标系。 |
| `UnRectKey` | 无 | `81,617,58,617,89,...` (`005C`) | **异形键（ISO L 形回车）多边形定义**。第 1 个整数为目标键的 `matrixIndex`（`81` 即回车键），后续成对整数 `x1,y1, x2,y2, ...` 为闭合多边形像素顶点坐标。共有 `005C`、`0065`、`0075`、`008C` 四款欧版/英版 ISO 键盘启用该字段。 |
| `LayerNum` | `4` | `LayerNum=4` (`0160, 024D`) | 支持的板载按键层总数（默认 `4` 层：`0=默认层`、`1=FN1层`、`2=FN2层`、`3=Tap层`）。 |
| `LayerMask` | `0` | `0x04` (`0186`), `0x0C` (`01B2, 029F`) | **禁用层位掩码**（`DeviceDriver.exe @ 0x52996`）：<br>• `bit 1 (0x02)`：隐藏 FN1 层<br>• `bit 2 (0x04)`：隐藏 FN2 层（如 `0186` K68Pro）<br>• `bit 3 (0x08)`：隐藏 Tap 层（如小键盘 `01B2` K21 与 `029F` i20 设为 `0x0C = 0x04|0x08`，仅开放默认层与 FN1 层）。 |

#### (3) RGB 灯光与单键调色字段

| 字段名 | 默认值 | 示例 | 详细语义 |
| :--- | :--- | :--- | :--- |
| `RGBKb` | `0` | `RGBKb=1` | `1` 表示支持全彩 1680 万色 RGB 控制。 |
| `RGBIndex` | `0,1,2` | `1,0,2` (`0108` K68), `0,1,2` (`0160`) | **自定义单键灯光 RGB 字节通道顺序**！<br>• `0,1,2` 表示硬件按 `[R, G, B]` 顺序接收颜色；<br>• `1,0,2`（包括 **KZZI K68 `0108`** 在内的 26 款机型）表示硬件按 **`[G, R, B]`** 顺序接收颜色！若顺序填反，红绿通道会互换。 |
| `MusicRGBIndex` | 同 `RGBIndex` | `0,1,2` / `1,0,2` | 音乐律动实时灯效帧的 RGB 通道字节顺序。 |
| `DefLedIndex` | `0`/`10` | `DefLedIndex=10` (`0108`) | 出厂默认激活的灯效编号（1 基索引；在 `Fw=1/2` 的 `tc_eft` 表中 `10` 为“川流不息”）。 |
| `GaoshouIndex` | `13` / `17` | `13` (`Fw=0`), `17` (`0108` `Fw=1/2`), `18` (`029F`) | **自定义单键灯光（高手模式）对应的 0 基灯效索引**：<br>• `Fw=0` 为 `13`（对应 1 基第 14 项 `tc_led_mode14`“自定义”）；<br>• `Fw=1/2` 为 `17`（对应 1 基第 18 项 `tc_eft18`“自定义模式”）。 |
| `GameGroupNum` / `clrGaoshou` / `GaoshouKey1..N` | `3` | `GaoshouKey1=1b,57,41,53,44,26,28,25,27` | 自定义灯光预设高亮键组（值为不带 `0x` 的十六进制 Windows `VK` 码，如 `1b`=Esc, `57`=W, `41`=A, `53`=S, `44`=D, `26/28/25/27`=方向键）。 |
| `LedMask` | `0` | `0x2000` (`0149`), `0x2100` (`024D`), `0x3F000` (`017D`) | **隐藏灯效位掩码**。若第 `i` 位（0 基，`1 << i`）为 `1`，则在 UI 灯效列表中隐藏第 `i+1` 个灯效（例如 `0x2100 = (1<<8)|(1<<13)` 隐藏第 9 项“踏雪无痕”与第 14 项“左右扫描”）。 |
| `LedOpt1`..`LedOpt21` | `0,0,0,0,0,0` | `LedOpt2=0,1,1,0,1,1` (`0108`)<br>`LedOpt18=19,0,0,0,0,0` (`024D`) | 每个灯效的能力控制六元组 `c0, c1, c2, c3, c4, c5`：<br>• `c0 (hw)`：`Fw=0/1` 下为 `0`（硬件模式号即序号本身）；`Fw=2` 下为**实际发送给硬件的 `hwMode` 字节值**！<br>• `c1 (speed)`：`1`=支持动画速度调节<br>• `c2 (light)`：`1`=支持灯光亮度调节<br>• `c3 (direct)`：支持方向调节（`0`=无方向, `1`=左右方向, `2`=上下方向, `3`=四向）<br>• `c4 (random)`：`1`=支持混色/七彩随机开关<br>• `c5 (colornum)`：单色盘可调颜色槽数（`0`=不可调色，如梦幻彩虹）。 |
| `DefBri` / `LightUI` / `LightHW` | `4` / `0..4` | `LightUI=0,4,8,12,16,20` (`0160`) | 默认亮度档位，以及 UI 亮度档位数组到硬件亮度字节值的映射表。 |
| `BriNum` / `SpeedParam` | 无 | `BriNum=0x040401`, `SpeedParam=0x030400` | 亮度与速度档位上下限及默认档打包参数（高字节默认档、中字节最大档、低字节最小档/步进）。 |
| `MaxEftKeyIndex` / `KeyNotToSetColor` | 无 | `MaxEftKeyIndex=100` (`029B`), `KeyNotToSetColor=81` (`01B6`) | 单键自定义灯光允许涂色的最大矩阵索引，或禁止涂色的特定矩阵槽位。 |

#### (4) 键盘性能、防抖、休眠与屏幕扩展字段

| 字段名 | 默认值 | 示例 | 详细语义 |
| :--- | :--- | :--- | :--- |
| `DebounceUI` / `DebounceHW` / `DebounceName` | 无 | `DebounceUI=1,2` / `DebounceHW=1,4` / `DebounceName=1` | 按键去抖/工作模式档位映射（如 `DebounceName=1` 对应 UI 上的“办公模式”与“游戏模式”两档切换，写入硬件对应的去抖参数字节 `DebounceHW`）。 |
| `ShowSleepTime` | `1` | `ShowSleepTime=1` | 是否显示无线休眠时间设置项。 |
| `ShowAutoDetect` | `1` | `ShowAutoDetect=0` (`0160, 024D`) | 系统切换中是否显示“自动识别操作系统”选项（设为 `0` 时仅显示 Windows / Mac 手动切换）。 |
| `ShowMusic` / `ShowRealTime` | `1` | `0` (`017D, 01B2, 029F` 小键盘) | 是否支持电脑音频音乐律动 / 实时灯效流传输。 |
| `ShowScreen` / `RGBScreen` / `siScreen` / `MaxScreenFrame` / `DataUnitSize` / `LatticeW` / `DrawFrameTime` | `0` | `ShowScreen=1`, `siScreen=160,80`, `MaxScreenFrame=190`, `DataUnitSize=512` (`0160` Kzzi-Z98) | 键盘内置 TFT 彩屏配置（屏幕分辨率宽×高、最大 GIF 帧数、每包传输单元字节数、点阵线宽及帧间隔毫秒）。 |

---

### 3.4 `[KEY]` 按键几何坐标与双索引机制 (`slotIndex` vs `matrixIndex`)

`[KEY]` 节按 `K1`、`K2` ... `Kn` 顺序列出键盘上的全部键位，每行固定 **8 个逗号分隔字段**，上方紧邻一行 `;注释` 标注原厂键名：

```ini
[KEY]
;Esc
K1=37,37,73,80, 0x02,0x1B,0x00,1
;1
K2=93,36,129,79, 0x02,0x31,0x00,7
...
;Right
K67=905,277,941,320, 0x02,0x27,0x00,95
```

8 列字段依次为：
`K<kNum> = x1, y1, x2, y2, type, code1, code2, matrixIndex`

- **`x1, y1, x2, y2`**：按键在画布坐标系（对应 `kbled.png` 或 `KbImgUse` 底图宽高）中的左上角 `(x1, y1)` 与右下角 `(x2, y2)` 像素坐标，键宽 `w = x2 - x1`，键高 `h = y2 - y1`。
  - **特殊情况（虚拟旋钮/屏幕控制槽位）**：在带音量旋钮或屏幕切换键的机型（如 `0160, 017D, 0195, 01AE, 01B2, 01B6, 01C8, 01D5, 01DA, 0260, 027D, 029B`）中，旋钮按下/旋转槽位的坐标为 **`0,0,0,0`**（例如 `0195` 中的 `K99=0,0,0,0, 0x09,0x01,0x07000025,108`）。在 `layouts.js` 中，这类条目被标记为 `visible: false, isEncoder: true`，并单独汇总至 `layout.virtualControls`，避免在 SVG 键盘画布左上角 `(0,0)` 渲染出零尺寸幽灵节点。
- **`type, code1, code2`**：该按键在**默认层**的出厂功能三元组（详见 3.5 节）。
- **核心重点：区分 `slotIndex` 与 `matrixIndex`（双索引机制）**：

| 索引名称 | 取值来源 | 在 `0108` (Kzzi-K68) 上的范围 | 用途说明 |
| :--- | :--- | :--- | :--- |
| **`slotIndex`** | `[KEY]` 中的出现顺序 `kNum - 1`（`K1 -> 0`, `K2 -> 1`, ..., `K67 -> 66`） | `0 .. 66`（共 67 个连续槽位） | **本地 `.dct` 配置文件 (`pro.dct`) 的记录下标**！`pro.dct` 从偏移 `0x0038` 开始，每层固定预留 `132` 个槽位 × `16` 字节 = `0x840` (2,112) 字节，按 `slotIndex` 顺序连续存放。 |
| **`matrixIndex`** | `[KEY]` 第 8 列整数 | `1 .. 95`（非连续，列主序 `col * 6 + row`） | **硬件物理扫描矩阵偏移 & 单键自定义 RGB 灯珠缓冲区下标**！例如 K68 第 1 列（Esc/Tab/Caps/LShift/LCtrl）的 `matrixIndex` 为 `1, 2, 3, 4, 5`；第 2 列（1/Q/A/Z/LWin）为 `7, 8, 9, 10, 11`（因 K68 无 F 区第 0 行，每列步进 6）。向键盘发送改键报文与单键灯光颜色数组时，必须写入 `matrixIndex` 对应的偏移位置！ |

---

### 3.5 `[FN1]` / `[FN2]` 默认层与动作三元组 `[type, code1, code2]` 编码规范

`[FN1]` 与 `[FN2]` 节采用 `K<kNum> = type, code1, code2` 三列格式，定义按下 `Fn`（或 Mac 模式 / `Fn2`）时各按键的板载默认功能。未在 `[FN1]`/`[FN2]` 中列出的键位默认无绑定或透传。

全项目统一使用 `[type, code1, code2]` 动作三元组（对应 `keyActionsCatalog.js` 中的 `kzziTuple`）：

| 功能类别 | `type` | `code1` | `code2` (32位无符号整数) | 示例与说明 |
| :--- | :--- | :--- | :--- | :--- |
| **禁用按键** | `0x00` | `0x00` | `0x00000000` | `tc_key_off` 禁用该按键输出 |
| **鼠标按键与滚轮** | `0x01` | 鼠标子码 (`0x11..0x19`) | `0x00000000` | 经 `DeviceDriver.exe @ 0x410fc4 / 0x42021c` 核实：<br>• `0x11`=左键 (`01 01 01 00`), `0x13`=右键 (`01 02 01 00`), `0x12`=中键 (`01 03 01 00`)<br>• `0x14`=前进 (`01 05 01 00`), `0x15`=后退 (`01 04 01 00`)<br>• `0x16`=双击 (`01 01 02 32`), `0x17`=三连击 (`01 01 03 32`)<br>• `0x18`=向上滚 (`01 08 00 00`), `0x19`=向下滚 (`01 09 00 00`) |
| **标准单键 & 层切换** | `0x02` | Windows `VK_*` 或扩展码 | `0x00000000` | • `0x1B`=Esc, `0x31`='1', `0x41`='A', `0x70..0x7B`=F1..F12<br>• `0xA0/0xA1`=LShift/RShift, `0xA2/0xA3`=LCtrl/RCtrl, `0xA4/0xA5`=LAlt/RAlt, `0x5B`=LWin<br>• **KZZI 专属扩展 VK**：`0xFA`=`Fn(FN1)`, `0xFB`=`FN2`, `0xFD`=`小键盘Enter`, `0xE2`=`ISO \| (<>)`, `0x99`=`计算器键` |
| **组合快捷键 (Combo / Windows 办公)** | `0x09` | `0x01` | `(modMask << 16) \| hidUsage` | 高 16 位为 HID 修饰键掩码（`0x01`=LCtrl, `0x02`=LShift, `0x04`=LAlt, `0x08`=LWin, `0x10`=RCtrl, `0x20`=RShift, `0x40`=RAlt, `0x80`=RWin），低 16 位为 **USB HID Usage ID**（注意此处是 HID Usage 而非 VK！）。<br>• 示例：`[0x09, 0x01, 0x00080007]` = `LWin(0x08) + D(HID 0x07)` 即 **显示桌面 `Win+D`**！ |
| **多媒体与浏览器 (Consumer)** | `0x09` | `0x01` | `0x0200XXXX` | 低 16 位为标准 16-bit HID Consumer Page (`0x0C`) Usage ID：<br>• `0x020000CD`=播放/暂停, `0x020000B7`=停止, `0x020000B6`=上一曲, `0x020000B5`=下一曲<br>• `0x020000E9`=音量+, `0x020000EA`=音量-, `0x020000E2`=静音<br>• `0x0200006F`=屏幕亮度+, `0x02000070`=屏幕亮度-<br>• `0x02000194`=我的电脑, `0x02000223`=浏览器主页, `0x0200018A`=邮件, `0x02000192`=计算器, `0x02000183`=播放器 |
| **板载系统 / 无线通道控制** | `0x09` | `0x01` | `0x0700XXXX` | • `0x07000000`=WASD与方向键互换 (`SWAD`)<br>• `0x07000001`=锁 Win 键, `0x07000004`=长按恢复出厂设置<br>• `0x07000005 / 06 / 07`=蓝牙通道 BT1 / BT2 / BT3<br>• `0x07000008`=2.4G 无线模式, `0x07000009`=USB 有线模式<br>• `0x07000020`=切换 Windows 布局 (`Fn+A`), `0x07000021`=切换 Mac 布局 (`Fn+S`)<br>• `0x07000022 / 23`=侧灯模式/颜色, `0x07000024`=电量查询 (`Fn+Enter`), `0x07000025`=Logo灯/旋钮模式 |
| **板载 RGB 灯光控制** | `0x09` | `0x01` | `0x08XXXXXX` | 经 `DeviceDriver.exe @ 0x4e28b..0x4e47a` 核实：<br>• `0x08000100`=灯效+, `0x08000200`=灯效-, `0x08000000`=灯效循环 (`Fn+\`)<br>• `0x08020100`=颜色+, `0x08020200`=颜色-, `0x08020000`=颜色循环 (`Fn+,`)<br>• `0x08030100`=亮度+ (`Fn+↑`), `0x08030200`=亮度- (`Fn+↓`), `0x08030000`=亮度循环<br>• `0x08040100`=速度+ (`Fn+→`), `0x08040200`=速度- (`Fn+←`), `0x08040000`=速度循环<br>• `0x08070000`=单键灯光录制, `0x08FF0000`=背光总开关 |
| **宏触发** | `0x0A` | 循环模式 (`1..3`) | 宏编号 (`0..N`) | 循环模式：`1`=循环指定次数, `2`=循环直到松开按键, `3`=循环直到任意键按下 |
| **打开指定网址** | `0x0B` | `0x00` | `0x0000000A` | `RK_WWW` 快捷键（如 `029B` i98） |

---

### 3.6 多语言与灯效字典 (`Text/*/text.xml` & `Dev/*/led.xml`)

原厂将通用 UI 词条放在 `Text\sc\text.xml` 与 `Text\en\text.xml`，而将不同固件代数的灯效名称表放在 `Dev\sc\led.xml` 与 `Dev\en\led.xml`：

- **`Fw=1` 与 `Fw=2` 机型（包括 `0108` KZZI K68）使用 `tc_eft1..19`（共 19 项）**：
  1. 常亮模式 (`Fixed_on`) | 2. 呼吸模式 (`Respire`) | 3. 梦幻彩虹 (`Rainbow`) | 4. 一触即发 (`Flash_away`) | 5. 雨中漫步 (`Raindrops`) | 6. 彩虹轮盘 (`Rainbow_wheel`) | 7. 涟漪扩散 (`Ripples_shining`) | 8. 繁星点点 (`Stars_twinkle`) | 9. 踏雪无痕 (`Shadow_disappear`) | 10. 川流不息 (`Retro_snake`, 默认) | 11. 随波逐流 (`Neon_stream`) | 12. 如影随形 (`Reaction`) | 13. 正弦光波 (`Sine_wave`) | 14. 左右扫描 (`Retinue scanning`) | 15. 旋转风车 (`Rotating windmill`) | 16. 七彩瀑布 (`Colorful waterfall`) | 17. 花开富贵 (`Blossoming`) | 18. 自定义模式 (`Self-define`, `GaoshouIndex=17`) | 19. 关闭 (`OFF`)。
- **`Fw=0` 早期机型（`0049..00C6`）使用 `tc_led_mode1..21`（共 21 项）**：
  1. 随波逐流 | 2. 涟漪扩散 | 3. 旋转风车 | 4. 正弦光波 | 5. 彩虹轮盘 | 6. 繁星点点 | 7. 层层堆叠 | 8. 花开富贵 | 9. 跑马 | 10. 旋转风暴 | 11. 蛇形跑马 | 12. 川流不息 | 13. 斜拉变换 | 14. 自定义 (`GaoshouIndex=13`) | 15. 流光溢彩 | 16. 流光 | 17. 常亮 | 18. 呼吸 | 19. 霓虹 | 20. 踏雪无痕 | 21. 一触即发。

`scripts/extract_devices.py` 已在生成每台设备的 `device.lighting.modes` 时，根据 `fwType`、`GaoshouIndex`、`LedMask` 和 `LedOpt*` 将对应灯效名与能力开关预解析完毕，前端直接遍历 `device.lighting.modes.filter(m => !m.hidden)` 即可精准渲染。

---

## 4. 有线与 2.4G / 蓝牙无线识别机制

新增三模键盘时，理解有线与无线的设备匹配差异至关重要（详见 [`docs/PROTOCOL.md`](./PROTOCOL.md)）：

1. **USB 有线连接**：
   - 键盘直接暴露 `VID=0x258A` 与该机型独有的 `PID`（如 K68 为 `0x0108`，K75Pro 为 `0x0149`）。
   - WebHID 通过 `getDeviceByPid(hidDevice.productId)` 即可一步匹配到 `DEVICES` 中的元数据与布局。
2. **2.4G 无线接收器 / 蓝牙连接**：
   - 绝大多数 `Fw=1/2` 三模键盘**共用相同的无线接收器 USB VID:PID**（`DeviceDriver.exe` `IsWirelessVIDPID @ 0x447ea0`）：
     - `0x3554 : 0xFA09` — KZZI 通用 2.4G 无线接收器（如用户机器上的 K68 2.4G 接收器）
     - `0x3554 : 0xFA07` — KZZI 蓝牙 BLE 接口
     - `0x05AC : 0x024F` — 蓝牙 Apple 兼容模式接口
     - `0x258A : 0x0030 / 0x0148 / 0x0150 / 0x01BB` — 中颖方案 2.4G 接收器
     - `0x258A : 0x0233` — `024D` (K75V2Pro) 专属 2.4G 接收器
   - 上述无线 VID/PID 已全部内置于 `src/data/devices.js` 的 `WIRELESS_VID_PIDS` 与 `WEBHID_FILTERS` 中。
   - 连接建立后，协议层在 `UsagePage=0xFF02, Usage=0x0002` 接口上通过 20 字节 Report `0x13` 发送在线检测（`cmd=0x07`）及设备标识读取（`cmd=0x05, offset=6`），将返回的 6 字节传入 `getDeviceByPsd(psdBytes)`，即可自动定位到对应的键盘型号！因此**新增任何 `Fw=1/2` 键盘时，务必在 `psd` 字段准确填写 `KB.ini` 中的 6 字节 `Psd` 数组**。

---

## 5. 新增机型自检清单

在提交新增键盘配置前，请逐项核对：

- [ ] **PID 与 `Psd` 唯一性**：`id` 为 4 位大写十六进制（如 `"0149"`），`Fw=1/2` 机型已准确填写 6 字节十六进制 `psd` 数组。
- [ ] **RGB 通道字节序**：核对 `KB.ini` 的 `RGBIndex=`（未写则为 `[0,1,2]` RGB；写 `1,0,2` 则必须填 `[1,0,2]` GRB），确保单键自定义涂色红绿不反色。
- [ ] **双索引无误**：`keys` 数组严格按 `K1..Kn` 顺序排列（`slotIndex` 为 `0..N-1`），且每个键的 `matrixIndex` 与 `KB.ini` 第 8 列完全一致。
- [ ] **零重叠与特殊键处理**：所有 `visible: true` 按键的 `w > 0, h > 0` 且互不重叠；`0,0,0,0` 旋钮虚拟槽位已标记 `visible: false, isEncoder: true`；ISO 回车键已附带 `shape: "iso-enter"` 与 `polygon` 顶点。
- [ ] **ES Module 语法校验**：运行 `node --input-type=module -e "import * as d from './src/data/index.js'; console.log(d.DEVICES.map(x => x.id));"` 无报错，并在浏览器 `http://localhost:8765` 中检查键帽排布、层切换与协议调试台报文。

---

## 6. 附录：`Cfg.ini` 全部 55 款 KZZI 键盘硬件参数速查表

下表由脚本直接从原厂 `Cfg.ini` 与 55 个 `Dev/<PID>/KB.ini` 提取校验，供后续按需扩展任意 KZZI 型号时直接查阅（所有机型有线 `VID` 均为 `0x258A`）：

| # | PID | 型号名称 (`Cfg.ini`) | 配列 | 可见键数 (总槽位) | `matrixIndex` 范围 | `KbLayout` | 固件代数 | `Psd` (6字节十六进制无线ID) | `RGBIndex` 字节序 | 特殊硬件特性 / 掩码 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | `0x0049` | KZZI-G68 Keyboard | 65% | 68 (68) | `1..95` | `KbLayout=2` | `Fw=0` | `-` | `RGB` | 标准 |
| 2 | `0x0055` | KZZI-61 Keyboard | 60% | 61 (61) | `1..83` | `KbLayout=9` | `Fw=0` | `-` | `GRB` | 标准 |
| 3 | `0x0056` | KZZI-100RGB Keyboard | 100% | 100 (100) | `0..112` | `KbLayout=7` | `Fw=0` | `-` | `RGB` | 标准 |
| 4 | `0x0059` | KZZI-84RGB Keyboard | 75% | 84 (84) | `0..95` | `KbLayout=5` | `Fw=0` | `-` | `RGB` | 标准 |
| 5 | `0x005D` | KZZI-857 Keyboard | 75% | 84 (84) | `0..95` | `KbLayout=5` | `Fw=0` | `-` | `RGB` | 标准 |
| 6 | `0x005E` | KZZI68RGB Bluetooth Dual Mode | 65% | 68 (68) | `1..95` | `KbLayout=2` | `Fw=0` | `-` | `RGB` | 标准 |
| 7 | `0x005A` | KZZI-71RGB Keyboard | 70% | 71 (71) | `1..95` | `KbLayout=4` | `Fw=0` | `-` | `RGB` | 标准 |
| 8 | `0x006F` | KZZI-68Plus Keyboard | 65% | 68 (68) | `1..95` | `KbLayout=8` | `Fw=0` | `-` | `RGB` | 标准 |
| 9 | `0x0069` | KZZI-71RGB Wireless | 70% | 71 (71) | `1..95` | `KbLayout=4` | `Fw=0` | `-` | `RGB` | 标准 |
| 10 | `0x004A` | KZZI-61RGB Wired Keyboard | 60% | 61 (61) | `1..83` | `KbLayout=9` | `Fw=0` | `-` | `GRB` | 标准 |
| 11 | `0x004B` | KZZI-100RGB Wireless Keyboard | 100% | 100 (100) | `0..112` | `KbLayout=7` | `Fw=0` | `-` | `RGB` | 标准 |
| 12 | `0x004D` | KZZI-71RGB Wired Keyboard | 70% | 71 (71) | `1..95` | `KbLayout=4` | `Fw=0` | `-` | `RGB` | 标准 |
| 13 | `0x004C` | KZZI-87RGB Keyboard | 80% | 87 (87) | `0..101` | `KbLayout=1` | `Fw=0` | `-` | `RGB` | 标准 |
| 14 | `0x005B` | KZZI-987RGB | 80% | 87 (87) | `0..101` | `KbLayout=1` | `Fw=0` | `-` | `RGB` | 标准 |
| 15 | `0x0068` | KZZI-987RGB Wired Keyboard | 80% | 87 (87) | `0..101` | `KbLayout=1` | `Fw=0` | `-` | `RGB` | 标准 |
| 16 | `0x0065` | KZZI-61RGB ISO Return Keyboard | 60% | 62 (62) | `1..83` | `KbLayout=10` | `Fw=0` | `-` | `GRB` | ISO回车 |
| 17 | `0x005C` | KZZI-G68RGB-UK Keyboard | 65% | 69 (69) | `1..95` | `KbLayout=3` | `Fw=0` | `-` | `RGB` | ISO回车 |
| 18 | `0x0064` | KZZI-68RGB Wired Keyboard | 65% | 68 (68) | `1..95` | `KbLayout=2` | `Fw=0` | `-` | `RGB` | 标准 |
| 19 | `0x0075` | KZZI-G68RGB ISO Return Keyboard | 65% | 69 (69) | `1..95` | `KbLayout=3` | `Fw=0` | `-` | `RGB` | ISO回车 |
| 20 | `0x007A` | KZZI-61 RGB Bluetooth Dual Mode | 60% | 61 (61) | `1..83` | `KbLayout=9` | `Fw=0` | `-` | `RGB` | 标准 |
| 21 | `0x0067` | KZZI-100PRO Keyboard | 100% | 100 (100) | `0..112` | `KbLayout=7` | `Fw=0` | `-` | `RGB` | 标准 |
| 22 | `0x0070` | KZZI-K980 RGB Keyboard | 98% | 98 (98) | `0..112` | `KbLayout=6` | `Fw=0` | `-` | `RGB` | 标准 |
| 23 | `0x00A2` | KZZI-68RGB Wired Keyboard | 65% | 68 (68) | `1..95` | `KbLayout=2` | `Fw=0` | `-` | `RGB` | 标准 |
| 24 | `0x004F` | KZZI-G87RGB Wired Keyboard | 80% | 87 (87) | `0..101` | `KbLayout=1` | `Fw=0` | `-` | `RGB` | 标准 |
| 25 | `0x007C` | KZZI-87T RGBWired Keyboard | 65% | 68 (68) | `1..95` | `KbLayout=2` | `Fw=0` | `-` | `RGB` | 标准 |
| 26 | `0x007D` | KZZI-G87RGB Wired Keyboard | 80% | 87 (87) | `0..101` | `KbLayout=1` | `Fw=0` | `-` | `RGB` | 标准 |
| 27 | `0x0089` | KZZI-96 RGB Keyboard | 98% | 96 (96) | `0..112` | `KbLayout=6` | `Fw=0` | `-` | `RGB` | 标准 |
| 28 | `0x0078` | KZZI-87 Keyboard | 80% | 87 (87) | `0..101` | `KbLayout=1` | `Fw=0` | `-` | `RGB` | 标准 |
| 29 | `0x008C` | KZZI-61RGB ISO ReturnWired | 60% | 62 (62) | `1..83` | `KbLayout=10` | `Fw=0` | `-` | `GRB` | ISO回车 |
| 30 | `0x0079` | KZZI-68Pro Keyboard | 65% | 68 (68) | `1..95` | `KbLayout=2` | `Fw=0` | `-` | `RGB` | 标准 |
| 31 | `0x00AA` | KZZI-100RGB Keyboard | 100% | 100 (100) | `0..112` | `KbLayout=7` | `Fw=0` | `-` | `RGB` | 标准 |
| 32 | `0x00C6` | KZZI-K61 RGB Keyboard | 60% | 61 (61) | `1..83` | `KbLayout=9` | `Fw=0` | `-` | `RGB` | 标准 |
| 33 | `0x00CF` | Kzzi-K75 RGB | 75% | 82 (82) | `0..95` | `KbLayout=5` | `Fw=1` | `02,00,00,00,00,36` | `GRB` | 标准 |
| 34 | `0x0112` | Kzzi-K75 RGB key | 75% | 82 (82) | `0..95` | `KbLayout=5` | `Fw=1` | `02,00,00,00,00,37` | `GRB` | LedMask=0x2000 |
| 35 | `0x0108` | Kzzi-K68 | 65% | 67 (67) | `1..95` | `KbLayout=22` | `Fw=1` | `03,00,00,00,00,02` | `GRB` | **默认已内置** |
| 36 | `0x0114` | Kzzi-K84 | 75% | 84 (84) | `0..95` | `KbLayout=23` | `Fw=1` | `03,00,00,00,00,04` | `RGB` | 标准 |
| 37 | `0x0149` | Kzzi-K75Pro | 75% | 82 (82) | `0..95` | `KbLayout=5` | `Fw=1` | `03,00,00,00,00,67` | `GRB` | LedMask=0x2000 |
| 38 | `0x0160` | Kzzi-Z98 | 98% | 94 (96) | `0..112` | `KbLayout=1` | `Fw=1` | `06,00,00,00,00,01` | `RGB` | 旋钮/虚拟槽(2) / 屏幕(160x80) |
| 39 | `0x0186` | Kzzi-K68Pro | 65% | 67 (67) | `1..95` | `KbLayout=22` | `Fw=1` | `03,00,00,00,00,FC` | `GRB` | LayerMask=0x04 / LedMask=0x2000 |
| 40 | `0x017D` | Kzzi-K20RGB | Numpad | 19 (20) | `0..22` | `KbLayout=50` | `Fw=1` | `03,00,00,00,00,E0` | `RGB` | 旋钮/虚拟槽(1) / LedMask=0x3F000 |
| 41 | `0x01B0` | KZZI-K75RGB Lite | 75% | 82 (82) | `0..95` | `KbLayout=5` | `Fw=1` | `03,00,00,00,01,44` | `GRB` | LedMask=0x2000 |
| 42 | `0x01AE` | Kzzi-K87 | 80% | 87 (88) | `0..101` | `KbLayout=1` | `Fw=1` | `03,00,00,00,01,34` | `RGB` | 旋钮/虚拟槽(1) / LedMask=0x2000 |
| 43 | `0x01AA` | Kzzi-K75Pro | 75% | 82 (82) | `0..95` | `KbLayout=5` | `Fw=1` | `03,00,00,00,00,67` | `GRB` | LedMask=0x2000 |
| 44 | `0x0195` | Kzzi-K98 | 98% | 98 (99) | `0..112` | `KbLayout=7` | `Fw=1` | `03,00,00,00,01,0A` | `RGB` | 旋钮/虚拟槽(1) / LedMask=0x2020 |
| 45 | `0x01B6` | Kzzi-i75 RGB | 75% | 81 (82) | `0..95` | `KbLayout=22` | `Fw=1` | `03,00,00,00,01,68` | `RGB` | 旋钮/虚拟槽(1) / LedMask=0x2000 |
| 46 | `0x01C8` | Kzzi-K98Pro | 98% | 98 (101) | `0..125` | `KbLayout=7` | `Fw=2` | `0A,00,00,00,00,02` | `RGB` | 旋钮/虚拟槽(3) / LedMask=0x2100 |
| 47 | `0x01D5` | Kzzi-K87MAX | 80% | 87 (88) | `0..101` | `KbLayout=1` | `Fw=1` | `03,00,00,00,01,D7` | `RGB` | 旋钮/虚拟槽(1) / LedMask=0x2000 |
| 48 | `0x01DA` | Kzzi-K87Pro | 80% | 87 (90) | `0..125` | `KbLayout=1` | `Fw=2` | `0A,00,00,00,00,08` | `RGB` | 旋钮/虚拟槽(3) / LedMask=0x2100 |
| 49 | `0x01B2` | Kzzi-K21 | Numpad | 20 (21) | `0..28` | `KbLayout=1` | `Fw=2` | `06,00,00,00,00,1D` | `RGB` | 旋钮/虚拟槽(1) / LayerMask=0x0C / LedMask=0x3FBF8 |
| 50 | `0x024D` | Kzzi-K75V2Pro | 75% | 82 (82) | `0..95` | `KbLayout=5` | `Fw=2` | `0A,00,00,00,00,2D` | `RGB` | 专属2.4G(0x0233) / LedMask=0x2100 |
| 51 | `0x0253` | Kzzi-K75V2 | 75% | 82 (82) | `0..95` | `KbLayout=5` | `Fw=1` | `03,00,00,00,03,A2` | `GRB` | LedMask=0x2000 |
| 52 | `0x027D` | Kzzi K98V2 | 98% | 98 (99) | `0..112` | `KbLayout=7` | `Fw=1` | `03,00,00,00,03,D7` | `RGB` | 旋钮/虚拟槽(1) / LedMask=0x2020 |
| 53 | `0x0260` | Kzzi-Z75 | 75% | 82 (83) | `0..95` | `KbLayout=5` | `Fw=1` | `03,00,00,00,03,BB` | `GRB` | 旋钮/虚拟槽(1) / LedMask=0x2200 |
| 54 | `0x029B` | Kzzi-i98 | 98% | 105 (106) | `0..113` | `KbLayout=5` | `Fw=1` | `03,00,00,00,03,F3` | `GRB` | 旋钮/虚拟槽(1) / LedMask=0x2020 |
| 55 | `0x029F` | Kzzi-i20 | Numpad | 22 (22) | `0..22` | `KbLayout=1` | `Fw=1` | `03,00,00,00,03,F7` | `RGB` | LayerMask=0x0C / LedMask=0x3F000 |
