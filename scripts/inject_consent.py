#!/usr/bin/env python3
"""Keep consent.js on the right pages, and only the right pages.

Sibling of scripts/inject_attribution.py and scripts/bot/inject_widget.py, but
this one is a privacy control as well as a coverage tag. It fails both ways:

  a marketing page without the tag has no banner, GA or Pixel, silently
  a private page WITH the tag can hand a person's URL to Google and Meta

  python3 scripts/inject_consent.py            # apply the policy below
  python3 scripts/inject_consent.py --check    # report drift, change nothing

`--check` exits non-zero on drift and gates CI (.github/workflows/asset-versions.yml).
It also fails if anything but assets/js/consent.js references the Meta Pixel,
or loads a Google tag, if a tag carries a bad click event, if the CSP stops
allowing the Pixel, if a page with the tag gains a login or a file picker, if
the notices or banner lose what they must tell people about the Pixel, if the
banner stops naming Google advertising under Marketing, or if a Google Ads or
Tag Manager id appears in consent.js (the only Google id on this site is the
Analytics one). What Google is told for each choice is proven by
scripts/test-consent-events.mjs.

The default is deliberate: a NEW page is treated as marketing and must carry
the tag. Deciding a page is private means adding it to EXCLUDE with a reason.

This script owns PRESENCE and data-* attributes, never the ?v= query, which
belongs to scripts/asset-versions.mjs. Inject bare, then run
`node scripts/asset-versions.mjs` to stamp any newly added tag.

Generated pages carry the tag in their generator, so a rebuild cannot drop it:
scripts/coa/build.py (coa/), scripts/build-notes.py (notes/). index.html copies
its head from classic.html (scripts/landing/build.py).
"""

from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

SITE = Path(__file__).resolve().parents[1]
TAG_RE = re.compile(
    r'[ \t]*<script\b[^>]*?\bsrc="(/assets/js/consent\.js[^"]*)"([^>]*)></script>\n?'
)
COMMENT_RE = re.compile(r'[ \t]*<!-- Consent-gated[^>]*?-->\n?')
SKIP_DIRS = (".git/", ".claude/", "node_modules/", "legacy/", "docs/", "scripts/", "netlify/")

# Never load GA or the Pixel here. Both send the full URL and referrer, so the
# test is what the URL or the page says about a person, not whether the page is
# indexed. A page in here must not gain the tag or any data-fb-* attribute.
EXCLUDE = {
    "coa/index.html": "the visitor's name, title, statement and image of their work sit on this "
                      "page once filled in, it promises they stay on the device, and Meta's AI "
                      "may read what a pixel page shows",
    "claim/index.html": "the certificate payload (artist, title, image hash) sits in the URL "
                        "fragment, and the Pixel sends location.href with the fragment on it",
    "delete-account.html": "data-subject right in progress; no tracking on someone leaving",
    "r/index.html": "/r/{code} puts a member's referral code in the path, identifying the inviter",
    "404.html": "the URL is whatever was typed or mis-pasted, tokens included; not a marketing page",
}
EXCLUDE_PREFIXES = {
    "cert/": "public certificate records of a named artist's work, not marketing",
}

# Policy pages: no banner over legal text, preferences centre only.
MANAGE_ONLY = {
    "ai-disclosure.html",
    "community-guidelines.html",
    "cookies.html",
    "legacy-disclaimer.html",
    "privacy.html",
    "refunds.html",
    "terms.html",
}

# Key product, pricing and COA guide pages fire ViewContent. The value is a fixed
# label sent as content_name, never anything from the visitor or the URL.
VIEW_CONTENT = {
    "index.html": "home",
    "classic.html": "home",
    "features.html": "features",
    "artists.html": "artists",
    "galleries.html": "galleries",
    "sell.html": "sell",
    "compare/art-galleria-alternative.html": "compare-art-galleria",
    "compare/artwork-archive-alternative.html": "compare-artwork-archive",
    "compare/artwork-archive-vs-art-galleria.html": "compare-artwork-archive-vs-art-galleria",
    "coa/painting/index.html": "coa-painting",
    "coa/photography/index.html": "coa-photography",
    "coa/prints/index.html": "coa-prints",
    "coa/sculpture/index.html": "coa-sculpture",
}

# Only consent.js may touch the Pixel or gtag, or load a Google tag. Any of them in
# a page would bypass the opt-in and the consent signals Google is sent.
PIXEL_REF_RE = re.compile(r'\bfbq\b|\b_fbq\b|fbevents|connect\.facebook\.net|facebook\.com/tr\b|\bgtag\s*\('
                          r'|googletagmanager\.com')
