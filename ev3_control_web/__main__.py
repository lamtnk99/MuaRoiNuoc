from __future__ import annotations

import argparse
import threading
import webbrowser

import uvicorn


def parse_args() -> argparse.Namespace:
    # Keep CLI help ASCII-safe for legacy Windows consoles using cp1252.
    parser = argparse.ArgumentParser(description="Run EV3 Control Web locally")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument(
        "--open",
        action="store_true",
        help="Open the default browser after the server starts",
    )
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    if args.open:
        threading.Timer(1.0, webbrowser.open, args=(f"http://{args.host}:{args.port}",)).start()
    uvicorn.run("ev3_control_web.app:app", host=args.host, port=args.port)


if __name__ == "__main__":
    main()
