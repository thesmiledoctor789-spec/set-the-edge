#!/usr/bin/env python3
"""Writes the Set the Edge favicon and app icons into every app's public folder.

The SE monogram below is the same drawing as BrandLogo in lib/brand. Run this
after changing the mark or its colors:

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

BARS = """<g transform="translate(5 0) skewX(-14)">
    <rect x="3" y="9" width="15.5" height="5" fill="{ink}"/>
    <rect x="3" y="9" width="5" height="13.5" fill="{ink}"/>
    <rect x="3" y="17.5" width="15.5" height="5" fill="{ink}"/>
    <rect x="13.5" y="17.5" width="5" height="13.5" fill="{ink}"/>
    <rect x="3" y="26" width="15.5" height="5" fill="{ink}"/>
    <rect x="21.5" y="9" width="15.5" height="5" fill="{accent}"/>
    <rect x="21.5" y="17.5" width="13" height="5" fill="{ink}"/>
    <rect x="21.5" y="26" width="15.5" height="5" fill="{ink}"/>
  </g>"""


def badge(radius=9):
    """Cream SE on a green rounded square: readable on light and dark tabs."""
    return (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40" fill="none">\n'
        f'  <rect width="40" height="40" rx="{radius}" fill="{GREEN}"/>\n  '
        + BARS.format(ink=CREAM, accent=ORANGE)
        + "\n</svg>\n"
    )


def mark():
    """Green and orange SE on a transparent background, for light pages."""
    return (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40" fill="none">\n  '
        + BARS.format(ink=GREEN, accent=ORANGE)
        + "\n</svg>\n"
    )


def png(svg, size, path):
    cairosvg.svg2png(bytestring=svg.encode(), write_to=str(path), output_width=size, output_height=size)


ROOT = pathlib.Path(__file__).resolve().parents[2]
# Apps that share DraftIQu's icon file set.
SUITE_APPS = ["main-menu", "draft-assistant", "redraft", "record-predictor", "vegas-value"]
PNG_SIZES = {
    "favicon-16x16.png": 16,
    "favicon-32x32.png": 32,
    "favicon.png": 256,
    "apple-touch-icon.png": 180,
    "icon-192.png": 192,
    "icon-512.png": 512,
}

# The canonical copy that each app's favicon.svg must match (checked by
# artifacts/main-menu/tests/brand-assets.test.mjs).
(ROOT / "lib" / "brand" / "assets" / "se-mark.svg").write_text(badge())

for app in SUITE_APPS:
    public = ROOT / "artifacts" / app / "public"
    (public / "favicon.svg").write_text(badge())
    (public / "logo.svg").write_text(mark())
    for name, size in PNG_SIZES.items():
        # Touch and home-screen icons are full-bleed squares; the device rounds them.
        square = name.startswith(("apple", "icon-"))
        png(badge(radius=0 if square else 9), size, public / name)

# Did It Hit? keeps its own smaller file set, including a .ico.
public = ROOT / "artifacts" / "did-it-hit" / "public"
(public / "favicon.svg").write_text(badge())
png(badge(radius=0), 180, public / "apple-touch-icon.png")
png(badge(radius=0), 192, public / "icon-192.png")
png(badge(radius=0), 512, public / "icon-512.png")
buffer = io.BytesIO()
cairosvg.svg2png(bytestring=badge().encode(), write_to=buffer, output_width=64, output_height=64)
Image.open(buffer).save(public / "favicon.ico", sizes=[(16, 16), (32, 32), (48, 48), (64, 64)])

print("Icons written for", ", ".join(SUITE_APPS + ["did-it-hit"]))
