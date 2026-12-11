#!/usr/bin/env python3
"""
Minimalistischer, esoterikfreier Brand-Asset-Generator (Phase 3 / P3.4).

Erzeugt alle App-Icons, Android Adaptive Icons, Splash-Grafiken (Light & Dark),
Favicon sowie eine skalierbare SVG-Vorlage rein mit der Python-Standardbibliothek
(`math`, `struct`, `zlib`) — streng nach `DESIGN_SYSTEM.md`:

- Motiv: Ruhiger, konzentrischer geometrischer Atem-Kreis (keine spirituellen Symbole)
- Farben Light Mode: Naturpapier `#F8F7F4`, Salbeigrün `#2F5D50`, Sanftes Salbei `#E3ECE9`
- Farben Dark Mode:  Wald-Anthrazit `#121715`, Helles Salbei `#6CA896`, Tiefes Salbei `#1F352E`
- Keine `#000000`- oder `#FFFFFF`-Flächen.

Verwendung:
    pipeline/.venv/bin/python pipeline/generate_brand_assets.py
    pipeline/.venv/bin/python pipeline/generate_brand_assets.py --output-dir apps/mobile/assets/images
"""

from __future__ import annotations

import argparse
import math
import os
import struct
import sys
import tempfile
import zlib
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

# Verbindliche Palette aus DESIGN_SYSTEM.md (exakte RGB-Werte)
COLOR_BG_CANVAS_LIGHT = (248, 247, 244)  # #F8F7F4
COLOR_BG_SURFACE_LIGHT = (239, 236, 230)  # #EFECE6
COLOR_BRAND_PRIMARY_LIGHT = (47, 93, 80)  # #2F5D50
COLOR_BRAND_SOFT_LIGHT = (227, 236, 233)  # #E3ECE9
COLOR_TEXT_PRIMARY_LIGHT = (28, 36, 33)  # #1C2421

COLOR_BG_CANVAS_DARK = (18, 23, 21)  # #121715
COLOR_BRAND_PRIMARY_DARK = (108, 168, 150)  # #6CA896
COLOR_BRAND_SOFT_DARK = (31, 53, 46)  # #1F352E

RGBA = tuple[int, int, int, int]
RGB = tuple[int, int, int]

PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_OUTPUT_DIR = REPO_ROOT / "apps" / "mobile" / "assets" / "images"


@dataclass(frozen=True)
class GeneratedAsset:
    filename: str
    width: int
    height: int
    byte_size: int


def _clamp01(value: float) -> float:
    if value <= 0.0:
        return 0.0
    if value >= 1.0:
        return 1.0
    return value


def _smoothstep(edge0: float, edge1: float, x: float) -> float:
    if edge1 == edge0:
        return 1.0 if x >= edge1 else 0.0
    t = _clamp01((x - edge0) / (edge1 - edge0))
    return t * t * (3.0 - 2.0 * t)


def _blend_over(dst: RGBA, src_rgb: RGB, src_alpha: float) -> RGBA:
    """Alpha-Compositing (Porter-Duff source-over) im linearen 0..1-Raum."""
    sa = _clamp01(src_alpha)
    if sa <= 0.0:
        return dst
    da = dst[3] / 255.0
    out_a = sa + da * (1.0 - sa)
    if out_a <= 0.0:
        return (0, 0, 0, 0)

    r = (src_rgb[0] * sa + dst[0] * da * (1.0 - sa)) / out_a
    g = (src_rgb[1] * sa + dst[1] * da * (1.0 - sa)) / out_a
    b = (src_rgb[2] * sa + dst[2] * da * (1.0 - sa)) / out_a
    return (
        max(0, min(255, int(round(r)))),
        max(0, min(255, int(round(g)))),
        max(0, min(255, int(round(b)))),
        max(0, min(255, int(round(out_a * 255.0)))),
    )


def _disc_coverage(dist: float, radius: float, aa: float) -> float:
    """Anti-aliased Deckkraft einer gefüllten Kreisscheibe."""
    return 1.0 - _smoothstep(radius - aa, radius + aa, dist)


