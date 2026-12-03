"""Generate the supplied Sunday Ledger icon sizes, without changing its design."""
from pathlib import Path
import shutil

import resvg_py
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
source = ROOT / "attached_assets/favicon_1793105621009.svg"
svg = ROOT / "favicon.svg"
svg.write_bytes(source.read_bytes())
static = ROOT / "static"
static.mkdir(exist_ok=True)
for size in (512, 180, 32):
    output = ROOT / f"favicon-{size}.png"
    output.write_bytes(resvg_py.svg_to_bytes(svg_path=str(svg), width=size, height=size))
    shutil.copyfile(output, static / output.name)
Image.open(ROOT / "favicon-512.png").save(ROOT / "favicon.ico", sizes=[(16, 16), (32, 32), (48, 48)])
for name in ("favicon.svg", "favicon.ico"):
    shutil.copyfile(ROOT / name, static / name)
