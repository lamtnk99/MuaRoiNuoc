"""Import the supplied heritage page and extract embedded image assets.

This is intentionally a build-time helper. The source file in Downloads is
never modified; the generated Jinja template and static assets live in the app.
"""

from __future__ import annotations

import base64
import hashlib
import re
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
SOURCE = Path.home() / "Downloads" / "index.html"
TEMPLATE = ROOT / "ev3_control_web" / "templates" / "index.html"
MEDIA_DIR = ROOT / "ev3_control_web" / "static" / "media" / "heritage"

DATA_URI = re.compile(r"data:image/(?P<kind>png|jpeg);base64,(?P<data>[A-Za-z0-9+/=]+)")


def import_page() -> None:
    html = SOURCE.read_text(encoding="utf-8-sig")
    MEDIA_DIR.mkdir(parents=True, exist_ok=True)

    seen: dict[str, str] = {}

    def extract(match: re.Match[str]) -> str:
        raw = base64.b64decode(match.group("data"))
        digest = hashlib.sha256(raw).hexdigest()[:16]
        ext = "jpg" if match.group("kind") == "jpeg" else "png"
        filename = f"{digest}.{ext}"
        if filename not in seen:
            (MEDIA_DIR / filename).write_bytes(raw)
            seen[filename] = filename
        return f"/static/media/heritage/{filename}"

    html = DATA_URI.sub(extract, html)
    html = re.sub(
        r'<link rel="preconnect" href="https://fonts\.googleapis\.com">\s*'
        r'<link rel="preconnect" href="https://fonts\.gstatic\.com" crossorigin>\s*'
        r'<link href="https://fonts\.googleapis\.com[^>]+>\s*',
        "",
        html,
    )
    head_assets = """
<meta name="theme-color" content="#06110E">
<link rel="icon" href="/static/favicon.svg?v={{ app_version }}" type="image/svg+xml">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="stylesheet" href="/static/fonts/fonts.css?v={{ app_version }}">
<link rel="stylesheet" href="/static/css/heritage-control.css?v={{ app_version }}">
<script type="module" src="/static/js/heritage-main.js?v={{ app_version }}"></script>
""".strip()
    html = html.replace("</head>", f"{head_assets}\n</head>", 1)
    TEMPLATE.write_text(html, encoding="utf-8", newline="\n")
    print(f"Imported {SOURCE.name}: {len(seen)} images -> {MEDIA_DIR}")


if __name__ == "__main__":
    import_page()