def _ring_coverage(dist: float, radius: float, half_thickness: float, aa: float) -> float:
    """Anti-aliased Deckkraft eines konzentrischen Rings."""
    delta = abs(dist - radius)
    return 1.0 - _smoothstep(half_thickness - aa, half_thickness + aa, delta)


def _png_chunk(chunk_type: bytes, data: bytes) -> bytes:
    crc = zlib.crc32(chunk_type)
    crc = zlib.crc32(data, crc) & 0xFFFFFFFF
    return struct.pack(">I", len(data)) + chunk_type + data + struct.pack(">I", crc)


def encode_rgba_png(width: int, height: int, rows: list[bytes]) -> bytes:
    """Kodiert RGBA-Scanlines (je Zeile width*4 Bytes) als valides PNG."""
    if len(rows) != height:
        raise ValueError(f"Expected {height} rows, got {len(rows)}")
    raw = bytearray()
    for row in rows:
        raw.append(0)  # PNG-Filter-Typ 0 (None)
        raw.extend(row)
    compressed = zlib.compress(bytes(raw), level=9)
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)  # 8-bit RGBA
    return (
        PNG_SIGNATURE
        + _png_chunk(b"IHDR", ihdr)
        + _png_chunk(b"IDAT", compressed)
        + _png_chunk(b"IEND", b"")
    )


def render_radial_rgba(
    size: int,
    sample_fn: Callable[[float, float], RGBA],
) -> bytes:
    """
    Rendert eine quadratische, radial-symmetrische Grafik mit Subpixel-Lookup
    und 4-facher Quadranten-Symmetrie (schnell & deterministisch in Pure Python).

    `sample_fn(norm_dist, aa_norm)` erwartet den normierten Abstand `r / size`
    vom Zentrum sowie die Anti-Aliasing-Breite `aa_norm`.
    """
    if size <= 0 or size % 2 != 0:
        raise ValueError(f"Image size must be a positive even integer, got {size}")

    half = size // 2
    center = (size - 1) / 2.0
    aa_norm = 1.15 / size

    # 1D-Lookup-Tabelle in 1/16-Pixel-Auflösung für maximale Geschwindigkeit & Schärfe
    lut_scale = 16
    max_radius_px = math.hypot(center, center)
    lut_len = int(math.ceil(max_radius_px * lut_scale)) + 4
    lut: list[bytes] = [
        bytes(sample_fn((i / lut_scale) / size, aa_norm)) for i in range(lut_len)
    ]

    top_rows: list[bytes] = []
    for y in range(half):
        dy = y - center
        dy2 = dy * dy
        left_pixels = bytearray(half * 4)
        offset = 0
        for x in range(half):
            dx = x - center
            idx = int(math.sqrt(dx * dx + dy2) * lut_scale + 0.5)
            px = lut[idx]
            left_pixels[offset : offset + 4] = px
            offset += 4

        # Rechte Hälfte ist exakte Horizontal-Spiegelung der linken Hälfte
        right_pixels = bytearray(half * 4)
        for i in range(half):
            src_off = (half - 1 - i) * 4
            dst_off = i * 4
            right_pixels[dst_off : dst_off + 4] = left_pixels[src_off : src_off + 4]

        top_rows.append(bytes(left_pixels) + bytes(right_pixels))

    # Untere Hälfte ist exakte Vertikal-Spiegelung der oberen Hälfte
    all_rows = top_rows + list(reversed(top_rows))
    return encode_rgba_png(size, size, all_rows)


