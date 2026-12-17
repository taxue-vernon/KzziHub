#!/usr/bin/env python3
"""
KZZI M HUB Web - Device Definitions, Keyboard Layouts & Localization Extractor
Reads installed KZZI RGB Keyboard desktop client configs (READ-ONLY) from:
  C:\\Program Files (x86)\\KZZI RGB Keyboard
and generates dependency-free browser ES Modules under:
  ./src/data/
"""

import argparse
import json
import os
import re
import statistics
import struct
import xml.etree.ElementTree as ET
from pathlib import Path

CLIENT_DIR = Path(r"C:\Program Files (x86)\KZZI RGB Keyboard")
PROJECT_DIR = Path(__file__).resolve().parent.parent
OUT_DIR = PROJECT_DIR / "src" / "data"

PRIMARY_USER_PID = "0108"  # User's saved keyboard in AppData\Local\KZZIRGB\0108 (Kzzi-K68)

# 8 preset palette colors extracted from DeviceDriver.exe (0x5fb0..0x5ffd COLORREF table)
PRESET_PALETTE_COLORS = [
    "#FF0000",
    "#FF8000",
    "#FFFF00",
    "#00FF00",
    "#00FFFF",
    "#0000FF",
    "#FF00FF",
    "#FFFFFF",
]

# Wireless 2.4G / Bluetooth VID:PID entries from DeviceDriver.exe IsWirelessVIDPID @ 0x447ea0
WIRELESS_VID_PIDS = [
    {"vendorId": 0x3554, "productId": 0xFA09, "transport": "2.4G", "label": "KZZI 2.4G Wireless Receiver"},
    {"vendorId": 0x3554, "productId": 0xFA07, "transport": "BT", "label": "KZZI Bluetooth BLE"},
    {"vendorId": 0x05AC, "productId": 0x024F, "transport": "BT", "label": "KZZI Bluetooth (Apple-compat)"},
    {"vendorId": 0x258A, "productId": 0x0030, "transport": "2.4G", "label": "Sino Wealth 2.4G Dongle (0030)"},
    {"vendorId": 0x258A, "productId": 0x0148, "transport": "2.4G", "label": "Sino Wealth 2.4G Dongle (0148)"},
    {"vendorId": 0x258A, "productId": 0x0150, "transport": "2.4G", "label": "Sino Wealth 2.4G Dongle (0150)"},
    {"vendorId": 0x258A, "productId": 0x01BB, "transport": "2.4G", "label": "Sino Wealth 2.4G Dongle (01BB)"},
    {"vendorId": 0x258A, "productId": 0x0233, "transport": "2.4G", "label": "KZZI K75V2Pro 2.4G Receiver (0233)"},
]


def read_text_auto(path: Path) -> str:
    """Read INI/XML text file with automatic UTF-16 / UTF-8-SIG / GB18030 detection."""
    raw = path.read_bytes()
    if raw.startswith(b"\xff\xfe") or raw.startswith(b"\xfe\xff"):
        return raw.decode("utf-16")
    # Detect UTF-16LE without BOM
    sample = raw[:60]
    if len(sample) >= 10 and sample[1::2].count(0) >= len(sample) // 4:
        return raw.decode("utf-16-le")
    for enc in ("utf-8-sig", "gb18030", "latin1"):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw.decode("latin1")


def read_png_size(path: Path):
    """Extract (width, height) from PNG header without external dependencies."""
    if not path.is_file():
        return None
    hdr = path.read_bytes()[:24]
    if len(hdr) >= 24 and hdr[:8] == b"\x89PNG\r\n\x1a\n":
        w, h = struct.unpack(">II", hdr[16:24])
        return int(w), int(h)
    return None


def parse_int_token(tok: str, force_hex: bool = False) -> int:
    """Parse integer tokens from KB.ini, handling 0x prefix, bare hex (e.g. 00080007, f3), and decimal."""
    s = tok.strip()
    if not s:
        return 0
    if force_hex:
        return int(s.lower().replace("0x", ""), 16)
    if s.lower().startswith("0x"):
        return int(s, 16)
    if any(c in "abcdefABCDEF" for c in s):
        return int(s, 16)
    # 8-digit zero-padded hex tokens without 0x (e.g. '00080007' in 029B/029F)
    if len(s) >= 6 and s.startswith("0"):
        return int(s, 16)
    return int(s, 10)


# Standard Windows Virtual-Key (VK_*) + KZZI custom VK codes -> metadata
# (label, shortLabel, subLabel, domCode, hidUsage, keyCategory)
VK_METADATA = {
    0x08: ("Backspace", "Bksp", "", "Backspace", 0x2A, "modifier"),
    0x09: ("Tab", "Tab", "", "Tab", 0x2B, "modifier"),
    0x0D: ("Enter", "Enter", "", "Enter", 0x28, "modifier"),
    0x10: ("Shift", "Shift", "", "ShiftLeft", 0xE1, "modifier"),
    0x11: ("Ctrl", "Ctrl", "", "ControlLeft", 0xE0, "modifier"),
    0x12: ("Alt", "Alt", "", "AltLeft", 0xE2, "modifier"),
    0x13: ("Pause", "Pause", "", "Pause", 0x48, "nav"),
    0x14: ("Caps", "Caps", "", "CapsLock", 0x39, "modifier"),
    0x1B: ("Esc", "Esc", "", "Escape", 0x29, "f-row"),
    0x20: ("Space", "Space", "", "Space", 0x2C, "modifier"),
    0x21: ("PgUp", "PgUp", "", "PageUp", 0x4B, "nav"),
    0x22: ("PgDn", "PgDn", "", "PageDown", 0x4E, "nav"),
    0x23: ("End", "End", "", "End", 0x4D, "nav"),
    0x24: ("Home", "Home", "", "Home", 0x4A, "nav"),
    0x25: ("←", "←", "", "ArrowLeft", 0x50, "arrow"),
    0x26: ("↑", "↑", "", "ArrowUp", 0x52, "arrow"),
    0x27: ("→", "→", "", "ArrowRight", 0x4F, "arrow"),
    0x28: ("↓", "↓", "", "ArrowDown", 0x51, "arrow"),
    0x2C: ("PrtSc", "PrtSc", "", "PrintScreen", 0x46, "nav"),
    0x2D: ("Ins", "Ins", "", "Insert", 0x49, "nav"),
    0x2E: ("Del", "Del", "", "Delete", 0x4C, "nav"),
    0x30: ("0", "0", ")", "Digit0", 0x27, "number"),
    0x31: ("1", "1", "!", "Digit1", 0x1E, "number"),
    0x32: ("2", "2", "@", "Digit2", 0x1F, "number"),
    0x33: ("3", "3", "#", "Digit3", 0x20, "number"),
    0x34: ("4", "4", "$", "Digit4", 0x21, "number"),
    0x35: ("5", "5", "%", "Digit5", 0x22, "number"),
    0x36: ("6", "6", "^", "Digit6", 0x23, "number"),
    0x37: ("7", "7", "&", "Digit7", 0x24, "number"),
    0x38: ("8", "8", "*", "Digit8", 0x25, "number"),
    0x39: ("9", "9", "(", "Digit9", 0x26, "number"),
    0x41: ("A", "A", "", "KeyA", 0x04, "alpha"),
    0x42: ("B", "B", "", "KeyB", 0x05, "alpha"),
    0x43: ("C", "C", "", "KeyC", 0x06, "alpha"),
    0x44: ("D", "D", "", "KeyD", 0x07, "alpha"),
    0x45: ("E", "E", "", "KeyE", 0x08, "alpha"),
    0x46: ("F", "F", "", "KeyF", 0x09, "alpha"),
    0x47: ("G", "G", "", "KeyG", 0x0A, "alpha"),
    0x48: ("H", "H", "", "KeyH", 0x0B, "alpha"),
    0x49: ("I", "I", "", "KeyI", 0x0C, "alpha"),
    0x4A: ("J", "J", "", "KeyJ", 0x0D, "alpha"),
    0x4B: ("K", "K", "", "KeyK", 0x0E, "alpha"),
    0x4C: ("L", "L", "", "KeyL", 0x0F, "alpha"),
    0x4D: ("M", "M", "", "KeyM", 0x10, "alpha"),
    0x4E: ("N", "N", "", "KeyN", 0x11, "alpha"),
    0x4F: ("O", "O", "", "KeyO", 0x12, "alpha"),
    0x50: ("P", "P", "", "KeyP", 0x13, "alpha"),
    0x51: ("Q", "Q", "", "KeyQ", 0x14, "alpha"),
    0x52: ("R", "R", "", "KeyR", 0x15, "alpha"),
    0x53: ("S", "S", "", "KeyS", 0x16, "alpha"),
    0x54: ("T", "T", "", "KeyT", 0x17, "alpha"),
    0x55: ("U", "U", "", "KeyU", 0x18, "alpha"),
    0x56: ("V", "V", "", "KeyV", 0x19, "alpha"),
    0x57: ("W", "W", "", "KeyW", 0x1A, "alpha"),
    0x58: ("X", "X", "", "KeyX", 0x1B, "alpha"),
    0x59: ("Y", "Y", "", "KeyY", 0x1C, "alpha"),
    0x5A: ("Z", "Z", "", "KeyZ", 0x1D, "alpha"),
    0x5B: ("Win", "Win", "", "MetaLeft", 0xE3, "modifier"),
    0x5C: ("Win", "Win", "", "MetaRight", 0xE7, "modifier"),
    0x5D: ("Menu", "Menu", "", "ContextMenu", 0x65, "modifier"),
    0x60: ("0", "0", "Ins", "Numpad0", 0x62, "numpad"),
    0x61: ("1", "1", "End", "Numpad1", 0x59, "numpad"),
    0x62: ("2", "2", "↓", "Numpad2", 0x5A, "numpad"),
    0x63: ("3", "3", "PgDn", "Numpad3", 0x5B, "numpad"),
    0x64: ("4", "4", "←", "Numpad4", 0x5C, "numpad"),
    0x65: ("5", "5", "", "Numpad5", 0x5D, "numpad"),
    0x66: ("6", "6", "→", "Numpad6", 0x5E, "numpad"),
    0x67: ("7", "7", "Home", "Numpad7", 0x5F, "numpad"),
    0x68: ("8", "8", "↑", "Numpad8", 0x60, "numpad"),
    0x69: ("9", "9", "PgUp", "Numpad9", 0x61, "numpad"),
    0x6A: ("*", "*", "", "NumpadMultiply", 0x55, "numpad"),
    0x6B: ("+", "+", "", "NumpadAdd", 0x57, "numpad"),
    0x6D: ("-", "-", "", "NumpadSubtract", 0x56, "numpad"),
    0x6E: (".", ".", "Del", "NumpadDecimal", 0x63, "numpad"),
    0x6F: ("/", "/", "", "NumpadDivide", 0x54, "numpad"),
    0x70: ("F1", "F1", "", "F1", 0x3A, "f-row"),
    0x71: ("F2", "F2", "", "F2", 0x3B, "f-row"),
    0x72: ("F3", "F3", "", "F3", 0x3C, "f-row"),
    0x73: ("F4", "F4", "", "F4", 0x3D, "f-row"),
    0x74: ("F5", "F5", "", "F5", 0x3E, "f-row"),
    0x75: ("F6", "F6", "", "F6", 0x3F, "f-row"),
    0x76: ("F7", "F7", "", "F7", 0x40, "f-row"),
    0x77: ("F8", "F8", "", "F8", 0x41, "f-row"),
    0x78: ("F9", "F9", "", "F9", 0x42, "f-row"),
    0x79: ("F10", "F10", "", "F10", 0x43, "f-row"),
    0x7A: ("F11", "F11", "", "F11", 0x44, "f-row"),
    0x7B: ("F12", "F12", "", "F12", 0x45, "f-row"),
    0x7C: ("F13", "F13", "", "F13", 0x68, "f-row"),
    0x7D: ("F14", "F14", "", "F14", 0x69, "f-row"),
    0x7E: ("F15", "F15", "", "F15", 0x6A, "f-row"),
    0x7F: ("F16", "F16", "", "F16", 0x6B, "f-row"),
    0x80: ("F17", "F17", "", "F17", 0x6C, "f-row"),
    0x81: ("F18", "F18", "", "F18", 0x6D, "f-row"),
    0x82: ("F19", "F19", "", "F19", 0x6E, "f-row"),
    0x83: ("F20", "F20", "", "F20", 0x6F, "f-row"),
    0x84: ("F21", "F21", "", "F21", 0x70, "f-row"),
    0x85: ("F22", "F22", "", "F22", 0x71, "f-row"),
    0x86: ("F23", "F23", "", "F23", 0x72, "f-row"),
    0x87: ("F24", "F24", "", "F24", 0x73, "f-row"),
    0x90: ("Num", "Num", "", "NumLock", 0x53, "numpad"),
    0x91: ("ScrLk", "ScrLk", "", "ScrollLock", 0x47, "nav"),
    0x99: ("Calc", "Calc", "", "LaunchApp2", 0xFB, "media"),
    0xA0: ("Shift", "Shift", "", "ShiftLeft", 0xE1, "modifier"),
    0xA1: ("Shift", "Shift", "", "ShiftRight", 0xE5, "modifier"),
    0xA2: ("Ctrl", "Ctrl", "", "ControlLeft", 0xE0, "modifier"),
    0xA3: ("Ctrl", "Ctrl", "", "ControlRight", 0xE4, "modifier"),
    0xA4: ("Alt", "Alt", "", "AltLeft", 0xE2, "modifier"),
    0xA5: ("Alt", "Alt", "", "AltRight", 0xE6, "modifier"),
    0xBA: (";", ";", ":", "Semicolon", 0x33, "alpha"),
    0xBB: ("=", "=", "+", "Equal", 0x2E, "number"),
    0xBC: (",", ",", "<", "Comma", 0x36, "alpha"),
    0xBD: ("-", "-", "_", "Minus", 0x2D, "number"),
    0xBE: (".", ".", ">", "Period", 0x37, "alpha"),
    0xBF: ("/", "/", "?", "Slash", 0x38, "alpha"),
    0xC0: ("`", "`", "~", "Backquote", 0x35, "number"),
    0xC1: ("/", "/", "?", "IntlRo", 0x87, "alpha"),
    0xC2: (",", ",", "", "NumpadComma", 0x85, "numpad"),
    0xC3: ("¥", "¥", "|", "IntlYen", 0x89, "alpha"),
    0xC4: ("Lang1", "Lang1", "", "Lang1", 0x90, "modifier"),
    0xC5: ("Lang2", "Lang2", "", "Lang2", 0x91, "modifier"),
    0xD7: ("Kana", "Kana", "", "KanaMode", 0x88, "modifier"),
    0xD8: ("#", "#", "~", "IntlHash", 0x32, "alpha"),
    0xDA: ("Conv", "Conv", "", "Convert", 0x8A, "modifier"),
    0xDB: ("[", "[", "{", "BracketLeft", 0x2F, "alpha"),
    0xDC: ("\\", "\\", "|", "Backslash", 0x31, "alpha"),
    0xDD: ("]", "]", "}", "BracketRight", 0x30, "alpha"),
    0xDE: ("'", "'", '"', "Quote", 0x34, "alpha"),
    0xE2: ("\\", "\\", "|", "IntlBackslash", 0x64, "alpha"),
    0xEB: ("NoConv", "NoConv", "", "NonConvert", 0x8B, "modifier"),
    0xFA: ("Fn", "Fn", "", "Fn", 0x00, "modifier"),
    0xFB: ("Fn2", "Fn2", "", "Fn2", 0x00, "modifier"),
    0xFD: ("Enter", "Enter", "", "NumpadEnter", 0x58, "numpad"),
}

