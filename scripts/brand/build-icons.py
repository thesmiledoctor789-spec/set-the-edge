#!/usr/bin/env python3
"""Writes the Set the Edge favicons and app icons into every app's public folder.

Two marks, both the same drawings as lib/brand/src/BrandLogo.tsx:

- Browser tab icons are the SE monogram on a TRANSPARENT background. The SVG
  switches its ink between green (light tabs) and cream (dark tabs). The PNG
  and .ico fallbacks cannot switch, so they are solid orange, which shows on
  both.
- Home-screen / app icons are the X's and O's play diagram on solid green.
  Phones need an opaque icon; they fill transparent ones with black.

Run after changing either mark or the colors:

    pip install cairosvg pillow
    python3 scripts/brand/build-icons.py
"""
import io
import pathlib

import cairosvg
from PIL import Image

GREEN = "#163F33"
CREAM = "#FCF9F1"
ORANGE = "#D9652A"

S_PATH = "M18.75 11.5H9.6a4.25 4.25 0 0 0 0 8.5h2.3a4.25 4.25 0 0 1 0 8.5H2.75"
HEAD = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40" fill="none">\n'


def se_adaptive():
    """Transparent SE whose ink follows the browser's light or dark theme."""
    return (
        HEAD
        + "  <style>.s{stroke:%s}.b{fill:%s}@media (prefers-color-scheme:dark){.s{stroke:%s}.b{fill:%s}}</style>\n"
        % (GREEN, GREEN, CREAM, CREAM)
        + '  <g transform="translate(5 0) skewX(-14)">\n'
        + f'    <path class="s" d="{S_PATH}" stroke-width="5"/>\n'
        + f'    <rect x="21.5" y="9" width="15.5" height="5" fill="{ORANGE}"/>\n'
        + '    <rect class="b" x="21.5" y="17.5" width="13" height="5"/>\n'
        + '    <rect class="b" x="21.5" y="26" width="15.5" height="5"/>\n'
        + "  </g>\n</svg>\n"
    )


def se_fixed(ink, accent=ORANGE):
    """Transparent SE in fixed colors."""
    return (
        HEAD
        + '  <g transform="translate(5 0) skewX(-14)">\n'
        + f'    <path d="{S_PATH}" stroke="{ink}" stroke-width="5"/>\n'
        + f'    <rect x="21.5" y="9" width="15.5" height="5" fill="{accent}"/>\n'
        + f'    <rect x="21.5" y="17.5" width="13" height="5" fill="{ink}"/>\n'
        + f'    <rect x="21.5" y="26" width="15.5" height="5" fill="{ink}"/>\n'
        + "  </g>\n</svg>\n"
    )


def app_icon():
    """Cream X's and O's with the orange route arrow, on full-bleed green."""
    return (
        HEAD
        + f'  <rect width="40" height="40" fill="{GREEN}"/>\n'
        + '  <g transform="translate(4.5 4.5) scale(.775)">\n'
        + f'    <g stroke="{CREAM}" stroke-width="2.7" stroke-linecap="round">\n'
        + '      <path d="M3.8 15.8l5.4 5.4M9.2 15.8l-5.4 5.4"/>\n'
        + '      <path d="M11.8 7.8l5.4 5.4M17.2 7.8l-5.4 5.4"/>\n'
        + '      <path d="M22.3 3.8l5.4 5.4M27.7 3.8l-5.4 5.4"/>\n'
        + '      <circle cx="8.5" cy="29" r="3.1"/><circle cx="17" cy="22.5" r="3.1"/><circle cx="26" cy="18" r="3.1"/>\n'
        + "    </g>\n"
        + f'    <path d="M13 36.5Q31 35.5 34 14" stroke="{ORANGE}" stroke-width="3.2" stroke-linecap="round"/>\n'
        + f'    <path d="M34.2 5.5l5 9.6-11.2-1.4z" fill="{ORANGE}"/>\n'
        + "  </g>\n</svg>\n"
    )


def png(svg, size, path):
    cairosvg.svg2png(bytestring=svg.encode(), write_to=str(path), output_width=size, output_height=size)


ROOT = pathlib.Path(__file__).resolve().parents[2]
SUITE_APPS = ["main-menu", "draft-assistant", "redraft", "record-predictor", "vegas-value"]
TAB_PNGS = {"favicon-16x16.png": 16, "favicon-32x32.png": 32, "favicon.png": 256}
APP_PNGS = {"apple-touch-icon.png": 180, "icon-192.png": 192, "icon-512.png": 512}

tab_svg = se_adaptive()
tab_fallback = se_fixed(ORANGE)

# The canonical copy that each app's favicon.svg must match (checked by
# artifacts/main-menu/tests/brand-assets.test.mjs).
(ROOT / "lib" / "brand" / "assets" / "se-mark.svg").write_text(tab_svg)

for app in SUITE_APPS:
    public = ROOT / "artifacts" / app / "public"
    (public / "favicon.svg").write_text(tab_svg)
    # logo.svg sits on the cream sign-in card, so it is always green.
    (public / "logo.svg").write_text(se_fixed(GREEN))
    for name, size in TAB_PNGS.items():
        png(tab_fallback, size, public / name)
    for name, size in APP_PNGS.items():
        png(app_icon(), size, public / name)

# Did It Hit? keeps its own smaller file set, including a .ico.
public = ROOT / "artifacts" / "did-it-hit" / "public"
(public / "favicon.svg").write_text(tab_svg)
for name, size in APP_PNGS.items():
    png(app_icon(), size, public / name)
buffer = io.BytesIO()
cairosvg.svg2png(bytestring=tab_fallback.encode(), write_to=buffer, output_width=64, output_height=64)
Image.open(buffer).save(public / "favicon.ico", sizes=[(16, 16), (32, 32), (48, 48), (64, 64)])

print("Icons written for", ", ".join(SUITE_APPS + ["did-it-hit"]))