CLICK_RE = re.compile(r'\bdata-fb-click="([^"]*)"')
FB_ATTR_RE = re.compile(r'\bdata-fb-(?:click|events|content)\b')
FOOTER_RE = re.compile(r'<footer\b')
EVENT_NAME_RE = re.compile(r'^[A-Za-z][A-Za-z0-9]{1,39}$')
# Meta's AI may read what a pixel page shows, and the notices say these pages have
# no login. A login, or a tool showing a visitor's own file, belongs in EXCLUDE.
PRIVATE_INPUT_RE = re.compile(r'<input\b[^>]*\btype="(?:password|file)"')

# Netlify Forms keeps only fields present in the deployed HTML, so every Netlify
# form carries these empty hidden fields. consent.js fills them on submit only after
# a marketing yes; netlify/functions/submission-created.mjs reads them to send the
# server copy of Lead (scripts/meta/capi.mjs). A form without them sends no server Lead.
META_FIELDS = ("meta_event_id", "meta_consent", "meta_fbp", "meta_fbc")
FORM_NAME_RE = re.compile(r'^([ \t]*)<input type="hidden" name="form-name" value="[^"]*">\n', re.M)
NETLIFY_FORM_RE = re.compile(r'<form\b[^>]*\bdata-netlify="true"[^>]*>(.*?)</form>', re.S)


def missing_meta_fields(text: str) -> list[str]:
    return sorted({f for body in NETLIFY_FORM_RE.findall(text) for f in META_FIELDS
                   if f'name="{f}"' not in body})


def add_meta_fields(text: str) -> str:
    def fix(m: re.Match) -> str:
        if all(f'name="{f}"' in text[m.end():m.end() + 600] for f in META_FIELDS):
            return m.group(0)
        pad = m.group(1)
        return m.group(0) + "".join(f'{pad}<input type="hidden" name="{f}" value="">\n' for f in META_FIELDS)
    return FORM_NAME_RE.sub(fix, text)


# (CSP directive, host) pairs the Pixel needs. _headers is the only CSP here.
CSP_NEEDS = (
    ("script-src", "https://connect.facebook.net"),
    ("connect-src", "https://www.facebook.com"),
    ("img-src", "https://www.facebook.com"),
)


# What each surface must keep saying, and what must not come back: the features
# are on in Events Manager whether or not the words are here.
PIXEL_DISCLOSURE = (
    "Extra page details.",
    "read details from the page you are viewing",
    "Measuring ads on your device.",
    "Our pages that carry the pixel have no such login",
    "We do not add your name, email address or anything you type",
    "Automatic button and page data.",
    "It does not send what you type into a form.",
)
SWITCHED_OFF = "automatic form and button capture"
NOTICE_NEEDS = {
    "privacy.html": PIXEL_DISCLOSURE,
    "cookies.html": PIXEL_DISCLOSURE,
    # Marketing is the tick that lets Google use a visit for advertising, so the
    # banner has to name Google there, not only Meta.
    "assets/js/consent.js": ("details from those pages", "the Meta Pixel and Google advertising"),
}
NOTICE_BANNED = {
    "privacy.html": ("We do not send Meta your name", "limited browsing data", "limited website browsing data",
                     SWITCHED_OFF, "tracking technologies inside the Atteste application"),
    "cookies.html": ("We do not send Meta your name", SWITCHED_OFF, "does not use any analytics cookies",
                     "contains no advertising technologies"),
    # A yes stored before Marketing named Google must not count (v1, v2). No Google
    # Ads or Tag Manager tag belongs on this site (Charl, 2026-11-12).
    "assets/js/consent.js": ("var STORAGE_KEY = 'atteste_consent_v1'", "var STORAGE_KEY = 'atteste_consent_v2'",
                             "'autoConfig', false", "AW-", "GTM-"),
}


def exclusion(rel: str) -> str | None:
    if rel in EXCLUDE:
        return EXCLUDE[rel]
    for prefix, reason in EXCLUDE_PREFIXES.items():
        if rel.startswith(prefix):
            return reason
    return None


def wanted_attrs(rel: str) -> str:
    """The attributes this page's tag must carry, in canonical order."""
    if rel in MANAGE_ONLY:
        return " data-manage-only"
    if rel == "thanks.html":
        return ' data-fb-events="Lead"'
    if rel in VIEW_CONTENT:
        return f' data-fb-events="ViewContent" data-fb-content="{VIEW_CONTENT[rel]}"'
    return ""