EXTENDED_ACTION_BADGES = {
    (0x09, 0x01, 0x00080007): "Win+D",
    (0x09, 0x01, 0x00013887): "Win+D",
    (0x09, 0x01, 0x0200006F): "Scr+",
    (0x09, 0x01, 0x02000070): "Scr-",
    (0x09, 0x01, 0x020000B5): "Next",
    (0x09, 0x01, 0x020000B6): "Prev",
    (0x09, 0x01, 0x020000B7): "Stop",
    (0x09, 0x01, 0x020000CD): "Play",
    (0x09, 0x01, 0x020000E2): "Mute",
    (0x09, 0x01, 0x020000E9): "Vol+",
    (0x09, 0x01, 0x020000EA): "Vol-",
    (0x09, 0x01, 0x02000183): "Media",
    (0x09, 0x01, 0x0200018A): "Mail",
    (0x09, 0x01, 0x02000192): "Calc",
    (0x09, 0x01, 0x02000194): "MyPC",
    (0x09, 0x01, 0x02000221): "Search",
    (0x09, 0x01, 0x02000223): "Home",
    (0x09, 0x01, 0x02000224): "Back",
    (0x09, 0x01, 0x02000225): "Fwd",
    (0x09, 0x01, 0x02000226): "Stop",
    (0x09, 0x01, 0x02000227): "Refresh",
    (0x09, 0x01, 0x0200022A): "Fav",
    (0x09, 0x01, 0x07000000): "SWAD",
    (0x09, 0x01, 0x07000001): "WinLk",
    (0x09, 0x01, 0x07000004): "Reset",
    (0x09, 0x01, 0x07000005): "BT1",
    (0x09, 0x01, 0x07000006): "BT2",
    (0x09, 0x01, 0x07000007): "BT3",
    (0x09, 0x01, 0x07000008): "2.4G",
    (0x09, 0x01, 0x07000009): "USB",
    (0x09, 0x01, 0x0700000A): "Bat",
    (0x09, 0x01, 0x0700000B): "Scr←",
    (0x09, 0x01, 0x0700000C): "Scr→",
    (0x09, 0x01, 0x0700000E): "Win",
    (0x09, 0x01, 0x0700000F): "Mac",
    (0x09, 0x01, 0x07000010): "Light",
    (0x09, 0x01, 0x07000011): "Knob",
    (0x09, 0x01, 0x07000012): "SideLED",
    (0x09, 0x01, 0x07000013): "LogoLED",
    (0x09, 0x01, 0x07000020): "Win",
    (0x09, 0x01, 0x07000021): "Mac",
    (0x09, 0x01, 0x07000022): "SideLED",
    (0x09, 0x01, 0x07000023): "SideClr",
    (0x09, 0x01, 0x07000024): "Bat",
    (0x09, 0x01, 0x07000025): "Num/F",
    (0x09, 0x01, 0x07000026): "Mute",
    (0x09, 0x01, 0x07000030): "LED",
    (0x09, 0x01, 0x08000000): "LED",
    (0x09, 0x01, 0x08000001): "SideLED",
    (0x09, 0x01, 0x08000100): "LED+",
    (0x09, 0x01, 0x08000200): "LED-",
    (0x09, 0x01, 0x08020000): "Color",
    (0x09, 0x01, 0x08020100): "Clr+",
    (0x09, 0x01, 0x08020200): "Clr-",
    (0x09, 0x01, 0x08030000): "Bri",
    (0x09, 0x01, 0x08030100): "Bri+",
    (0x09, 0x01, 0x08030101): "SBri+",
    (0x09, 0x01, 0x08030200): "Bri-",
    (0x09, 0x01, 0x08030201): "SBri-",
    (0x09, 0x01, 0x08040000): "Spd",
    (0x09, 0x01, 0x08040100): "Spd+",
    (0x09, 0x01, 0x08040200): "Spd-",
    (0x09, 0x01, 0x08070000): "RecLED",
    (0x09, 0x01, 0x08091000): "Game2",
    (0x09, 0x01, 0x08091100): "Game3",
    (0x09, 0x01, 0x08091300): "Game1",
    (0x09, 0x01, 0x08092000): "LED1",
    (0x09, 0x01, 0x08092100): "LED2",
    (0x09, 0x01, 0x08092200): "LED3",
    (0x09, 0x01, 0x08FF0000): "LEDOff",
    (0x09, 0x01, 0x0B000000): "Knob",
    (0x09, 0x01, 0xB0000000): "Knob",
    (0x0B, 0x00, 0x0000000A): "WWW",
}


def badge_for_action(act_tuple) -> str:
    if not act_tuple:
        return ""
    t, c1, c2 = act_tuple["type"], act_tuple["code1"], act_tuple["code2"]
    if t == 0x02 and c2 == 0:
        meta = VK_METADATA.get(c1)
        if meta:
            lbl, short_lbl, sub_lbl, *_ = meta
            if c1 == 0xC0:
                return "`~"
            return short_lbl or lbl
        return f"0x{c1:02X}"
    badge = EXTENDED_ACTION_BADGES.get((t, c1, c2))
    if badge:
        return badge
    return ""


def parse_cfg_ini(cfg_path: Path):
    txt = read_text_auto(cfg_path)
    vid = 0x258A
    pid_order = []
    dev_entries = []
    for line in txt.splitlines():
        s = line.split(";", 1)[0].strip()
        if not s or "=" not in s:
            continue
        k, v = [x.strip() for x in s.split("=", 1)]
        if k == "VID":
            vid = int(v, 16)
        elif k == "PID":
            pid_order = [p.strip().upper().zfill(4) for p in v.split(",") if p.strip()]
        elif k.startswith("DevName"):
            idx = int(k[7:])
            pid_str, name = [x.strip() for x in v.split(",", 1)]
            dev_entries.append((idx, pid_str.upper().zfill(4), name))
    dev_entries.sort(key=lambda x: x[0])
    return vid, pid_order, dev_entries


def parse_xml_dict(xml_path: Path) -> dict:
    txt = read_text_auto(xml_path)
    root = ET.fromstring(txt)
    cfg = root.find("config")
    out = {}
    if cfg is not None:
        for el in cfg:
            # Normalize full-width or trailing whitespace cleanly while preserving exact wording
            out[el.tag] = (el.text or "").strip()
    return out


def classify_form_factor(name: str, visible_key_count: int) -> str:
    up = name.upper()
    if visible_key_count <= 26 or any(tag in up for tag in ("K20", "I20", "K21")):
        return "Numpad"
    if visible_key_count <= 63 or "61" in up:
        return "60%"
    if visible_key_count <= 70 or "68" in up:
        return "65%"
    if visible_key_count <= 73 or "71" in up:
        return "70%"
    if visible_key_count <= 85 or any(tag in up for tag in ("75", "84", "857")):
        return "75%"
    if visible_key_count <= 91 or "87" in up or "987" in up:
        return "80%"
    if visible_key_count <= 99 or "96" in up or "98" in up:
        return "98%"
    return "100%"


def normalize_row_geometry(keys, unrect_matrix_idx=None):
    """
    Clean +/-2px hand-traced vertical jitter on keys belonging to the exact same horizontal row
    while strictly preserving half-row arrow offsets (e.g. 13px offset on Kzzi-K68) and zero overlaps.
    """
    vis_indices = [
        i
        for i, k in enumerate(keys)
        if k["visible"]
        and k["shape"] == "rect"
        and k["matrixIndex"] != unrect_matrix_idx
        and k["h"] >= 20
    ]
    # Cluster keys whose top y is within 2px AND height is within 2px
    used = set()
    clusters = []
    for idx in sorted(vis_indices, key=lambda i: keys[i]["y"]):
        if idx in used:
            continue
        base_y = keys[idx]["y"]
        base_h = keys[idx]["h"]
        grp = [idx]
        used.add(idx)
        for j in vis_indices:
            if j in used:
                continue
            if abs(keys[j]["y"] - base_y) <= 2 and abs(keys[j]["h"] - base_h) <= 2:
                grp.append(j)
                used.add(j)
        if len(grp) >= 2:
            clusters.append(grp)

    # Tentatively snap y and h to integer median
    saved = {i: (keys[i]["y"], keys[i]["h"]) for i in vis_indices}
    for grp in clusters:
        med_y = int(round(statistics.median(keys[i]["y"] for i in grp)))
        med_h = int(round(statistics.median(keys[i]["h"] for i in grp)))
        for i in grp:
            keys[i]["y"] = med_y
            keys[i]["h"] = med_h

    # Verify zero overlaps introduced
    vis_all = [k for k in keys if k["visible"]]
    for a_i in range(len(vis_all)):
        for b_i in range(a_i + 1, len(vis_all)):
            a, b = vis_all[a_i], vis_all[b_i]
            ox = min(a["x"] + a["w"], b["x"] + b["w"]) - max(a["x"], b["x"])
            oy = min(a["y"] + a["h"], b["y"] + b["h"]) - max(a["y"], b["y"])
            if ox > 2 and oy > 2:
                # Revert all on any overlap
                for i, (orig_y, orig_h) in saved.items():
                    keys[i]["y"] = orig_y
                    keys[i]["h"] = orig_h
                return


