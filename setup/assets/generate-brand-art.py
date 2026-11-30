"""Regenerate the terminal artwork from suitup.mini.png (requires ImageMagick)."""

import json
import subprocess
import sys
from pathlib import Path

ASSETS = Path(__file__).resolve().parent
SOURCE = ASSETS.parent.parent / "suitup.mini.png"
BOUNDS = (158, 156, 883, 886)
COLUMNS = 36
ROWS = 17


def rgb(path):
    return subprocess.check_output(["magick", str(path), "-depth", "8", "rgb:-"])


source = rgb(SOURCE)
left, top, right, bottom = BOUNDS
width, height = right - left, bottom - top
assert len(source) == 1024 * 1024 * 3


def offset(x, y):
    return (y * 1024 + x) * 3


def source_pixel(x, y):
    start = offset(x, y)
    return source[start:start + 3]


sleeve_color = source_pixel(855, 765)
art = bytearray()
for y in range(top, bottom):
    for x in range(left, right):
        pixel = source_pixel(x, y)
        # The off-white cuff ends at x=739. Keep the outside antialiased
        # border and the cufflink, including its lighter antialiased pixels.
        button = 784 <= x <= 837 and 797 <= y <= 848 and pixel[0] >= 130
        if 740 <= x < 882 and 657 <= y < 883 and not button:
            pixel = sleeve_color
        art.extend(pixel)


def cell(x, y):
    # Sample whole cell centers from the actual raster. Half-block glyphs
    # expose the opposite color at their edges in terminals such as Terminal.app.
    px = (2 * x + 1) * width // (2 * COLUMNS)
    py = (2 * y + 1) * height // (2 * ROWS)
    start = (py * width + px) * 3
    return art[start:start + 3].hex()


cells = "[\n" + ",\n".join(
    "  " + json.dumps([cell(x, y) for x in range(COLUMNS)])
    for y in range(ROWS)
) + "\n]\n"
image = ASSETS / "brand-art.png"
grid = ASSETS / "brand-art-cells.json"
if sys.argv[1:] == ["--check"]:
    assert rgb(image) == art, "PNG pixels differ from the source crop with the flat sleeve"
    assert grid.read_text() == cells, "Terminal cells differ from the source raster samples"
else:
    assert not sys.argv[1:], "Usage: generate-brand-art.py [--check]"
    subprocess.run(
        ["magick", "-size", f"{width}x{height}", "-depth", "8", "rgb:-",
         "-strip", "-define", "png:color-type=3", "-define", "png:exclude-chunks=date,time", str(image)],
        input=art,
        check=True,
    )
    assert rgb(image) == art, "PNG encoding changed pixels"
    grid.write_text(cells)
