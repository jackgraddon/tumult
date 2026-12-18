#!/usr/bin/env python3
"""Generate the iOS dark/tinted app icon variants from the default icon.

Reads `AppIcon-512@2x.png` (the full-color default icon) and writes:
  - AppIcon-512@2x-dark.png   — glyph on a transparent background, original colors
  - AppIcon-512@2x-tinted.png — white (grayscale) glyph on a transparent background

These are the variants Apple's docs ask for when adding dark/tinted support
("Provide your tinted app icon as a grayscale image. Provide your dark app
icon with a transparent background so the system-provided background can
show through."). Re-run this whenever the default icon changes.

Requires Pillow (`pip install pillow`).
"""
import sys
from pathlib import Path

from PIL import Image, ImageFilter

HERE = Path(__file__).resolve().parent
ASSET_DIR = HERE.parent / "ios" / "App" / "App" / "Assets.xcassets" / "AppIcon.appiconset"
SRC = ASSET_DIR / "AppIcon-512@2x.png"
DARK = ASSET_DIR / "AppIcon-512@2x-dark.png"
TINTED = ASSET_DIR / "AppIcon-512@2x-tinted.png"


def main() -> int:
    if not SRC.exists():
        print(f"error: default icon not found: {SRC}", file=sys.stderr)
        return 1

    img = Image.open(SRC).convert("RGB")
    w, h = img.size
    pix_src = img.load()

    # Segment the blue glyph: the background is white (255,255,255) with a
    # light-gray grid (~227,231,240) — both have b - r <= ~13. The glyph is
    # ~(92,184,255), b - r ~ 160. Use the difference as a continuous alpha.
    alpha = Image.new("L", (w, h))
    pix_a = alpha.load()
    for y in range(h):
        for x in range(w):
            r, g, b = pix_src[x, y]
            t = (b - r - 20) / 60.0
            t = max(0.0, min(1.0, t))
            pix_a[x, y] = int(round(t * 255))

    # Smooth the edges slightly.
    alpha = alpha.filter(ImageFilter.GaussianBlur(2))

    # Dark variant: original colors, transparent background.
    dark = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    dark.paste(img, (0, 0), alpha)
    dark.save(DARK)

    # Tinted variant: white glyph (grayscale), transparent background.
    tinted = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    white = Image.new("RGBA", (w, h), (255, 255, 255, 255))
    tinted.paste(white, (0, 0), alpha)
    tinted.save(TINTED)

    print(f"wrote {DARK.name}")
    print(f"wrote {TINTED.name}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