def parse_kb_ini(
    pid_hex: str,
    dev_index: int,
    dev_name: str,
    vid: int,
    dev_dir_map: dict,
    led_sc: dict,
    led_en: dict,
):
    folder_name = dev_dir_map[pid_hex]
    folder_path = CLIENT_DIR / "Dev" / folder_name
    kb_path = folder_path / "KB.ini"
    txt = read_text_auto(kb_path)

    opt_raw = {}
    led_opts = {}
    gaoshou_keys = {}
    key_entries = []
    fn1_map = {}
    fn2_map = {}

    section = None
    pending_comment = ""

    for raw_line in txt.splitlines():
        stripped = raw_line.strip()
        if not stripped:
            continue
        if stripped.startswith(";"):
            pending_comment = stripped[1:].strip()
            continue
        # Strip inline comment
        if ";" in stripped:
            stripped = stripped.split(";", 1)[0].strip()
        if not stripped:
            continue
        if stripped.startswith("[") and stripped.endswith("]"):
            section = stripped.upper()
            pending_comment = ""
            continue
        if "=" not in stripped:
            continue

        k, v = [x.strip() for x in stripped.split("=", 1)]
        if section == "[OPT]":
            opt_raw[k] = v
            if k.startswith("LedOpt") and k[6:].isdigit():
                idx = int(k[6:])
                led_opts[idx] = [parse_int_token(x) for x in v.split(",") if x.strip() != ""]
            elif k.startswith("GaoshouKey") and k[10:].isdigit():
                g_idx = int(k[10:])
                gaoshou_keys[g_idx] = [parse_int_token(x, force_hex=True) for x in v.split(",") if x.strip() != ""]
        elif section == "[KEY]" and k.upper().startswith("K"):
            k_num = int(k[1:])
            parts = [x.strip() for x in v.split(",") if x.strip() != ""]
            x1, y1, x2, y2 = [int(parts[i]) for i in range(4)]
            act_t = parse_int_token(parts[4])
            act_c1 = parse_int_token(parts[5])
            act_c2 = parse_int_token(parts[6])
            matrix_idx = parse_int_token(parts[7])
            key_entries.append(
                {
                    "kId": f"K{k_num}",
                    "kNum": k_num,
                    "comment": pending_comment,
                    "rawRect": [x1, y1, x2, y2],
                    "action": {"type": act_t, "code1": act_c1, "code2": act_c2},
                    "matrixIndex": matrix_idx,
                }
            )
            pending_comment = ""
        elif section == "[FN1]" and k.upper().startswith("K"):
            k_id = f"K{int(k[1:])}"
            parts = [x.strip() for x in v.split(",") if x.strip() != ""]
            fn1_map[k_id] = {
                "type": parse_int_token(parts[0]),
                "code1": parse_int_token(parts[1]),
                "code2": parse_int_token(parts[2]),
            }
            pending_comment = ""
        elif section == "[FN2]" and k.upper().startswith("K"):
            k_id = f"K{int(k[1:])}"
            parts = [x.strip() for x in v.split(",") if x.strip() != ""]
            fn2_map[k_id] = {
                "type": parse_int_token(parts[0]),
                "code1": parse_int_token(parts[1]),
                "code2": parse_int_token(parts[2]),
            }
            pending_comment = ""

    # Board image dimensions (either own kbled.png or KbImgUse reference)
    board_size = read_png_size(folder_path / "kbled.png")
    img_use_pid = None
    if "KbImgUse" in opt_raw:
        img_use_pid = opt_raw["KbImgUse"].lower().replace("0x", "").upper().zfill(4)
    if board_size is None and img_use_pid and img_use_pid in dev_dir_map:
        board_size = read_png_size(CLIENT_DIR / "Dev" / dev_dir_map[img_use_pid] / "kbled.png")

    # Parse UnRectKey polygon (ISO Enter key on 005C, 0065, 0075, 008C)
    unrect_matrix_idx = None
    unrect_polygon = None
    if "UnRectKey" in opt_raw:
        ur_vals = [int(x.strip()) for x in opt_raw["UnRectKey"].split(",") if x.strip()]
        if len(ur_vals) >= 7:
            unrect_matrix_idx = ur_vals[0]
            coords = ur_vals[1:]
            unrect_polygon = [[coords[i], coords[i + 1]] for i in range(0, len(coords) - 1, 2)]

    # Compute median 1u key width/height from visible standard letter/number keys
    std_widths = []
    std_heights = []
    for ke in key_entries:
        x1, y1, x2, y2 = ke["rawRect"]
        w, h = x2 - x1, y2 - y1
        if w > 10 and h > 10:
            t, c1 = ke["action"]["type"], ke["action"]["code1"]
            if t == 2 and ((0x30 <= c1 <= 0x39) or (0x41 <= c1 <= 0x5A) or (0x61 <= c1 <= 0x69)):
                if w < 60:
                    std_widths.append(w)
                    std_heights.append(h)
    if not std_widths:
        for ke in key_entries:
            x1, y1, x2, y2 = ke["rawRect"]
            if x2 - x1 > 10 and y2 - y1 > 10:
                std_widths.append(x2 - x1)
                std_heights.append(y2 - y1)

    unit_w = float(statistics.median(std_widths)) if std_widths else 40.0
    unit_h = float(statistics.median(std_heights)) if std_heights else 40.0

    # Build KeyDef objects in exact slotIndex 0..N-1 order
    keys_out = []
    for slot_idx, ke in enumerate(key_entries):
        x1, y1, x2, y2 = ke["rawRect"]
        w = max(0, x2 - x1)
        h = max(0, y2 - y1)
        visible = w > 4 and h > 4
        act = ke["action"]
        t, c1, c2 = act["type"], act["code1"], act["code2"]
        comment = ke["comment"]

        vk_code = c1 if (t == 0x02 and c2 == 0) else 0
        meta = VK_METADATA.get(vk_code)

        if meta:
            full_label, short_label, sub_label, dom_code, hid_usage, category = meta
            # Differentiate left vs right modifier fullName while keeping crisp M HUB keycap label
            if vk_code == 0xA0:
                full_name = "LShift"
            elif vk_code == 0xA1:
                full_name = "RShift"
            elif vk_code == 0xA2:
                full_name = "LCtrl"
            elif vk_code == 0xA3:
                full_name = "RCtrl"
            elif vk_code == 0xA4:
                full_name = "LAlt"
            elif vk_code == 0xA5:
                full_name = "RAlt"
            else:
                full_name = full_label

            # Use short label on narrow 1u keys (e.g. 1u Backspace on K20/i20 numpads!)
            uw_est = (w / unit_w) if unit_w > 0 else 1.0
            if vk_code == 0x08 and visible and uw_est < 1.35:
                display_label = "Bksp"
            elif vk_code in (0xA2, 0xA3, 0xA4, 0xA5, 0x5B, 0x5D) and visible and uw_est < 0.9:
                display_label = short_label
            else:
                display_label = full_label
        else:
            # Extended default key (top media/Win+D pill button, WWW key, or virtual rotary encoder)
            badge = EXTENDED_ACTION_BADGES.get((t, c1, c2), comment or ke["kId"])
            c_low = comment.lower()
            if "volumd" in c_low:
                display_label, short_label = "Vol-", "🔉"
                category = "knob" if not visible else "media"
            elif "volumi" in c_low:
                display_label, short_label = "Vol+", "🔊"
                category = "knob" if not visible else "media"
            elif "wheel" in c_low:
                display_label, short_label = "Knob", "Knob"
                category = "knob"
            elif "mute" in c_low:
                display_label, short_label = "Mute", "🔇"
                category = "knob" if not visible else "media"
            elif "prevtr" in c_low:
                display_label, short_label = "⏮", "⏮"
                category = "media"
            elif "playpause" in c_low:
                display_label, short_label = "⏯", "⏯"
                category = "media"
            elif "nexttr" in c_low:
                display_label, short_label = "⏭", "⏭"
                category = "media"
            elif "screen_left" in c_low:
                display_label, short_label = "Scr←", "Scr←"
                category = "knob"
            elif "screen_right" in c_low:
                display_label, short_label = "Scr→", "Scr→"
                category = "knob"
            elif "win" in c_low or "桌面" in comment:
                display_label, short_label = "Win+D", "Win+D"
                category = "media"
            elif "www" in c_low:
                display_label, short_label = "WWW", "WWW"
                category = "media"
            else:
                display_label, short_label = badge, badge
                category = "media" if visible else "knob"
            full_name = comment or display_label
            sub_label = ""
            dom_code = ""
            hid_usage = 0

        is_encoder = not visible
        is_iso_enter = (
            unrect_matrix_idx is not None
            and ke["matrixIndex"] == unrect_matrix_idx
            and unrect_polygon is not None
        )
        is_pill = visible and (h <= unit_h * 0.62)

        if is_encoder:
            shape = "knob"
        elif is_iso_enter:
            shape = "iso-enter"
        elif is_pill:
            shape = "pill"
        else:
            shape = "rect"

        # If ISO Enter has polygon, set x,y,w,h to its true polygon bounding box so hover/hit/label center cleanly
        poly = None
        if is_iso_enter:
            poly = unrect_polygon
            pxs = [pt[0] for pt in poly]
            pys = [pt[1] for pt in poly]
            x1_p, y1_p, x2_p, y2_p = min(pxs), min(pys), max(pxs), max(pys)
            x_val, y_val, w_val, h_val = x1_p, y1_p, x2_p - x1_p, y2_p - y1_p
        else:
            x_val, y_val, w_val, h_val = x1, y1, w, h

        fn1_act = fn1_map.get(ke["kId"])
        fn2_act = fn2_map.get(ke["kId"])
        if pid_hex == "0108" and ke["kId"] == "K56":
            fn1_act = fn2_act = {"type": 2, "code1": 0xA2, "code2": 0}

        keys_out.append(
            {
                "id": ke["kId"],
                "kNum": ke["kNum"],
                "slotIndex": slot_idx,
                "matrixIndex": ke["matrixIndex"],
                "label": display_label,
                "shortLabel": short_label,
                "fullName": full_name,
                "subLabel": sub_label,
                "fn1Label": badge_for_action(fn1_act),
                "fn2Label": badge_for_action(fn2_act),
                "rawComment": comment,
                "vkCode": vk_code,
                "hidUsage": hid_usage,
                "code": dom_code,
                "keyCategory": category,
                "x": x_val,
                "y": y_val,
                "w": w_val,
                "h": h_val,
                "rawRect": [x1, y1, x2, y2],
                "shape": shape,
                "polygon": poly,
                "visible": visible,
                "isEncoder": is_encoder,
                "defaultAction": act,
                "fn1Action": fn1_act,
                "fn2Action": fn2_act,
            }
        )

    # Normalize +/-2px row vertical jitter cleanly
    normalize_row_geometry(keys_out, unrect_matrix_idx=unrect_matrix_idx)

    # Compute content bounding box across visible keys
    vis_keys = [k for k in keys_out if k["visible"]]
    min_x = min(k["x"] for k in vis_keys)
    min_y = min(k["y"] for k in vis_keys)
    max_x = max(k["x"] + k["w"] for k in vis_keys)
    max_y = max(k["y"] + k["h"] for k in vis_keys)

    if board_size is None:
        board_w = max_x + min_x
        board_h = max_y + min_y
    else:
        board_w, board_h = board_size
        # Ensure board encompasses all keys with small margin
        board_w = max(board_w, max_x + 12)
        board_h = max(board_h, max_y + 12)

    # Compute normalized key-unit coordinates (ux, uy, uw, uh) relative to min_x, min_y
    for k in keys_out:
        if k["visible"]:
            k["ux"] = round((k["x"] - min_x) / unit_w, 3)
            k["uy"] = round((k["y"] - min_y) / unit_h, 3)
            k["uw"] = round(k["w"] / unit_w, 3)
            k["uh"] = round(k["h"] / unit_h, 3)
        else:
            k["ux"] = 0.0
            k["uy"] = 0.0
            k["uw"] = 0.0
            k["uh"] = 0.0

    virtual_controls = []
    encoder_keys = [k for k in keys_out if not k["visible"]]
    if encoder_keys:
        # Place suggested visual knob/control slots cleanly at top-right corner of content box
        knob_size = int(round(unit_w * 0.95))
        for idx_e, ek in enumerate(encoder_keys):
            virtual_controls.append(
                {
                    "id": ek["id"],
                    "slotIndex": ek["slotIndex"],
                    "matrixIndex": ek["matrixIndex"],
                    "label": ek["label"],
                    "rawComment": ek["rawComment"],
                    "defaultAction": ek["defaultAction"],
                    "suggestedRect": {
                        "x": max(0, max_x - knob_size * (len(encoder_keys) - idx_e)),
                        "y": min_y,
                        "w": knob_size - 2,
                        "h": knob_size - 2,
                    },
                }
            )

    # Parse firmware / layer / lighting / feature flags from [OPT]
    fw_type = parse_int_token(opt_raw.get("Fw", "0"))
    speed_word = parse_int_token(opt_raw.get("SpeedParam", "0x040501" if fw_type == 0 else "0x040401"))
    if pid_hex == "0108":
        speed_word = 0x040401
    speed_param = [(speed_word >> shift) & 0xFF for shift in (0, 8, 16)]
    psd = (
        [parse_int_token(x, force_hex=True) for x in opt_raw["Psd"].split(",") if x.strip()]
        if "Psd" in opt_raw
        else None
    )
    layout_key_num = parse_int_token(opt_raw.get("LayoutKeyNum", str(len(vis_keys))))
    kb_layout = parse_int_token(opt_raw.get("KbLayout", "1"))

    layer_num = parse_int_token(opt_raw.get("LayerNum", "4"))
    layer_mask = parse_int_token(opt_raw.get("LayerMask", "0"))
    # LayerMask bit 2 (0x04) hides FN2, bit 3 (0x08) hides Tap
    supports_fn1 = layer_num >= 2 and not bool(layer_mask & 0x02)
    supports_fn2 = layer_num >= 3 and not bool(layer_mask & 0x04)
    supports_tap = (fw_type >= 1 or layer_num >= 4) and not bool(layer_mask & 0x08)

    # Lighting metadata
    rgb_order = (
        [int(x) for x in opt_raw["RGBIndex"].split(",") if x.strip()]
        if "RGBIndex" in opt_raw
        else [0, 1, 2]
    )
    music_rgb_order = (
        [int(x) for x in opt_raw["MusicRGBIndex"].split(",") if x.strip()]
        if "MusicRGBIndex" in opt_raw
        else list(rgb_order)
    )
    gaoshou_index = parse_int_token(opt_raw.get("GaoshouIndex", "13" if fw_type == 0 else "17"))
    def_led_index = parse_int_token(opt_raw.get("DefLedIndex", "1" if fw_type == 0 else "10"))
    led_mask = parse_int_token(opt_raw.get("LedMask", "0"))

    # Resolve per-device LED mode list
    # Fw=0 uses tc_led_mode1..21 (21 modes, custom = index 13 -> mode 14).
    # Fw=1 & Fw=2 use tc_eft1..19 (19 modes, custom = index 17 -> mode 18, off = index 18 -> mode 19).
    led_catalog_type = "led_mode" if fw_type == 0 else "eft"
    total_modes = 21 if fw_type == 0 else 19
    modes_list = []
    for m_idx in range(1, total_modes + 1):
        zero_idx = m_idx - 1
        tag = f"tc_led_mode{m_idx}" if fw_type == 0 else f"tc_eft{m_idx}"
        name_sc = led_sc.get(tag, tag)
        name_en = led_en.get(tag, tag)
        opt_arr = led_opts.get(m_idx, [0, 0, 0, 0, 0, 0])
        while len(opt_arr) < 6:
            opt_arr.append(0)
        hw_val = opt_arr[0] if opt_arr[0] != 0 else m_idx
        hidden = bool(led_mask & (1 << zero_idx))
        modes_list.append(
            {
                "id": m_idx,
                "zeroIndex": zero_idx,
                "tag": tag,
                "hwMode": hw_val,
                "nameSc": name_sc,
                "nameEn": name_en,
                "isCustom": zero_idx == gaoshou_index,
                "isOff": (fw_type >= 1 and m_idx == 19),
                "hidden": hidden,
                "flags": {
                    "hw": opt_arr[0],
                    "speed": bool(opt_arr[1]),
                    "brightness": bool(opt_arr[2]) or (pid_hex == "0108" and m_idx == 18),
                    "direction": opt_arr[3],
                    "randomColor": bool(opt_arr[4]),
                    "colorCount": opt_arr[5],
                },
            }
        )

    # Screen metadata (e.g. 0160 Kzzi-Z98 has ShowScreen=1, siScreen=160,80; 024D/0260/029B have mini screens/knobs)
    has_screen = opt_raw.get("ShowScreen") == "1" or (folder_path / "screen.gif").is_file()
    screen_size = None
    screen_rect = None
    if "siScreen" in opt_raw:
        sw, sh = [int(x.strip()) for x in opt_raw["siScreen"].split(",")[:2]]
        screen_size = [sw, sh]
        # On 0160 Z98, the 160x80 TFT sits above the nav/numpad gap at top-right
        screen_rect = {
            "x": int(max_x - unit_w * 3.8),
            "y": min_y,
            "w": int(unit_w * 2.7),
            "h": int(unit_h * 1.15),
            "pixelWidth": sw,
            "pixelHeight": sh,
        }

    wireless_vid = parse_int_token(opt_raw["VID_Wireless"]) if "VID_Wireless" in opt_raw else None
    wireless_pid = parse_int_token(opt_raw["PID_Wireless"]) if "PID_Wireless" in opt_raw else None

    form_factor = classify_form_factor(dev_name, len(vis_keys))

    device_meta = {
        "id": pid_hex,
        "folderName": folder_name,
        "devIndex": dev_index,
        "vid": vid,
        "pid": int(pid_hex, 16),
        "pidHex": f"0x{pid_hex}",
        "wirelessVid": wireless_vid,
        "wirelessPid": wireless_pid,
        "wirelessPidHex": f"0x{wireless_pid:04X}" if wireless_pid is not None else None,
        "name": dev_name,
        "displayName": dev_name,
        "formFactor": form_factor,
        "isIso": unrect_matrix_idx is not None,
        "isPrimaryUserDevice": pid_hex == PRIMARY_USER_PID,
        "keyCount": len(vis_keys),
        "totalKeySlots": len(keys_out),
        "layoutKeyNum": layout_key_num,
        "kbLayout": kb_layout,
        "fwType": fw_type,
        "psd": psd,
        "layers": {
            "count": 1 + int(supports_fn1) + int(supports_fn2) + int(supports_tap),
            "layerNum": layer_num,
            "layerMask": layer_mask,
            "supportsFn1": supports_fn1,
            "supportsFn2": supports_fn2,
            "supportsTap": supports_tap,
            "hasFn1Defaults": len(fn1_map) > 0,
            "hasFn2Defaults": len(fn2_map) > 0,
        },
        "lighting": {
            "rgbKb": opt_raw.get("RGBKb", "1") == "1",
            "rgbOrder": rgb_order,
            "musicRgbOrder": music_rgb_order,
            "ledCatalogType": led_catalog_type,
            "defLedIndex": def_led_index,
            "customModeIndex": gaoshou_index,
            "ledMask": led_mask,
            "defBri": parse_int_token(opt_raw["DefBri"]) if "DefBri" in opt_raw else 4,
            "briNum": parse_int_token(opt_raw["BriNum"]) if "BriNum" in opt_raw else None,
            "lightUI": [int(x) for x in opt_raw["LightUI"].split(",") if x.strip()] if "LightUI" in opt_raw else [0, 1, 2, 3, 4],
            "lightHW": [int(x) for x in opt_raw["LightHW"].split(",") if x.strip()] if "LightHW" in opt_raw else [0, 1, 2, 3, 4],
            "speedParam": speed_param,
            "speedMin": speed_param[0],
            "speedMax": speed_param[1],
            "speedDefault": speed_param[2],
            "maxEftKeyIndex": parse_int_token(opt_raw["MaxEftKeyIndex"]) if "MaxEftKeyIndex" in opt_raw else None,
            "keyNotToSetColor": parse_int_token(opt_raw["KeyNotToSetColor"]) if "KeyNotToSetColor" in opt_raw else None,
            "presetColors": PRESET_PALETTE_COLORS,
            "gamePresets": gaoshou_keys,
            "modes": modes_list,
        },
        "features": {
            "hasScreen": has_screen,
            "screenSize": screen_size,
            "maxScreenFrame": parse_int_token(opt_raw["MaxScreenFrame"]) if "MaxScreenFrame" in opt_raw else None,
            "rgbScreen": opt_raw.get("RGBScreen") == "1",
            "hasKnob": len(encoder_keys) > 0,
            "showSleepTime": opt_raw.get("ShowSleepTime", "1") != "0",
            "showAutoDetect": opt_raw.get("ShowAutoDetect", "1") != "0",
            "showMusic": opt_raw.get("ShowMusic", "1") != "0",
            "showRealTime": opt_raw.get("ShowRealTime", "1") != "0",
            "debounceUI": [int(x) for x in opt_raw["DebounceUI"].split(",") if x.strip()] if "DebounceUI" in opt_raw else None,
            "debounceHW": [int(x) for x in opt_raw["DebounceHW"].split(",") if x.strip()] if "DebounceHW" in opt_raw else None,
            "debounceName": parse_int_token(opt_raw["DebounceName"]) if "DebounceName" in opt_raw else 0,
            "packageTime": parse_int_token(opt_raw["PackageTime"]) if "PackageTime" in opt_raw else None,
            "channel": parse_int_token(opt_raw["Channel"]) if "Channel" in opt_raw else None,
            "cmdReset": opt_raw.get("CmdReset") == "1",
            "kbImgUse": img_use_pid,
        },
    }

    layout_obj = {
        "pid": pid_hex,
        "name": dev_name,
        "formFactor": form_factor,
        "isIso": unrect_matrix_idx is not None,
        "board": {
            "width": board_w,
            "height": board_h,
            "contentBox": {
                "x": min_x,
                "y": min_y,
                "width": max_x - min_x,
                "height": max_y - min_y,
            },
            "unitSize": round(unit_w, 2),
            "unitHeight": round(unit_h, 2),
            "aspectRatio": round((max_x - min_x) / max(1, (max_y - min_y)), 4),
        },
        "keys": keys_out,
        "virtualControls": virtual_controls,
        "screenRect": screen_rect,
    }

    return device_meta, layout_obj