def _sample_breath_mark(
    norm_dist: float,
    aa: float,
    *,
    scale: float,
    primary_rgb: RGB,
    soft_rgb: RGB,
    bg_rgba: RGBA,
    include_soft_halo: bool = True,
) -> RGBA:
    """
    Geometrischer Atem-Kreis (3 ruhige konzentrische Ebenen):
    1. Sanfter äußerer Atem-Halo (`brand-soft`, optional)
    2. Klarer mittlerer Takt-Ring (`brand-primary`)
    3. Ruhiger innerer Fokus-Kern (`brand-primary`)
    """
    px = bg_rgba
    r = norm_dist / scale

    if include_soft_halo:
        halo_alpha = _disc_coverage(r, 0.37, aa / scale)
        if halo_alpha > 0.0:
            px = _blend_over(px, soft_rgb, halo_alpha * 0.92)

        outer_hairline = _ring_coverage(r, 0.37, 0.008, aa / scale)
        if outer_hairline > 0.0:
            px = _blend_over(px, primary_rgb, outer_hairline * 0.28)

    mid_ring = _ring_coverage(r, 0.275, 0.022, aa / scale)
    if mid_ring > 0.0:
        px = _blend_over(px, primary_rgb, mid_ring * 0.92)

    inner_disc = _disc_coverage(r, 0.145, aa / scale)
    if inner_disc > 0.0:
        px = _blend_over(px, primary_rgb, inner_disc)

    return px


def _sample_monochrome_mark(norm_dist: float, aa: float, *, scale: float) -> RGBA:
    """Monochrome Variante für Android 13+ Themed Icons (transparent + 1 Farbton)."""
    px: RGBA = (0, 0, 0, 0)
    r = norm_dist / scale

    outer_ring = _ring_coverage(r, 0.36, 0.016, aa / scale)
    if outer_ring > 0.0:
        px = _blend_over(px, COLOR_TEXT_PRIMARY_LIGHT, outer_ring * 0.55)

    mid_ring = _ring_coverage(r, 0.265, 0.024, aa / scale)
    if mid_ring > 0.0:
        px = _blend_over(px, COLOR_TEXT_PRIMARY_LIGHT, mid_ring)

    inner_disc = _disc_coverage(r, 0.135, aa / scale)
    if inner_disc > 0.0:
        px = _blend_over(px, COLOR_TEXT_PRIMARY_LIGHT, inner_disc)

    return px


def _sample_adaptive_background(norm_dist: float, _aa: float) -> RGBA:
    """Warmes Naturpapier `#F8F7F4` mit hauchzarter radialer Tiefe Richtung `#EFECE6`."""
    t = _smoothstep(0.15, 0.70, norm_dist) * 0.45
    r = int(round(COLOR_BG_CANVAS_LIGHT[0] * (1.0 - t) + COLOR_BG_SURFACE_LIGHT[0] * t))
    g = int(round(COLOR_BG_CANVAS_LIGHT[1] * (1.0 - t) + COLOR_BG_SURFACE_LIGHT[1] * t))
    b = int(round(COLOR_BG_CANVAS_LIGHT[2] * (1.0 - t) + COLOR_BG_SURFACE_LIGHT[2] * t))
    return (r, g, b, 255)


def build_brand_mark_svg() -> str:
    """Saubere Vektor-Quelle des geometrischen Atem-Kreises (DESIGN_SYSTEM.md)."""
    return """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024" role="img" aria-label="Atemfokus Geometrischer Atem-Kreis">
  <rect width="1024" height="1024" fill="#F8F7F4" />
  <circle cx="512" cy="512" r="378" fill="#E3ECE9" fill-opacity="0.92" stroke="#2F5D50" stroke-opacity="0.28" stroke-width="16" />
  <circle cx="512" cy="512" r="282" fill="none" stroke="#2F5D50" stroke-opacity="0.92" stroke-width="45" />
  <circle cx="512" cy="512" r="148" fill="#2F5D50" />
</svg>
"""