def audit_page(rel: str, text: str) -> list[str]:
    """Every way this page disagrees with the policy."""
    problems = []
    match = TAG_RE.search(text)

    if exclusion(rel):
        if match:
            problems.append(f"forbidden   {rel}: loads consent.js ({exclusion(rel)})")
        if FB_ATTR_RE.search(text):
            problems.append(f"forbidden   {rel}: carries a data-fb-* attribute")
    else:
        if not match:
            problems.append(f"missing     {rel}: no consent.js")
        elif match.group(2).rstrip() != wanted_attrs(rel):
            problems.append(f"attributes  {rel}: has '{match.group(2).strip()}', "
                            f"policy wants '{wanted_attrs(rel).strip()}'")
        if PRIVATE_INPUT_RE.search(text):
            problems.append(f"private-ui  {rel}: a login or file picker on a page with the tag; "
                            "the Pixel may read what it shows, so it belongs in EXCLUDE")
        if not FOOTER_RE.search(text):
            problems.append(f"no-footer   {rel}: consent.js adds the Cookie preferences link "
                            "to the <footer>, and this page has none")

    for field in missing_meta_fields(text):
        problems.append(f"form        {rel}: a Netlify form lacks the hidden {field} field")
    for name in CLICK_RE.findall(text):
        if not EVENT_NAME_RE.match(name):
            problems.append(f"click       {rel}: bad event name {name!r}")
    if PIXEL_REF_RE.search(text):
        problems.append(f"pixel-ref   {rel}: references the Pixel or gtag outside consent.js")
    return problems


def audit_script(rel: str, text: str) -> list[str]:
    if rel == "assets/js/consent.js" or not PIXEL_REF_RE.search(text):
        return []
    return [f"pixel-ref   {rel}: references the Pixel or gtag outside consent.js"]


def audit_csp(headers: str) -> list[str]:
    match = re.search(r'Content-Security-Policy:(.*)', headers)
    if not match:
        return []  # no CSP means nothing to allow
    directives = {d.strip().split(" ")[0]: d for d in match.group(1).split(";")}
    return [f"csp         _headers: {name} must allow {host}"
            for name, host in CSP_NEEDS if host not in directives.get(name, "")]


def audit_notice(rel: str, text: str) -> list[str]:
    flat = " ".join(text.split())
    problems = [f"disclosure  {rel}: must say {need!r}" for need in NOTICE_NEEDS[rel] if need not in flat]
    problems += [f"disclosure  {rel}: must not say {bad!r}" for bad in NOTICE_BANNED[rel] if bad in flat]
    return problems


def apply(rel: str, path: Path) -> str:
    """Return 'added' | 'removed' | 'updated' | 'ok' | 'no-head'."""
    text = path.read_text(encoding="utf-8")
    if missing_meta_fields(text):
        fixed = add_meta_fields(text)
        if fixed != text:
            path.write_text(fixed, encoding="utf-8")
            text = fixed
    match = TAG_RE.search(text)

    if exclusion(rel):
        if not match:
            return "ok"
        path.write_text(COMMENT_RE.sub("", TAG_RE.sub("", text)), encoding="utf-8")
        return "removed"
    if not match:
        if "</head>" not in text:
            return "no-head"
        tag = f'<script defer src="/assets/js/consent.js"{wanted_attrs(rel)}></script>\n'
        path.write_text(text.replace("</head>", tag + "</head>", 1), encoding="utf-8")
        return "added"
    if match.group(2).rstrip() != wanted_attrs(rel):
        tag = f'<script defer src="{match.group(1)}"{wanted_attrs(rel)}></script>\n'
        path.write_text(text[:match.start()] + tag + text[match.end():], encoding="utf-8")
        return "updated"
    return "ok"


def pages() -> list[tuple[str, Path]]:
    out = []
    for path in sorted(SITE.rglob("*.html")):
        rel = path.relative_to(SITE).as_posix()
        if not rel.startswith(SKIP_DIRS):
            out.append((rel, path))
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true", help="report drift, change nothing")
    args = ap.parse_args()

    if not args.check:
        counts: dict[str, int] = {}
        for rel, path in pages():
            result = apply(rel, path)
            counts[result] = counts.get(result, 0) + 1
            if result != "ok":
                print(f"  {result:<8} {rel}")
        print("\n" + "  ".join(f"{k}={v}" for k, v in sorted(counts.items())))
        print("Now run: node scripts/asset-versions.mjs")
        return

    problems: list[str] = []
    for rel, path in pages():
        problems += audit_page(rel, path.read_text(encoding="utf-8"))
    for path in sorted((SITE / "assets" / "js").glob("*.js")):
        problems += audit_script(path.relative_to(SITE).as_posix(), path.read_text(encoding="utf-8"))
    problems += audit_csp((SITE / "_headers").read_text(encoding="utf-8"))
    for rel in NOTICE_NEEDS:
        problems += audit_notice(rel, (SITE / rel).read_text(encoding="utf-8"))

    if problems:
        print("Consent policy violations:\n  " + "\n  ".join(problems))
        print("\nRun scripts/inject_consent.py to fix tags. A private page belongs in EXCLUDE.")
        sys.exit(1)
    print(f"OK: {len(pages())} pages match the consent policy; Pixel referenced only in consent.js")


if __name__ == "__main__":
    main()