def build_key_actions_catalog(text_sc: dict, text_en: dict):
    """Build complete categorized assignable key actions catalog for M HUB Web."""
    categories = [
        {"id": "basic", "labelSc": "基础按键", "labelEn": "Basic Keys", "icon": "keyboard"},
        {"id": "fkeys", "labelSc": "功能键 F1-F24", "labelEn": "Function Keys", "icon": "function"},
        {"id": "modifiers", "labelSc": "修饰与层切换", "labelEn": "Modifiers & Layers", "icon": "layers"},
        {"id": "navigation", "labelSc": "编辑与方向", "labelEn": "Navigation & Arrows", "icon": "navigation"},
        {"id": "numpad", "labelSc": text_sc.get("tc_adv_str17", "小键盘"), "labelEn": "Numpad", "icon": "grid"},
        {"id": "combo", "labelSc": "组合键", "labelEn": "Combo Key", "icon": "plus-square"},
        {"id": "media", "labelSc": text_sc.get("tc_media", "多媒体"), "labelEn": text_en.get("tc_media", "Multimedia"), "icon": "music"},
        {"id": "windows", "labelSc": text_sc.get("tc_msg12", "Windows快捷方式"), "labelEn": text_en.get("tc_msg12", "Windows Shortcuts"), "icon": "window"},
        {"id": "mouse", "labelSc": text_sc.get("tc_msfun", "鼠标功能"), "labelEn": text_en.get("tc_msfun", "Mouse Functions"), "icon": "mouse"},
        {"id": "lighting", "labelSc": "灯光与系统控制", "labelEn": "Lighting & System", "icon": "sparkles"},
        {"id": "macro", "labelSc": text_sc.get("tc_mac_def", "宏定义"), "labelEn": text_en.get("tc_mac_def", "Macro"), "icon": "zap"},
        {"id": "disabled", "labelSc": text_sc.get("tc_key_off", "禁用按键"), "labelEn": text_en.get("tc_key_off", "Disable Key"), "icon": "slash"},
    ]

    actions = []

    def add_vk_action(act_id, cat, sub_cat, vk, label_sc=None, label_en=None):
        meta = VK_METADATA[vk]
        lbl, short_lbl, sub_lbl, dom_code, hid_usage, _ = meta
        # Differentiate Left/Right modifiers in action picker
        lr_names = {
            0xA0: ("左 Shift", "Left Shift", "LShift"),
            0xA1: ("右 Shift", "Right Shift", "RShift"),
            0xA2: ("左 Ctrl", "Left Ctrl", "LCtrl"),
            0xA3: ("右 Ctrl", "Right Ctrl", "RCtrl"),
            0xA4: ("左 Alt", "Left Alt", "LAlt"),
            0xA5: ("右 Alt", "Right Alt", "RAlt"),
            0x5B: ("左 Win", "Left Win", "LWin"),
            0x5C: ("右 Win", "Right Win", "RWin"),
            0x5D: ("菜单键 App", "Menu / App", "Menu"),
            0xFA: ("FN1 层切换", "FN1 Layer", "Fn"),
            0xFB: ("FN2 层切换", "FN2 Layer", "Fn2"),
            0xFD: ("小键盘 Enter", "Numpad Enter", "NumEnter"),
            0xE2: ("ISO \\|", "ISO Backslash", "ISO \\"),
        }
        if vk in lr_names:
            sc_n, en_n, sh_n = lr_names[vk]
        else:
            sc_n = label_sc or lbl
            en_n = label_en or lbl
            sh_n = short_lbl or lbl

        actions.append(
            {
                "id": act_id,
                "category": cat,
                "subCategory": sub_cat,
                "labelSc": sc_n,
                "labelEn": en_n,
                "shortLabel": sh_n,
                "subLabel": sub_lbl,
                "vkCode": vk,
                "hidUsage": hid_usage,
                "consumerUsage": 0,
                "domCode": dom_code,
                "kzziTuple": [0x02, vk, 0x00],
            }
        )

    # 1. Alphanumeric & Punctuation (basic)
    for vk in range(0x41, 0x5B):
        ch = chr(vk)
        add_vk_action(f"key_{ch.lower()}", "basic", "letters", vk)
    for vk in [0x31, 0x32, 0x33, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x30]:
        add_vk_action(f"key_{chr(vk)}", "basic", "numbers", vk)
    for vk, slug in [
        (0x1B, "esc"),
        (0xC0, "backquote"),
        (0xBD, "minus"),
        (0xBB, "equal"),
        (0x08, "backspace"),
        (0x09, "tab"),
        (0xDB, "bracket_left"),
        (0xDD, "bracket_right"),
        (0xDC, "backslash"),
        (0xE2, "iso_backslash"),
        (0x14, "capslock"),
        (0xBA, "semicolon"),
        (0xDE, "quote"),
        (0x0D, "enter"),
        (0xBC, "comma"),
        (0xBE, "period"),
        (0xBF, "slash"),
        (0x20, "space"),
    ]:
        add_vk_action(f"key_{slug}", "basic", "punctuation", vk)

    # 2. Function Keys F1..F24
    for i, vk in enumerate(range(0x70, 0x88), start=1):
        add_vk_action(f"key_f{i}", "fkeys", "fkeys", vk)

    # 3. Modifiers & Layers
    for vk, slug in [
        (0xA2, "lctrl"),
        (0xA0, "lshift"),
        (0xA4, "lalt"),
        (0x5B, "lwin"),
        (0xA3, "rctrl"),
        (0xA1, "rshift"),
        (0xA5, "ralt"),
        (0x5C, "rwin"),
        (0x5D, "context_menu"),
        (0xFA, "fn1"),
        (0xFB, "fn2"),
    ]:
        add_vk_action(f"mod_{slug}", "modifiers", "modifiers", vk)

    # 4. Navigation & Arrows
    for vk, slug, sc_n, en_n in [
        (0x2C, "print_screen", "打印屏幕 PrtSc", "Print Screen"),
        (0x91, "scroll_lock", "滚动锁定 ScrLk", "Scroll Lock"),
        (0x13, "pause", "暂停 Pause", "Pause / Break"),
        (0x2D, "insert", "插入 Insert", "Insert"),
        (0x24, "home", "行首 Home", "Home"),
        (0x21, "page_up", "上页 PgUp", "Page Up"),
        (0x2E, "delete", "删除 Delete", "Delete"),
        (0x23, "end", "行尾 End", "End"),
        (0x22, "page_down", "下页 PgDn", "Page Down"),
        (0x26, "arrow_up", "方向上 ↑", "Arrow Up ↑"),
        (0x28, "arrow_down", "方向下 ↓", "Arrow Down ↓"),
        (0x25, "arrow_left", "方向左 ←", "Arrow Left ←"),
        (0x27, "arrow_right", "方向右 →", "Arrow Right →"),
    ]:
        add_vk_action(f"nav_{slug}", "navigation", "navigation", vk, sc_n, en_n)

    # 5. Numpad
    for vk, slug, sc_n, en_n in [
        (0x90, "num_lock", "小键盘锁 NumLock", "Num Lock"),
        (0x6F, "num_div", "小键盘 /", "Numpad /"),
        (0x6A, "num_mul", "小键盘 *", "Numpad *"),
        (0x6D, "num_sub", "小键盘 -", "Numpad -"),
        (0x6B, "num_add", "小键盘 +", "Numpad +"),
        (0xFD, "num_enter", "小键盘 Enter", "Numpad Enter"),
        (0x6E, "num_dot", "小键盘 .", "Numpad ."),
        (0x60, "num_0", "小键盘 0", "Numpad 0"),
        (0x61, "num_1", "小键盘 1", "Numpad 1"),
        (0x62, "num_2", "小键盘 2", "Numpad 2"),
        (0x63, "num_3", "小键盘 3", "Numpad 3"),
        (0x64, "num_4", "小键盘 4", "Numpad 4"),
        (0x65, "num_5", "小键盘 5", "Numpad 5"),
        (0x66, "num_6", "小键盘 6", "Numpad 6"),
        (0x67, "num_7", "小键盘 7", "Numpad 7"),
        (0x68, "num_8", "小键盘 8", "Numpad 8"),
        (0x69, "num_9", "小键盘 9", "Numpad 9"),
    ]:
        add_vk_action(f"numpad_{slug}", "numpad", "numpad", vk, sc_n, en_n)

    # 6. Media & Consumer Controls (0x09, 0x01, 0x0200XXXX)
    media_specs = [
        ("media_play_pause", "tc_PL", "播放/暂停", "Play / Pause", "Play", 0x00CD),
        ("media_stop", "tc_stop", "媒体停止", "Stop", "Stop", 0x00B7),
        ("media_prev", "tc_pre_media", "上一曲", "Previous Track", "Prev", 0x00B6),
        ("media_next", "tc_next_media", "下一曲", "Next Track", "Next", 0x00B5),
        ("media_vol_up", "tc_vol_up", "音量加大", "Volume +", "Vol+", 0x00E9),
        ("media_vol_down", "tc_vol_dw", "音量减小", "Volume -", "Vol-", 0x00EA),
        ("media_mute", "tc_mute", "静音", "Mute", "Mute", 0x00E2),
        ("media_bri_up", "tc_briup", "屏幕亮度 +", "Screen Brightness +", "Scr+", 0x006F),
        ("media_bri_down", "tc_bridn", "屏幕亮度 -", "Screen Brightness -", "Scr-", 0x0070),
        ("media_player", "tc_kbmedia_msel", "播放器", "Media Player", "Media", 0x0183),
        ("media_mail", "tc_kbmedia_mail", "邮件", "Email", "Mail", 0x018A),
        ("media_calc", "tc_kbmedia_cal", "计算器", "Calculator", "Calc", 0x0192),
        ("media_explorer", "tc_kbmedia_explore", "我的电脑", "My Computer", "MyPC", 0x0194),
        ("media_browser_home", "tc_kbmedia_main", "浏览器主页", "Browser Home", "Home", 0x0223),
        ("media_browser_search", "tc_kbmedia_search", "浏览器搜索", "Browser Search", "Search", 0x0221),
        ("media_browser_back", "tc_back", "浏览器后退", "Browser Back", "Back", 0x0224),
        ("media_browser_forward", "tc_forward", "浏览器前进", "Browser Forward", "Fwd", 0x0225),
        ("media_browser_stop", "tc_kbmedia_stop", "浏览器停止", "Browser Stop", "BStop", 0x0226),
        ("media_browser_refresh", "tc_kbmedia_refresh", "浏览器刷新", "Browser Refresh", "Refresh", 0x0227),
        ("media_browser_fav", "tc_kbmedia_favor", "收藏夹", "Browser Favorites", "Fav", 0x022A),
    ]
    for act_id, xml_tag, fb_sc, fb_en, short_l, consumer_code in media_specs:
        actions.append(
            {
                "id": act_id,
                "category": "media",
                "subCategory": "consumer",
                "xmlTag": xml_tag,
                "labelSc": text_sc.get(xml_tag, fb_sc) or fb_sc,
                "labelEn": text_en.get(xml_tag, fb_en) or fb_en,
                "shortLabel": short_l,
                "subLabel": "",
                "vkCode": 0,
                "hidUsage": 0,
                "consumerUsage": consumer_code,
                "domCode": "",
                "kzziTuple": [0x09, 0x01, 0x02000000 | consumer_code],
            }
        )

    # Open URL action (0x0B, 0x00, 0x0A)
    actions.append(
        {
            "id": "media_open_url",
            "category": "media",
            "subCategory": "web",
            "xmlTag": "tc_adv_str41",
            "labelSc": text_sc.get("tc_adv_str41", "打开网址"),
            "labelEn": text_en.get("tc_adv_str41", "Open URL"),
            "shortLabel": "WWW",
            "subLabel": "",
            "vkCode": 0,
            "hidUsage": 0,
            "consumerUsage": 0,
            "domCode": "",
            "kzziTuple": [0x0B, 0x00, 0x0A],
        }
    )

    # 7. Windows / Office Shortcuts (0x09, 0x01, (modBits << 16) | hidUsage)
    # Verified directly from KB.ini Win+D = 0x09, 0x01, 0x00080007 (mod 0x08 LWin + HID 0x07 'D')
    office_specs = [
        ("win_cut", "tc_office1", "剪切 (Ctrl+X)", "Cut (Ctrl+X)", "Cut", 0x01, 0x1B, 0x58),
        ("win_copy", "tc_adv_str14", "复制 (Ctrl+C)", "Copy (Ctrl+C)", "Copy", 0x01, 0x06, 0x43),
        ("win_paste", "tc_office2", "粘贴 (Ctrl+V)", "Paste (Ctrl+V)", "Paste", 0x01, 0x19, 0x56),
        ("win_save", "tc_office3", "保存 (Ctrl+S)", "Save (Ctrl+S)", "Save", 0x01, 0x16, 0x53),
        ("win_undo", "tc_screen10", "撤销 (Ctrl+Z)", "Undo (Ctrl+Z)", "Undo", 0x01, 0x1D, 0x5A),
        ("win_select_all", "tc_adv_str3", "全选 (Ctrl+A)", "Select All (Ctrl+A)", "All", 0x01, 0x04, 0x41),
        ("win_show_desktop", "tc_office4", "显示桌面 (Win+D)", "Show Desktop (Win+D)", "Win+D", 0x08, 0x07, 0x44),
        ("win_lock_pc", "tc_office5", "锁定电脑 (Win+L)", "Lock PC (Win+L)", "LockPC", 0x08, 0x0F, 0x4C),
        ("win_switch_window", "tc_office6", "窗口切换 (Alt+Tab)", "Switch Window (Alt+Tab)", "Alt+Tab", 0x04, 0x2B, 0x09),
        ("win_close_window", "tc_office7", "关闭窗口 (Alt+F4)", "Close Window (Alt+F4)", "Alt+F4", 0x04, 0x3D, 0x73),
        ("win_task_view", "", "多任务视图 (Win+Tab)", "Task View (Win+Tab)", "Win+Tab", 0x08, 0x2B, 0x09),
        ("win_explorer", "", "文件资源管理器 (Win+E)", "File Explorer (Win+E)", "Win+E", 0x08, 0x08, 0x45),
        ("win_run", "", "运行 (Win+R)", "Run (Win+R)", "Win+R", 0x08, 0x15, 0x52),
        ("win_snip", "", "截图 (Win+Shift+S)", "Screenshot (Win+Shift+S)", "Snip", 0x0A, 0x16, 0x53),
        ("win_task_mgr", "", "任务管理器 (Ctrl+Shift+Esc)", "Task Manager (Ctrl+Shift+Esc)", "TaskMgr", 0x03, 0x29, 0x1B),
    ]
    for act_id, xml_tag, fb_sc, fb_en, short_l, mod_bits, hid_u, vk_u in office_specs:
        sc_lbl = text_sc.get(xml_tag, "") if xml_tag else ""
        en_lbl = text_en.get(xml_tag, "") if xml_tag else ""
        actions.append(
            {
                "id": act_id,
                "category": "windows",
                "subCategory": "shortcuts",
                "xmlTag": xml_tag,
                "labelSc": f"{sc_lbl} ({fb_sc.split('(')[-1]}" if (sc_lbl and "(" in fb_sc) else (sc_lbl or fb_sc),
                "labelEn": f"{en_lbl} ({fb_en.split('(')[-1]}" if (en_lbl and "(" in fb_en) else (en_lbl or fb_en),
                "shortLabel": short_l,
                "subLabel": "",
                "modifierMask": mod_bits,
                "vkCode": vk_u,
                "hidUsage": hid_u,
                "consumerUsage": 0,
                "domCode": "",
                "kzziTuple": [0x09, 0x01, (mod_bits << 16) | hid_u],
            }
        )

    # 8. Mouse Functions (Verified in DeviceDriver.exe 0x410fc4 / 0x42021c..0x420319: native type=0x01, code1=0x11..0x19, code2=0)
    mouse_specs = [
        ("mouse_left", "tc_click", "鼠标左键", "Left Click", "LClick", 0x11),
        ("mouse_right", "tc_menu", "鼠标右键", "Right Click", "RClick", 0x13),
        ("mouse_middle", "tc_middle", "鼠标中键", "Middle Click", "MClick", 0x12),
        ("mouse_forward", "tc_forward", "前进", "Forward", "MFwd", 0x14),
        ("mouse_back", "tc_back", "后退", "Back", "MBack", 0x15),
        ("mouse_double_click", "", "鼠标双击", "Double Click", "DblClk", 0x16),
        ("mouse_triple_click", "tc_three", "三连击", "Triple Click", "TriClk", 0x17),
        ("mouse_scroll_up", "tc_scrollup", "向上滚", "Scroll Up", "Whl↑", 0x18),
        ("mouse_scroll_down", "tc_scrolldown", "向下滚", "Scroll Down", "Whl↓", 0x19),
    ]
    for act_id, xml_tag, fb_sc, fb_en, short_l, mouse_subcode in mouse_specs:
        actions.append(
            {
                "id": act_id,
                "category": "mouse",
                "subCategory": "mouse",
                "xmlTag": xml_tag,
                "labelSc": (text_sc.get(xml_tag, fb_sc) if xml_tag else fb_sc) or fb_sc,
                "labelEn": (text_en.get(xml_tag, fb_en) if xml_tag else fb_en) or fb_en,
                "shortLabel": short_l,
                "subLabel": "",
                "vkCode": 0,
                "hidUsage": 0,
                "consumerUsage": 0,
                "domCode": "",
                "kzziTuple": [0x01, mouse_subcode, 0x00],
            }
        )

    # 9. Internal Keyboard & Lighting Controls (tc_kbin1..21 + wireless channels from KB.ini + DeviceDriver.exe 0x4e28b..0x4e47a)
    kbin_specs = [
        ("kbin_led_mode_next", "tc_kbin1", "灯光模式 +", "Light Mode +", "LED+", 0x08000100),
        ("kbin_led_mode_prev", "tc_kbin2", "灯光模式 -", "Light Mode -", "LED-", 0x08000200),
        ("kbin_led_mode_loop", "tc_kbin3", "灯光模式循环", "Light Mode Loop", "LED", 0x08000000),
        ("kbin_led_preset_1", "tc_kbin4", "灯效 20", "Mode 20", "LED1", 0x08092000),
        ("kbin_led_preset_2", "tc_kbin5", "灯效 21", "Mode 21", "LED2", 0x08092100),
        ("kbin_led_preset_3", "tc_kbin6", "灯效 22", "Mode 22", "LED3", 0x08092200),
        ("kbin_color_next", "tc_kbin7", "灯光颜色 +", "Color +", "Clr+", 0x08020100),
        ("kbin_color_prev", "tc_kbin8", "灯光颜色 -", "Color -", "Clr-", 0x08020200),
        ("kbin_color_loop", "tc_kbin9", "灯光颜色循环", "Color Loop", "Color", 0x08020000),
        ("kbin_bri_up", "tc_kbin10", "灯光亮度 +", "Brightness +", "Bri+", 0x08030100),
        ("kbin_bri_down", "tc_kbin11", "灯光亮度 -", "Brightness -", "Bri-", 0x08030200),
        ("kbin_bri_loop", "tc_kbin12", "灯光亮度循环", "Brightness Loop", "Bri", 0x08030000),
        ("kbin_speed_up", "tc_kbin13", "动画速度 +", "Speed +", "Spd+", 0x08040100),
        ("kbin_speed_down", "tc_kbin14", "动画速度 -", "Speed -", "Spd-", 0x08040200),
        ("kbin_speed_loop", "tc_kbin15", "动画速度循环", "Speed Loop", "Spd", 0x08040000),
        ("kbin_led_toggle", "", "灯光开关", "Backlight On/Off", "LEDOff", 0x08FF0000),
        ("kbin_led_record", "tc_kbin21", "自定义灯光录制", "LED Record", "RecLED", 0x08070000),
        ("kbin_swad", "tc_kbin16", "WASD 与方向键互换", "WASD ↔ Arrow Swap", "SWAD", 0x07000000),
        ("kbin_lock_win", "tc_kbin17", "锁 Win 键", "Lock Win Key", "WinLk", 0x07000001),
        ("kbin_reset", "tc_kbin18", "恢复出厂设置", "Factory Reset", "Reset", 0x07000004),
        ("kbin_win_layout", "tc_kbin19", "切换 Windows 布局", "Windows Layout", "WinOS", 0x07000020),
        ("kbin_mac_layout", "tc_kbin20", "切换 Mac 布局", "Mac Layout", "MacOS", 0x07000021),
        ("kbin_bt1", "", "蓝牙通道 1", "Bluetooth Channel 1", "BT1", 0x07000005),
        ("kbin_bt2", "", "蓝牙通道 2", "Bluetooth Channel 2", "BT2", 0x07000006),
        ("kbin_bt3", "", "蓝牙通道 3", "Bluetooth Channel 3", "BT3", 0x07000007),
        ("kbin_24g", "", "2.4G 无线模式", "2.4G Wireless Mode", "2.4G", 0x07000008),
        ("kbin_usb", "", "USB 有线模式", "USB Wired Mode", "USB", 0x07000009),
        ("kbin_battery", "", "电量查询", "Battery Level Check", "Bat", 0x07000024),
        ("kbin_side_led", "", "侧灯灯效切换", "Side Light Mode", "SideLED", 0x07000022),
        ("kbin_side_color", "", "侧灯颜色切换", "Side Light Color", "SideClr", 0x07000023),
        ("kbin_number_row_toggle", "", "数字行 / F区切换 (Fn+Ctrl)", "Number / F-Row Toggle", "Num/F", 0x07000025),
    ]
    for act_id, xml_tag, fb_sc, fb_en, short_l, code32 in kbin_specs:
        actions.append(
            {
                "id": act_id,
                "category": "lighting",
                "subCategory": "internal",
                "xmlTag": xml_tag,
                "labelSc": (text_sc.get(xml_tag, fb_sc) if xml_tag else fb_sc) or fb_sc,
                "labelEn": (text_en.get(xml_tag, fb_en) if xml_tag else fb_en) or fb_en,
                "shortLabel": short_l,
                "subLabel": "",
                "vkCode": 0,
                "hidUsage": 0,
                "consumerUsage": 0,
                "domCode": "",
                "kzziTuple": [0x09, 0x01, code32],
            }
        )

    # 10. Macro Trigger & Disable Key
    actions.append(
        {
            "id": "macro_trigger",
            "category": "macro",
            "subCategory": "macro",
            "xmlTag": "tc_mac_def",
            "labelSc": text_sc.get("tc_mac_def", "宏定义"),
            "labelEn": text_en.get("tc_mac_def", "Macro"),
            "shortLabel": "Macro",
            "subLabel": "",
            "vkCode": 0,
            "hidUsage": 0,
            "consumerUsage": 0,
            "domCode": "",
            "kzziTuple": [0x0A, 0x01, 0x00],
            "loopModes": [
                {"id": "count", "code": 1, "labelSc": text_sc.get("tc_macro_msg22", "循环指定次数"), "labelEn": text_en.get("tc_macro_msg22", "Loop specified times")},
                {"id": "until_key_up", "code": 2, "labelSc": text_sc.get("tc_macro_msg23", "循环直到该按键松开"), "labelEn": text_en.get("tc_macro_msg23", "Loop until key is released")},
                {"id": "until_any_key", "code": 3, "labelSc": text_sc.get("tc_macro_msg24", "循环直到任意按键按下"), "labelEn": text_en.get("tc_macro_msg24", "Loop until any key is pressed")},
            ],
        }
    )

    actions.append(
        {
            "id": "key_disabled",
            "category": "disabled",
            "subCategory": "disabled",
            "xmlTag": "tc_key_off",
            "labelSc": text_sc.get("tc_key_off", "禁用按键"),
            "labelEn": text_en.get("tc_key_off", "Disable Key"),
            "shortLabel": "OFF",
            "subLabel": "",
            "vkCode": 0,
            "hidUsage": 0,
            "consumerUsage": 0,
            "domCode": "",
            "kzziTuple": [0x00, 0x00, 0x00],
        }
    )

    modifier_bits = [
        {"bit": 0x01, "id": "lctrl", "label": "Ctrl", "labelSc": "左 Ctrl", "labelEn": "Left Ctrl", "vk": 0xA2, "hid": 0xE0},
        {"bit": 0x02, "id": "lshift", "label": "Shift", "labelSc": "左 Shift", "labelEn": "Left Shift", "vk": 0xA0, "hid": 0xE1},
        {"bit": 0x04, "id": "lalt", "label": "Alt", "labelSc": "左 Alt", "labelEn": "Left Alt", "vk": 0xA4, "hid": 0xE2},
        {"bit": 0x08, "id": "lwin", "label": "Win", "labelSc": "左 Win", "labelEn": "Left Win", "vk": 0x5B, "hid": 0xE3},
        {"bit": 0x10, "id": "rctrl", "label": "RCtrl", "labelSc": "右 Ctrl", "labelEn": "Right Ctrl", "vk": 0xA3, "hid": 0xE4},
        {"bit": 0x20, "id": "rshift", "label": "RShift", "labelSc": "右 Shift", "labelEn": "Right Shift", "vk": 0xA1, "hid": 0xE5},
        {"bit": 0x40, "id": "ralt", "label": "RAlt", "labelSc": "右 Alt", "labelEn": "Right Alt", "vk": 0xA5, "hid": 0xE6},
        {"bit": 0x80, "id": "rwin", "label": "RWin", "labelSc": "右 Win", "labelEn": "Right Win", "vk": 0x5C, "hid": 0xE7},
    ]

    vk_to_hid = {vk: meta[4] for vk, meta in VK_METADATA.items() if meta[4] > 0}
    hid_to_vk = {}
    for vk, hid in vk_to_hid.items():
        # Prefer A0..A5 over generic 0x10..0x12 for reverse lookup
        if hid not in hid_to_vk or vk >= 0xA0:
            hid_to_vk[hid] = vk

    return categories, actions, modifier_bits, vk_to_hid, hid_to_vk


