#!/usr/bin/env python3
"""Build the dust-card atlas (src/particles/assets/smoke-atlas.webp) from HQ's 5x3 smoke spritesheet.

Usage:  python3 scripts/build_smoke_atlas.py <source.png> [--cell 128]

- Source on an opaque white background: alpha = inverted luminance (white -> 0, the grey puff keeps
  its density), normalised so the densest core reaches full alpha.
- Source that already carries alpha (as HQ's delivered RGBA sheet does): that alpha is the density.
- RGB is stored as a neutral grey detail map (the puff's own light/dark wisps, normalised to a
  bright neutral) so the shader can tint and light it; the card colour itself comes from the marble.
- Output keeps the 5x3 grid; each cell is resampled to --cell px (power of two for mip-friendly UVs).
Requires Pillow and NumPy.
"""
import argparse
import os

import numpy as np
from PIL import Image

COLS, ROWS = 5, 3

def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("source")
    ap.add_argument("--cell", type=int, default=128)
    ap.add_argument("--out", default=os.path.join(os.path.dirname(__file__), "..", "src", "particles", "assets", "smoke-atlas.webp"))
    args = ap.parse_args()

    src = Image.open(args.source).convert("RGBA")
    a = np.asarray(src).astype(np.float32) / 255.0
    lum = a[..., 0] * 0.2126 + a[..., 1] * 0.7152 + a[..., 2] * 0.0722
    has_alpha = (a[..., 3] < 0.98).mean() > 0.05
    if has_alpha:
        density = a[..., 3]
    else:
        density = 1.0 - lum
        density = np.clip((density - 0.02) / max(1e-3, np.percentile(density, 99.8) - 0.02), 0.0, 1.0)
    # Neutral detail: relative lightness inside the puff, remapped to 0.55..1 so lighting stays in charge
    inside = density > 0.05
    lo, hi = (np.percentile(lum[inside], 2), np.percentile(lum[inside], 98)) if inside.any() else (0.0, 1.0)
    detail = 0.55 + 0.45 * np.clip((lum - lo) / max(1e-3, hi - lo), 0.0, 1.0)
    # Premultiply-friendly: detail is irrelevant where density is 0; keep it bright to avoid dark fringes in mips
    detail = np.where(density > 0.004, detail, 1.0)
    rgb = (detail * 255.0 + 0.5).astype(np.uint8)
    out = np.dstack([rgb, rgb, rgb, (density * 255.0 + 0.5).astype(np.uint8)])
    img = Image.fromarray(out, "RGBA").resize((COLS * args.cell, ROWS * args.cell), Image.LANCZOS)
    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    if args.out.endswith(".webp"):
        img.save(args.out, quality=82, method=6)  # lossy keeps the soft puffs at ~1/3 of a PNG
    else:
        img.save(args.out, optimize=True)
    print(f"{args.out}: {img.size[0]}x{img.size[1]} ({'alpha' if has_alpha else 'luminance'} source), {os.path.getsize(args.out)} bytes")

if __name__ == "__main__":
    main()
