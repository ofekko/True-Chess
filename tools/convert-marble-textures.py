#!/usr/bin/env python3
"""Convert the marble chess-set albedo textures to WebP for public/assets/textures/marble/.

Usage: python3 tools/convert-marble-textures.py <handoff_dir> [size]

Only the two albedo maps ship. normal.png is a flat normal map (mean 127/127/255, std < 1)
so it adds nothing visible, and map_red.jpg (the source GLB's metallic-roughness texture) is
left out: its red/AO channel is effectively constant (99.7% of texels >= 224) and its
green/blue channels hold the source's roughness/metalness packing (mean metalness ~0.75),
which would make marble look like metal. The runtime uses constant roughness/metalness.
Requires Pillow.
"""
import os
import sys

from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(ROOT, "public", "assets", "textures", "marble")


def main() -> None:
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    src = sys.argv[1]
    size = int(sys.argv[2]) if len(sys.argv) > 2 else 1024
    os.makedirs(OUT_DIR, exist_ok=True)
    for name in ("albedo_white", "albedo_black"):
        img = Image.open(os.path.join(src, name + ".png")).convert("RGB")
        img = img.resize((size, size), Image.LANCZOS)
        dst = os.path.join(OUT_DIR, name + ".webp")
        img.save(dst, "WEBP", quality=86, method=6)
        print(f"{dst}: {os.path.getsize(dst)} bytes ({size}x{size})")


if __name__ == "__main__":
    main()