def build_i18n_payload(text_sc: dict, text_en: dict, led_sc: dict, led_en: dict):
    """Build complete bilingual sc/en localization dictionary combining text.xml, led.xml, and M HUB Web UI labels."""
    led_mode_names = {
        "led_mode": {
            i: {
                "sc": led_sc.get(f"tc_led_mode{i}", text_sc.get(f"tc_led_mode{i}", f"模式 {i}")),
                "en": led_en.get(f"tc_led_mode{i}", text_en.get(f"tc_led_mode{i}", f"Mode {i}")),
            }
            for i in range(1, 22)
        },
        "led": {
            i: {
                "sc": led_sc.get(f"tc_led{i}", f"灯效 {i}"),
                "en": led_en.get(f"tc_led{i}", f"Effect {i}"),
            }
            for i in range(1, 21)
        },
        "eft": {
            i: {
                "sc": led_sc.get(f"tc_eft{i}", f"灯效 {i}"),
                "en": led_en.get(f"tc_eft{i}", f"Effect {i}"),
            }
            for i in range(1, 20)
        },
        "custom": {
            i: {
                "sc": text_sc.get(f"tc_custom{i}", f"预设 {i}"),
                "en": text_en.get(f"tc_custom{i}", f"Preset {i}"),
            }
            for i in range(1, 10)
        },
    }

    ui_sc = {
        "app.title": "KZZI M HUB 网页驱动",
        "app.subtitle": "跨平台 WebHID 键盘配置中心",
        "header.connect": "连接键盘",
        "header.disconnect": "断开连接",
        "header.connected": text_sc.get("tc_msg16", "已连接设备"),
        "header.disconnected": text_sc.get("tc_msg15", "设备未连接"),
        "header.simulation": "虚拟体验模式",
        "header.modelSelect": "选择键盘型号",
        "header.profile": text_sc.get("tc_config", "配置"),
        "header.readDevice": "从键盘读取",
        "header.applyDevice": text_sc.get("tc_apply", "应用到键盘"),
        "header.autoApply": "自动应用",
        "header.importJson": "导入 JSON",
        "header.exportJson": "导出 JSON",
        "header.importDct": "导入 .dct 配置",
        "header.theme": "切换主题",
        "header.language": text_sc.get("tc_adv_str13", "语言"),
        "nav.keyRemap": "按键设置",
        "nav.lighting": "灯效设置",
        "nav.macros": "宏管理",
        "nav.settings": text_sc.get("tc_adv_str9", "键盘设置"),
        "nav.inspector": "协议调试台",
        "layers.default": text_sc.get("tc_msg18", "默认层"),
        "layers.fn1": text_sc.get("tc_msg19", "FN1层"),
        "layers.fn2": text_sc.get("tc_msg20", "FN2层"),
        "layers.tap": "Tap层",
        "layers.enableTap": text_sc.get("tc_msg24", "启用Tap层"),
        "remap.selectedKey": "当前选中按键",
        "remap.currentBinding": "当前绑定功能",
        "remap.defaultBinding": text_sc.get("tc_msg9", "默认功能"),
        "remap.pressToBind": "按下物理按键快速绑定",
        "remap.resetKey": "恢复默认按键",
        "remap.resetLayer": "重置当前层",
        "remap.comboModifiers": "选择修饰键",
        "remap.comboTarget": "选择目标键",
        "remap.applyCombo": "绑定组合键",
        "lighting.modes": text_sc.get("tc_adv_str7", "灯效模式"),
        "lighting.brightness": text_sc.get("tc_adv_str1", "灯光亮度"),
        "lighting.speed": text_sc.get("tc_adv_str2", "动画速度"),
        "lighting.direction": "灯光方向",
        "lighting.colorMode": text_sc.get("tc_adv_str18", "灯光颜色"),
        "lighting.singleColor": "单色",
        "lighting.rainbowMix": text_sc.get("tc_adv_str20", "混色"),
        "lighting.customPerKey": text_sc.get("tc_adv_str8", "自定义灯光"),
        "lighting.selectAll": text_sc.get("tc_adv_str3", "全选"),
        "lighting.selectWasd": "WASD",
        "lighting.selectArrows": text_sc.get("tc_adv_str15", "方向键"),
        "lighting.selectNumbers": text_sc.get("tc_adv_str4", "数字"),
        "lighting.clearAll": text_sc.get("tc_adv_str40", "清空"),
        "macro.list": text_sc.get("tc_macro_list", "宏列表"),
        "macro.events": text_sc.get("tc_macro_key_list", "宏记录"),
        "macro.new": text_sc.get("tc_macro_msg2", "新建宏"),
        "macro.rename": text_sc.get("tc_macro_msg9", "重命名"),
        "macro.delete": text_sc.get("tc_macro_msg10", "删除"),
        "macro.startRecord": text_sc.get("tc_macro_start", "开始录制"),
        "macro.stopRecord": text_sc.get("tc_macro_stop", "停止录制"),
        "macro.autoDelay": text_sc.get("tc_macro_auto", "记录延时"),
        "macro.defaultDelay": text_sc.get("tc_macro_loop2", "默认延时"),
        "macro.fixedDelay": text_sc.get("tc_macro_loop3", "固定延时"),
        "macro.repeatCount": text_sc.get("tc_macro_loop1", "重复次数"),
        "macro.save": text_sc.get("tc_macro_msg19", "保存"),
        "settings.workMode": "工作模式",
        "settings.officeMode": text_sc.get("tc_adv_str37", "办公模式"),
        "settings.gamingMode": text_sc.get("tc_adv_str38", "游戏模式"),
        "settings.debounce": text_sc.get("tc_adv_str36", "按键去抖"),
        "settings.sleepTime": text_sc.get("tc_adv_str39", "无线休眠时间"),
        "settings.noSleep": text_sc.get("tc_adv_str29", "不休眠"),
        "settings.minutes": text_sc.get("tc_adv_str28", "分钟"),
        "settings.osMode": "系统布局模式",
        "settings.osAuto": text_sc.get("tc_adv_str35", "自动识别操作系统"),
        "settings.osWin": text_sc.get("tc_kbin19", "Windows模式"),
        "settings.osMac": text_sc.get("tc_kbin20", "Mac模式"),
        "settings.winLock": text_sc.get("tc_kbin17", "锁Win"),
        "settings.factoryReset": text_sc.get("tc_msg5", "恢复出厂设置"),
        "settings.factoryResetConfirm": text_sc.get("tc_msg6", "恢复出厂设置将清除所有数据，是否继续？"),
        "inspector.title": "HID 协议实时报文监控",
        "inspector.clear": "清空日志",
    }

    ui_en = {
        "app.title": "KZZI M HUB Web",
        "app.subtitle": "Cross-Platform WebHID Keyboard Configurator",
        "header.connect": "Connect Keyboard",
        "header.disconnect": "Disconnect",
        "header.connected": text_en.get("tc_msg16", "Device Connected"),
        "header.disconnected": text_en.get("tc_msg15", "Disconnected"),
        "header.simulation": "Virtual Preview Mode",
        "header.modelSelect": "Select Keyboard Model",
        "header.profile": text_en.get("tc_config", "Profile"),
        "header.readDevice": "Read from Device",
        "header.applyDevice": text_en.get("tc_apply", "Apply to Device"),
        "header.autoApply": "Auto-Apply",
        "header.importJson": "Import JSON",
        "header.exportJson": "Export JSON",
        "header.importDct": "Import .dct Profile",
        "header.theme": "Toggle Theme",
        "header.language": text_en.get("tc_adv_str13", "Language"),
        "nav.keyRemap": "Key Remapping",
        "nav.lighting": "RGB Lighting",
        "nav.macros": "Macro Studio",
        "nav.settings": text_en.get("tc_adv_str9", "Keyboard Settings"),
        "nav.inspector": "Protocol Inspector",
        "layers.default": text_en.get("tc_msg18", "Default Layer"),
        "layers.fn1": text_en.get("tc_msg19", "FN1 Layer"),
        "layers.fn2": text_en.get("tc_msg20", "FN2 Layer"),
        "layers.tap": "Tap Layer",
        "layers.enableTap": text_en.get("tc_msg24", "Enable Tap"),
        "remap.selectedKey": "Selected Key",
        "remap.currentBinding": "Current Binding",
        "remap.defaultBinding": text_en.get("tc_msg9", "Default Function"),
        "remap.pressToBind": "Press physical key to bind",
        "remap.resetKey": "Reset Key",
        "remap.resetLayer": "Reset Layer",
        "remap.comboModifiers": "Modifiers",
        "remap.comboTarget": "Target Key",
        "remap.applyCombo": "Bind Combo",
        "lighting.modes": text_en.get("tc_adv_str7", "Lighting Effects"),
        "lighting.brightness": text_en.get("tc_adv_str1", "Brightness"),
        "lighting.speed": text_en.get("tc_adv_str2", "Animation Speed"),
        "lighting.direction": "Direction",
        "lighting.colorMode": text_en.get("tc_adv_str18", "Color Mode"),
        "lighting.singleColor": "Single Color",
        "lighting.rainbowMix": text_en.get("tc_adv_str20", "Rainbow Mix"),
        "lighting.customPerKey": text_en.get("tc_adv_str8", "Per-Key Custom RGB"),
        "lighting.selectAll": text_en.get("tc_adv_str3", "Select All"),
        "lighting.selectWasd": "WASD",
        "lighting.selectArrows": text_en.get("tc_adv_str15", "Arrow Keys"),
        "lighting.selectNumbers": text_en.get("tc_adv_str4", "Numbers"),
        "lighting.clearAll": text_en.get("tc_adv_str40", "Clear"),
        "macro.list": text_en.get("tc_macro_list", "Macro List"),
        "macro.events": text_en.get("tc_macro_key_list", "Event Timeline"),
        "macro.new": text_en.get("tc_macro_msg2", "New Macro"),
        "macro.rename": text_en.get("tc_macro_msg9", "Rename"),
        "macro.delete": text_en.get("tc_macro_msg10", "Delete"),
        "macro.startRecord": text_en.get("tc_macro_start", "Record"),
        "macro.stopRecord": text_en.get("tc_macro_stop", "Stop"),
        "macro.autoDelay": text_en.get("tc_macro_auto", "Record Delay"),
        "macro.defaultDelay": text_en.get("tc_macro_loop2", "Default Delay"),
        "macro.fixedDelay": text_en.get("tc_macro_loop3", "Fixed Delay"),
        "macro.repeatCount": text_en.get("tc_macro_loop1", "Repeat Count"),
        "macro.save": text_en.get("tc_macro_msg19", "Save"),
        "settings.workMode": "Operating Mode",
        "settings.officeMode": text_en.get("tc_adv_str37", "Office Mode"),
        "settings.gamingMode": text_en.get("tc_adv_str38", "Gaming Mode"),
        "settings.debounce": text_en.get("tc_adv_str36", "Key Debounce"),
        "settings.sleepTime": text_en.get("tc_adv_str39", "Wireless Sleep Timer"),
        "settings.noSleep": text_en.get("tc_adv_str29", "Never Sleep"),
        "settings.minutes": text_en.get("tc_adv_str28", "min"),
        "settings.osMode": "OS Layout Mode",
        "settings.osAuto": text_en.get("tc_adv_str35", "Auto-Detect OS"),
        "settings.osWin": text_en.get("tc_kbin19", "Windows Layout"),
        "settings.osMac": text_en.get("tc_kbin20", "Mac Layout"),
        "settings.winLock": text_en.get("tc_kbin17", "Lock Win Key"),
        "settings.factoryReset": text_en.get("tc_msg5", "Factory Reset"),
        "settings.factoryResetConfirm": text_en.get("tc_msg6", "Factory reset will clear all keyboard data. Continue?"),
        "inspector.title": "Live HID Protocol Packet Monitor",
        "inspector.clear": "Clear Log",
    }

    combined_sc = {**led_sc, **text_sc, **ui_sc}
    combined_en = {**led_en, **text_en, **ui_en}

    # Fix untranslated Chinese strings present in English text.xml (tc_music3, tc_music4, tc_music8)
    if combined_en.get("tc_music3") == "键盘灯光随着系统声音的节奏而改变":
        combined_en["tc_music3"] = "Keyboard lighting dances to your system audio rhythm"
    if combined_en.get("tc_music4") == "单色":
        combined_en["tc_music4"] = "Single Color"

    return combined_sc, combined_en, ui_sc, ui_en, led_mode_names


