from __future__ import annotations

import argparse
import json
import os
import subprocess
import threading
import time
import urllib.request
import webbrowser
from pathlib import Path

import uvicorn
from . import __version__


def parse_args() -> argparse.Namespace:
    # Keep CLI help ASCII-safe for legacy Windows consoles using cp1252.
    parser = argparse.ArgumentParser(description="Run EV3 / SPIKE Control Web locally")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--page", choices=("/", "/spike"), default="/")
    parser.add_argument(
        "--open",
        action="store_true",
        help="Open Chrome (or the default browser) after the server is ready",
    )
    return parser.parse_args()


def open_when_ready(host: str, port: int, page: str) -> None:
    """Open the operator browser only after this app is serving requests."""
    browser_host = "127.0.0.1" if host == "0.0.0.0" else host
    base = f"http://{browser_host}:{port}"
    for _ in range(60):
        try:
            with urllib.request.urlopen(f"{base}/api/health", timeout=0.5) as response:
                data = json.load(response)
            if data.get("appVersion") != __version__ or data.get("protocolVersion") != "1":
                time.sleep(0.5)
                continue
            for variable in ("ProgramFiles", "ProgramFiles(x86)", "LocalAppData"):
                root = os.getenv(variable)
                if not root:
                    continue
                chrome = Path(root) / "Google/Chrome/Application/chrome.exe"
                if chrome.is_file():
                    subprocess.Popen([str(chrome), f"{base}{page}"])
                    return
            webbrowser.open(f"{base}{page}")
            return
        except (OSError, ValueError):
            time.sleep(0.5)


def main() -> None:
    args = parse_args()
    if args.open:
        threading.Thread(target=open_when_ready, args=(args.host, args.port, args.page), daemon=True).start()
    uvicorn.run("ev3_control_web.app:app", host=args.host, port=args.port)


if __name__ == "__main__":
    main()