def _atomic_write_bytes(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(dir=str(path.parent), prefix=f".{path.name}.", suffix=".tmp")
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(data)
        tmp_path.replace(path)
    except Exception:
        if tmp_path.exists():
            tmp_path.unlink(missing_ok=True)
        raise


def generate_all_brand_assets(output_dir: Path = DEFAULT_OUTPUT_DIR) -> list[GeneratedAsset]:
    """Generiert alle Branding-PNGs und die SVG-Quelle atomar in `output_dir`."""
    output_dir.mkdir(parents=True, exist_ok=True)
    results: list[GeneratedAsset] = []

    specs: list[tuple[str, int, Callable[[float, float], RGBA]]] = [
        (
            "icon.png",
            1024,
            lambda d, aa: _sample_breath_mark(
                d,
                aa,
                scale=1.0,
                primary_rgb=COLOR_BRAND_PRIMARY_LIGHT,
                soft_rgb=COLOR_BRAND_SOFT_LIGHT,
                bg_rgba=(*COLOR_BG_CANVAS_LIGHT, 255),
                include_soft_halo=True,
            ),
        ),
        (
            "android-icon-foreground.png",
            1024,
            # Android Adaptive Icon Safe-Zone: innere ~66 % (scale=0.72 hält alle Ringe sicher im Zentrum)
            lambda d, aa: _sample_breath_mark(
                d,
                aa,
                scale=0.72,
                primary_rgb=COLOR_BRAND_PRIMARY_LIGHT,
                soft_rgb=COLOR_BRAND_SOFT_LIGHT,
                bg_rgba=(0, 0, 0, 0),
                include_soft_halo=True,
            ),
        ),
        (
            "android-icon-background.png",
            1024,
            _sample_adaptive_background,
        ),
        (
            "android-icon-monochrome.png",
            1024,
            lambda d, aa: _sample_monochrome_mark(d, aa, scale=0.72),
        ),
        (
            "splash-icon.png",
            1024,
            lambda d, aa: _sample_breath_mark(
                d,
                aa,
                scale=0.92,
                primary_rgb=COLOR_BRAND_PRIMARY_LIGHT,
                soft_rgb=COLOR_BRAND_SOFT_LIGHT,
                bg_rgba=(0, 0, 0, 0),
                include_soft_halo=True,
            ),
        ),
        (
            "splash-icon-dark.png",
            1024,
            lambda d, aa: _sample_breath_mark(
                d,
                aa,
                scale=0.92,
                primary_rgb=COLOR_BRAND_PRIMARY_DARK,
                soft_rgb=COLOR_BRAND_SOFT_DARK,
                bg_rgba=(0, 0, 0, 0),
                include_soft_halo=True,
            ),
        ),
        (
            "favicon.png",
            48,
            lambda d, aa: _sample_breath_mark(
                d,
                aa,
                scale=1.08,
                primary_rgb=COLOR_BRAND_PRIMARY_LIGHT,
                soft_rgb=COLOR_BRAND_SOFT_LIGHT,
                bg_rgba=(*COLOR_BG_CANVAS_LIGHT, 255),
                include_soft_halo=True,
            ),
        ),
    ]

    for filename, size, sampler in specs:
        png_bytes = render_radial_rgba(size, sampler)
        target = output_dir / filename
        _atomic_write_bytes(target, png_bytes)
        results.append(
            GeneratedAsset(
                filename=filename,
                width=size,
                height=size,
                byte_size=len(png_bytes),
            )
        )

    svg_bytes = build_brand_mark_svg().encode("utf-8")
    _atomic_write_bytes(output_dir / "brand-mark.svg", svg_bytes)
    results.append(
        GeneratedAsset(
            filename="brand-mark.svg",
            width=1024,
            height=1024,
            byte_size=len(svg_bytes),
        )
    )

    return results


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Generiert esoterikfreie App-Icons & Splash-Grafiken nach DESIGN_SYSTEM.md."
    )
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=DEFAULT_OUTPUT_DIR,
        help=f"Zielverzeichnis für die Grafiken (Standard: {DEFAULT_OUTPUT_DIR})",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    assets = generate_all_brand_assets(args.output_dir)
    for asset in assets:
        print(
            f"[OK] {asset.filename:<30} {asset.width}x{asset.height} ({asset.byte_size:,} Bytes)"
        )
    return 0


if __name__ == "__main__":
    sys.exit(main())