def js_json(obj) -> str:
    return json.dumps(obj, ensure_ascii=False, indent=2)


def parse_cli_args():
    parser = argparse.ArgumentParser(
        description=(
            "Extract KZZI keyboard metadata, vector layouts, localization & key action catalog "
            "into browser-native ES Modules under src/data/. Defaults to KZZI K68 (PID 0108) only."
        )
    )
    parser.add_argument(
        "--pid",
        action="append",
        nargs="+",
        default=[],
        help=(
            "Target 4-hex PID(s) to extract (e.g. --pid 0149 or --pid 0149 024D or --pid \"0108,0149\"). "
            "By default, primary model 0108 (Kzzi-K68) is retained alongside requested PIDs unless --exact is set."
        ),
    )
    parser.add_argument(
        "--all",
        action="store_true",
        help="Extract all 55 keyboard models listed in Cfg.ini.",
    )
    parser.add_argument(
        "--exact",
        action="store_true",
        help="When combined with --pid, extract strictly the specified PID(s) without automatically adding 0108.",
    )
    parser.add_argument(
        "--client-dir",
        type=Path,
        default=CLIENT_DIR,
        help=f"Path to installed KZZI RGB Keyboard client folder (default: {CLIENT_DIR})",
    )
    parser.add_argument(
        "--out-dir",
        type=Path,
        default=OUT_DIR,
        help=f"Output directory for generated ES modules (default: {OUT_DIR})",
    )
    return parser.parse_args()


