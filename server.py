#!/usr/bin/env python3
"""
KZZI M HUB Web - Zero-Dependency Cross-Platform Local WebHID Server
Runs on Windows, macOS, and Linux with Python 3 standard library only.
Serves http://localhost:8765 so Chromium WebHID (navigator.hid) is enabled in a secure context.
"""

from __future__ import annotations

import argparse
import json
import os
import pathlib
import sys
import threading
import time
import urllib.parse
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT_DIR = pathlib.Path(__file__).resolve().parent

MIME_OVERRIDES = {
    ".html": "text/html; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".mjs": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/x-icon",
    ".dct": "application/octet-stream",
    ".dse": "application/octet-stream",
}


def get_local_kzzirgb_dir() -> pathlib.Path | None:
    """Locate read-only local KZZIRGB AppData profile folder if present on Windows."""
    local_appdata = os.environ.get("LOCALAPPDATA")
    if local_appdata:
        candidate = pathlib.Path(local_appdata) / "KZZIRGB"
        if candidate.is_dir():
            return candidate
    home_candidate = pathlib.Path.home() / "AppData" / "Local" / "KZZIRGB"
    if home_candidate.is_dir():
        return home_candidate
    return None


class MHubRequestHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT_DIR), **kwargs)

    def guess_type(self, path: str) -> str:
        ext = pathlib.Path(path).suffix.lower()
        if ext in MIME_OVERRIDES:
            return MIME_OVERRIDES[ext]
        return super().guess_type(path)

    def end_headers(self) -> None:
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.send_header("Access-Control-Allow-Origin", "*")
        super().end_headers()

    def _send_json(self, payload: object, status: int = 200) -> None:
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        req_path = parsed.path

        if req_path == "/api/health":
            self._send_json({
                "ok": True,
                "app": "KZZI M HUB Web",
                "platform": sys.platform,
            })
            return

        if req_path == "/api/local-profiles":
            profiles = []
            kzzi_dir = get_local_kzzirgb_dir()
            if kzzi_dir:
                for sub in sorted(kzzi_dir.iterdir()):
                    if sub.is_dir():
                        files = {}
                        for fname in ("pro.dct", "effect.dse", "curid.dct", "audio.dct"):
                            fpath = sub / fname
                            if fpath.is_file():
                                files[fname] = fpath.stat().st_size
                        if files:
                            profiles.append({
                                "pid": sub.name.upper(),
                                "files": files,
                            })
            self._send_json({"available": bool(profiles), "profiles": profiles})
            return

        if req_path.startswith("/api/local-profile/"):
            parts = [p for p in req_path.split("/") if p]
            # Expected: ['api', 'local-profile', '<pid>', '<filename>']
            if len(parts) == 4:
                _, _, pid, filename = parts
                allowed_files = {"pro.dct", "effect.dse", "curid.dct", "audio.dct"}
                kzzi_dir = get_local_kzzirgb_dir()
                if (
                    kzzi_dir
                    and filename in allowed_files
                    and all(c in "0123456789abcdefABCDEF" for c in pid)
                ):
                    target = None
                    for sub in kzzi_dir.iterdir():
                        if sub.is_dir() and sub.name.lower() == pid.lower():
                            candidate = sub / filename
                            if candidate.is_file():
                                target = candidate
                            break
                    if target is not None:
                        data = target.read_bytes()
                        self.send_response(200)
                        self.send_header("Content-Type", "application/octet-stream")
                        self.send_header("Content-Length", str(len(data)))
                        self.end_headers()
                        self.wfile.write(data)
                        return
            self._send_json({"error": "Local profile file not found"}, status=404)
            return

        if req_path == "/favicon.ico" and not (ROOT_DIR / "favicon.ico").exists():
            self.send_response(204)
            self.end_headers()
            return

        super().do_GET()

    def log_message(self, fmt: str, *args) -> None:
        sys.stdout.write(f"[M HUB] {self.address_string()} - {fmt % args}\n")
        sys.stdout.flush()


class ReusableThreadingHTTPServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True


def main() -> None:
    parser = argparse.ArgumentParser(description="KZZI M HUB Web Local Server")
    parser.add_argument("--host", default="127.0.0.1", help="Bind host (default: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=8765, help="Bind port (default: 8765)")
    parser.add_argument(
        "--no-browser",
        action="store_true",
        help="Do not automatically open the web browser on startup",
    )
    args = parser.parse_args()

    url = f"http://localhost:{args.port}"
    server = ReusableThreadingHTTPServer((args.host, args.port), MHubRequestHandler)

    print("============================================================")
    print("  KZZI M HUB Web - Cross-Platform WebHID Configurator")
    print(f"  Local URL : {url}")
    print("  Browsers  : Chrome / Edge / Opera / Brave (WebHID enabled)")
    print("  Press Ctrl+C to stop the server.")
    print("============================================================")

    if not args.no_browser:
        def _open():
            time.sleep(0.4)
            try:
                webbrowser.open(url)
            except Exception:
                pass

        threading.Thread(target=_open, daemon=True).start()

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n[M HUB] Shutting down server...")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
