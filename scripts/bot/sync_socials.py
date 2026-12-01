#!/usr/bin/env python3
"""Copy the footer's social links into Kami's floating rail.

The one list of Attesté's social profiles is the footer of classic.html (see
scripts/inject_social.py, which spreads it to every page footer). The floating
rail in assets/js/chat-widget.js must show the same accounts with the same
icons, so it is generated from that footer, never typed by hand.

  python3 scripts/bot/sync_socials.py           rewrite the block in chat-widget.js
  python3 scripts/bot/sync_socials.py --check   exit 1 if the block has drifted

After a rewrite, run `node scripts/asset-versions.mjs` (chat-widget.js is
content-hashed and served immutable).
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

SITE = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(SITE / "scripts"))
import inject_social  # noqa: E402  (the footer is its source of truth too)

WIDGET = SITE / "assets/js/chat-widget.js"
BLOCK_RE = re.compile(r"(/\* socials:start \*/\n)(.*?)(\s*/\* socials:end \*/)", re.S)

HREF = re.compile(r'href="([^"]+)"')
LABEL = re.compile(r'aria-label="([^"]+)"')
PATH = re.compile(r'<path d="([^"]+)"')


def socials() -> list[dict]:
    out = []
    for a in inject_social.anchors():
        name = LABEL.search(a).group(1)
        out.append({
            # "X (formerly Twitter)" is right for a footer label, long for a tooltip.
            "name": "X" if name.startswith("X ") else name,
            "url": HREF.search(a).group(1),
            "path": PATH.search(a).group(1),
        })
    return out


def render(items: list[dict]) -> str:
    rows = ",\n".join("    " + json.dumps(i, ensure_ascii=False) for i in items)
    return f"  var SOCIALS = [\n{rows}\n  ];"


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true")
    args = ap.parse_args()

    src = WIDGET.read_text(encoding="utf-8")
    m = BLOCK_RE.search(src)
    if not m:
        sys.exit("sync_socials: no /* socials:start */ … /* socials:end */ block in chat-widget.js")
    want = render(socials())
    if m.group(2) == want:
        print(f"sync_socials: rail matches the footer ({len(socials())} accounts)")
        return
    if args.check:
        print("sync_socials: the rail in assets/js/chat-widget.js differs from the footer of classic.html.")
        print("Run: python3 scripts/bot/sync_socials.py && node scripts/asset-versions.mjs")
        sys.exit(1)
    WIDGET.write_text(src[: m.start(2)] + want + src[m.end(2):], encoding="utf-8")
    print(f"sync_socials: wrote {len(socials())} accounts into chat-widget.js")


if __name__ == "__main__":
    main()