def main():
    args = parse_cli_args()
    global CLIENT_DIR, OUT_DIR
    CLIENT_DIR = args.client_dir
    OUT_DIR = args.out_dir
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    vid, pid_order, dev_entries = parse_cfg_ini(CLIENT_DIR / "Cfg.ini")
    text_sc = parse_xml_dict(CLIENT_DIR / "Text" / "sc" / "text.xml")
    text_en = parse_xml_dict(CLIENT_DIR / "Text" / "en" / "text.xml")
    led_sc = parse_xml_dict(CLIENT_DIR / "Dev" / "sc" / "led.xml")
    led_en = parse_xml_dict(CLIENT_DIR / "Dev" / "en" / "led.xml")

    dev_dir_map = {
        p.name.upper().zfill(4): p.name
        for p in (CLIENT_DIR / "Dev").iterdir()
        if p.is_dir() and p.name.upper() not in ("EN", "SC")
    }

    assert len(dev_entries) == 55, f"Expected 55 DevName entries, got {len(dev_entries)}"
    assert len(dev_dir_map) == 55, f"Expected 55 Dev/<PID> directories, got {len(dev_dir_map)}"

    all_known_pids = {pid_hex for _, pid_hex, _ in dev_entries}
    if args.all:
        selected_pids = all_known_pids
    else:
        requested = []
        for group in args.pid:
            items = group if isinstance(group, list) else [group]
            for raw_p in items:
                for tok in str(raw_p).split(","):
                    t_clean = tok.strip().lower().replace("0x", "").upper()
                    if t_clean:
                        requested.append(t_clean.zfill(4))
        if not requested:
            selected_pids = {PRIMARY_USER_PID}
        elif args.exact:
            selected_pids = set(requested)
        else:
            selected_pids = {PRIMARY_USER_PID} | set(requested)

        unknown = sorted(selected_pids - all_known_pids)
        if unknown:
            raise SystemExit(
                f"Error: Unknown PID(s) {unknown}. Available PIDs in Cfg.ini: {sorted(all_known_pids)}"
            )

    devices = []
    layouts = {}

    for dev_idx, pid_hex, dev_name in dev_entries:
        if pid_hex not in selected_pids:
            continue
        dev_meta, layout_obj = parse_kb_ini(
            pid_hex=pid_hex,
            dev_index=dev_idx,
            dev_name=dev_name,
            vid=vid,
            dev_dir_map=dev_dir_map,
            led_sc=led_sc,
            led_en=led_en,
        )
        devices.append(dev_meta)
        layouts[pid_hex] = layout_obj

    # Put user's primary keyboard 0108 (Kzzi-K68) first in UI list or keep sorted with 0108 highlighted?
    # Let's keep 0108 first so any default DEVICES[0] or model selector immediately highlights Kzzi-K68,
    # followed by all other 54 models ordered cleanly by devIndex!
    devices.sort(key=lambda d: (0 if d["id"] == PRIMARY_USER_PID else 1, d["devIndex"]))

    # Collect all unique vendor IDs + wireless 2.4G/BT filters for WebHID picker
    vids = sorted({d["vid"] for d in devices} | {d["wirelessVid"] for d in devices if d["wirelessVid"]})
    webhid_filters = [{"vendorId": v} for v in vids] + [
        {"vendorId": w["vendorId"], "productId": w["productId"]}
        for w in WIRELESS_VID_PIDS
        if w["vendorId"] not in vids
    ]

    # 1. Write src/data/devices.js
    devices_js = f"""// Auto-generated by scripts/extract_devices.py from KZZI RGB Keyboard Cfg.ini & Dev/*/KB.ini
// DO NOT EDIT MANUALLY - re-run `python scripts/extract_devices.py` to regenerate.

export const VENDOR_ID = 0x{vid:04X};
export const PRIMARY_DEVICE_PID = {json.dumps(PRIMARY_USER_PID)};
export const PRESET_PALETTE_COLORS = {js_json(PRESET_PALETTE_COLORS)};
export const WIRELESS_VID_PIDS = {js_json(WIRELESS_VID_PIDS)};
export const WEBHID_FILTERS = {js_json(webhid_filters)};

export const DEVICES = {js_json(devices)};

export const DEVICES_BY_PID = Object.freeze(
  Object.fromEntries(DEVICES.map((dev) => [dev.id, dev]))
);

export const DEVICES_BY_WIRELESS_PID = Object.freeze(
  Object.fromEntries(
    DEVICES.filter((dev) => dev.wirelessPid !== null).map((dev) => [
      dev.wirelessPid.toString(16).toUpperCase().padStart(4, '0'),
      dev,
    ])
  )
);

export const DEVICES_BY_PSD = Object.freeze(
  Object.fromEntries(
    DEVICES.filter((dev) => Array.isArray(dev.psd) && dev.psd.length === 6).map((dev) => [
      dev.psd.map((b) => (b & 0xff).toString(16).padStart(2, '0')).join(':'),
      dev,
    ])
  )
);

/**
 * Normalize a numeric or string PID (e.g. 0x0108, 264, '0108', '0x029b') to 4-char uppercase hex.
 */
export function normalizePid(pid) {{
  if (pid === null || pid === undefined) return '';
  if (typeof pid === 'number' && Number.isFinite(pid)) {{
    return (pid & 0xffff).toString(16).toUpperCase().padStart(4, '0');
  }}
  const s = String(pid).trim().replace(/^0x/i, '').toUpperCase();
  return s ? s.padStart(4, '0') : '';
}}

/**
 * Lookup device metadata by USB PID or wireless receiver PID.
 */
export function getDeviceByPid(pid) {{
  const key = normalizePid(pid);
  if (!key) return null;
  return DEVICES_BY_PID[key] || DEVICES_BY_WIRELESS_PID[key] || null;
}}

/**
 * Lookup wireless/tri-mode device metadata by 6-byte Psd handshake array (from cmd=0x05, offset=6).
 */
export function getDeviceByPsd(psdBytes) {{
  if (!psdBytes || psdBytes.length < 6) return null;
  const key = Array.from(psdBytes.slice(0, 6))
    .map((b) => (Number(b) & 0xff).toString(16).padStart(2, '0'))
    .join(':');
  return DEVICES_BY_PSD[key] || null;
}}
"""
    (OUT_DIR / "devices.js").write_text(devices_js, encoding="utf-8")

    # 2. Write src/data/layouts.js
    layouts_js = f"""// Auto-generated by scripts/extract_devices.py from KZZI RGB Keyboard Dev/*/KB.ini
// Contains normalized physical key coordinates, labels, matrix indices, and FN layers for all 55 models.

import {{ normalizePid, DEVICES_BY_WIRELESS_PID }} from './devices.js';

export const LAYOUTS = {js_json(layouts)};

/**
 * Lookup full physical keyboard layout by USB PID or wireless receiver PID.
 */
export function getLayoutByPid(pid) {{
  const key = normalizePid(pid);
  if (!key) return null;
  if (LAYOUTS[key]) return LAYOUTS[key];
  const wirelessDev = DEVICES_BY_WIRELESS_PID[key];
  return wirelessDev ? LAYOUTS[wirelessDev.id] || null : null;
}}
"""
    (OUT_DIR / "layouts.js").write_text(layouts_js, encoding="utf-8")

    # 3. Write src/data/i18n.js
    combined_sc, combined_en, ui_sc, ui_en, led_mode_names = build_i18n_payload(
        text_sc, text_en, led_sc, led_en
    )
    i18n_js = f"""// Auto-generated by scripts/extract_devices.py from Text/sc/text.xml, Text/en/text.xml & Dev/*/led.xml

export const RAW_TEXT_XML = {{
  sc: {js_json(text_sc)},
  en: {js_json(text_en)},
}};

export const RAW_LED_XML = {{
  sc: {js_json(led_sc)},
  en: {js_json(led_en)},
}};

export const LED_MODE_NAMES = {js_json(led_mode_names)};

export const UI_STRINGS = {{
  sc: {js_json(ui_sc)},
  en: {js_json(ui_en)},
}};

export const I18N = {{
  sc: {js_json(combined_sc)},
  en: {js_json(combined_en)},
}};

/**
 * Translate a key (`tc_*` from text.xml/led.xml or `nav.*`/`header.*` from M HUB UI) in 'sc' or 'en'.
 */
export function t(key, lang = 'sc', fallback = '') {{
  const dict = I18N[lang] || I18N.sc;
  if (key in dict && dict[key] !== '') return dict[key];
  if (key in I18N.sc && I18N.sc[key] !== '') return I18N.sc[key];
  return fallback || key;
}}
"""
    (OUT_DIR / "i18n.js").write_text(i18n_js, encoding="utf-8")

    # 4. Write src/data/keyActionsCatalog.js
    categories, actions, modifier_bits, vk_to_hid, hid_to_vk = build_key_actions_catalog(
        text_sc, text_en
    )
    key_actions_js = f"""// Auto-generated by scripts/extract_devices.py
// Categorized assignable key actions catalog + VK/HID/DOM lookup helpers for M HUB Web.

export const KEY_ACTION_CATEGORIES = {js_json(categories)};

export const MODIFIER_BITS = {js_json(modifier_bits)};

export const VK_TO_HID_MAP = {js_json(vk_to_hid)};

export const HID_TO_VK_MAP = {js_json(hid_to_vk)};

export const KEY_ACTIONS = {js_json(actions)};

export const KEY_ACTIONS_BY_ID = Object.freeze(
  Object.fromEntries(KEY_ACTIONS.map((a) => [a.id, a]))
);

export const KEY_ACTIONS_BY_VK = Object.freeze(
  Object.fromEntries(
    KEY_ACTIONS.filter((a) => a.kzziTuple[0] === 0x02 && a.vkCode > 0).map((a) => [a.vkCode, a])
  )
);

export const DOM_CODE_TO_ACTION = Object.freeze(
  Object.fromEntries(
    KEY_ACTIONS.filter((a) => a.domCode).map((a) => [a.domCode, a])
  )
);

const TUPLE_KEY_MAP = new Map(
  KEY_ACTIONS.map((a) => [
    `${{a.kzziTuple[0]}}:${{a.kzziTuple[1]}}:${{a.kzziTuple[2] >>> 0}}`,
    a,
  ])
);

export function getActionById(id) {{
  return KEY_ACTIONS_BY_ID[id] || null;
}}

export function getActionByVk(vk) {{
  return KEY_ACTIONS_BY_VK[Number(vk)] || null;
}}

export function getActionByDomCode(code) {{
  return DOM_CODE_TO_ACTION[code] || null;
}}

export function getActionByHidUsage(hidUsage) {{
  const vk = HID_TO_VK_MAP[Number(hidUsage)];
  return vk ? getActionByVk(vk) : null;
}}

export function getActionByTuple(type, code1 = 0, code2 = 0) {{
  const t = Number(type) & 0xff;
  const c1 = Number(code1) >>> 0;
  const c2 = Number(code2) >>> 0;
  if (t === 0x00) return KEY_ACTIONS_BY_ID.key_disabled || null;
  if (t === 0x0a) return KEY_ACTIONS_BY_ID.macro_trigger || null;
  const exact = TUPLE_KEY_MAP.get(`${{t}}:${{c1}}:${{c2}}`);
  if (exact) return exact;
  if (t === 0x02) {{
    return getActionByVk(c1) || getActionByVk(c2 & 0xff);
  }}
  return null;
}}

/**
 * Format a human-readable bilingual label for an action definition or raw KZZI tuple / binding object.
 */
export function formatActionLabel(actionOrBinding, lang = 'sc') {{
  if (!actionOrBinding) return lang === 'en' ? 'Unassigned' : '未分配';
  if (typeof actionOrBinding === 'string') {{
    const byId = getActionById(actionOrBinding);
    if (byId) return lang === 'en' ? byId.labelEn : byId.labelSc;
    return actionOrBinding;
  }}
  if (actionOrBinding.labelSc || actionOrBinding.labelEn) {{
    return lang === 'en'
      ? actionOrBinding.labelEn || actionOrBinding.labelSc
      : actionOrBinding.labelSc || actionOrBinding.labelEn;
  }}
  const tuple = Array.isArray(actionOrBinding)
    ? actionOrBinding
    : Array.isArray(actionOrBinding.kzziTuple)
      ? actionOrBinding.kzziTuple
      : [actionOrBinding.type ?? 0, actionOrBinding.code1 ?? 0, actionOrBinding.code2 ?? 0];

  const [t, c1, c2] = tuple.map((n) => Number(n) >>> 0);
  if (t === 0x00) return lang === 'en' ? 'Disabled' : '禁用按键';
  if (t === 0x0a) {{
    const macIdx = (c2 & 0xff) || c1 || 1;
    return lang === 'en' ? `Macro #${{macIdx}}` : `宏 #${{macIdx}}`;
  }}

  const exact = getActionByTuple(t, c1, c2);
  if (exact) {{
    return lang === 'en' ? exact.labelEn : exact.labelSc;
  }}

  // Combo key decoding: type=0x09, code1=0x01, code2=(modMask << 16) | hidUsage
  if (t === 0x09 && c1 === 0x01 && (c2 >>> 24) === 0x00) {{
    const modMask = (c2 >>> 16) & 0xff;
    const hidU = c2 & 0xff;
    const modNames = MODIFIER_BITS.filter((m) => modMask & m.bit).map((m) => m.label);
    const targetAct = getActionByHidUsage(hidU) || getActionByVk(hidU);
    const targetLbl = targetAct ? targetAct.shortLabel : `0x${{hidU.toString(16).toUpperCase()}}`;
    return [...modNames, targetLbl].join(' + ');
  }}

  // Combo key via type=0x02 with modifier bits in c1 and VK in c2
  if (t === 0x02 && c2 > 0 && c1 > 0) {{
    const modNames = MODIFIER_BITS.filter((m) => c1 & m.bit).map((m) => m.label);
    const targetAct = getActionByVk(c2 & 0xff);
    const targetLbl = targetAct ? targetAct.shortLabel : `0x${{(c2 & 0xff).toString(16).toUpperCase()}}`;
    if (modNames.length > 0) return [...modNames, targetLbl].join(' + ');
  }}

  return `0x${{t.toString(16)}}:0x${{c1.toString(16)}}:0x${{c2.toString(16)}}`;
}}
"""
    (OUT_DIR / "keyActionsCatalog.js").write_text(key_actions_js, encoding="utf-8")

    # 5. Write src/data/index.js
    index_js = """// KZZI M HUB Web - Unified Device Catalog, Keyboard Layouts, Localization & Key Actions Entrypoint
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
"""
    (OUT_DIR / "index.js").write_text(index_js, encoding="utf-8")

    primary_label = layouts[PRIMARY_USER_PID]["name"] if PRIMARY_USER_PID in layouts else devices[0]["name"]
    print(f"Successfully generated ES modules in {OUT_DIR}:")
    print(f"  - devices.js: {len(devices)} device(s) ({', '.join(d['id'] + ':' + d['name'] for d in devices[:5])}{'...' if len(devices) > 5 else ''})")
    print(f"  - layouts.js: {len(layouts)} layout(s), {sum(len(l['keys']) for l in layouts.values())} total key slots (primary={primary_label})")
    print(f"  - i18n.js: sc={len(combined_sc)} strings, en={len(combined_en)} strings")
    print(f"  - keyActionsCatalog.js: {len(categories)} categories, {len(actions)} assignable actions")


if __name__ == "__main__":
    main()
