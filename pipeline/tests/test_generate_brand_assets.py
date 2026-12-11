"""Tests für pipeline/generate_brand_assets.py (Phase 3 / P3.4)."""

from __future__ import annotations

import re
import struct
import zlib
from pathlib import Path

import pytest

from pipeline.generate_brand_assets import (
    COLOR_BG_CANVAS_LIGHT,
    COLOR_BRAND_PRIMARY_DARK,
    COLOR_BRAND_PRIMARY_LIGHT,
    PNG_SIGNATURE,
    build_brand_mark_svg,
    encode_rgba_png,
    generate_all_brand_assets,
    main,
    render_radial_rgba,
)


def _decode_rgba_png(png_bytes: bytes) -> tuple[int, int, bytes]:
    """Minimaler PNG-Decoder (IHDR + IDAT, Filter 0) für pixelgenaue QA-Prüfungen."""
    assert png_bytes[:8] == PNG_SIGNATURE
    pos = 8
    width = height = 0
    idat_parts: list[bytes] = []

    while pos < len(png_bytes):
        length = struct.unpack(">I", png_bytes[pos : pos + 4])[0]
        chunk_type = png_bytes[pos + 4 : pos + 8]
        chunk_data = png_bytes[pos + 8 : pos + 8 + length]
        crc_expected = struct.unpack(">I", png_bytes[pos + 8 + length : pos + 12 + length])[0]
        crc_actual = zlib.crc32(chunk_data, zlib.crc32(chunk_type)) & 0xFFFFFFFF
        assert crc_actual == crc_expected
        pos += 12 + length

        if chunk_type == b"IHDR":
            width, height, bit_depth, color_type, comp, flt, interlace = struct.unpack(
                ">IIBBBBB", chunk_data
            )
            assert (bit_depth, color_type, comp, flt, interlace) == (8, 6, 0, 0, 0)
        elif chunk_type == b"IDAT":
            idat_parts.append(chunk_data)
        elif chunk_type == b"IEND":
            break

    raw = zlib.decompress(b"".join(idat_parts))
    stride = 1 + width * 4
    assert len(raw) == height * stride
    pixels = bytearray()
    for y in range(height):
        row_start = y * stride
        assert raw[row_start] == 0
        pixels.extend(raw[row_start + 1 : row_start + stride])
    return width, height, bytes(pixels)


def _pixel_at(pixels: bytes, width: int, x: int, y: int) -> tuple[int, int, int, int]:
    idx = (y * width + x) * 4
    return pixels[idx], pixels[idx + 1], pixels[idx + 2], pixels[idx + 3]


def test_generate_all_brand_assets_creates_valid_pngs_and_svg(tmp_path: Path) -> None:
    assets = generate_all_brand_assets(tmp_path)
    filenames = {a.filename for a in assets}

    expected_pngs = {
        "icon.png": 1024,
        "android-icon-foreground.png": 1024,
        "android-icon-background.png": 1024,
        "android-icon-monochrome.png": 1024,
        "splash-icon.png": 1024,
        "splash-icon-dark.png": 1024,
        "favicon.png": 48,
    }
    assert filenames == set(expected_pngs.keys()) | {"brand-mark.svg"}

    for name, expected_size in expected_pngs.items():
        file_path = tmp_path / name
        assert file_path.exists()
        width, height, _ = _decode_rgba_png(file_path.read_bytes())
        assert (width, height) == (expected_size, expected_size)


def test_brand_assets_match_design_system_palette_and_contain_no_pure_black_or_white(
    tmp_path: Path,
) -> None:
    generate_all_brand_assets(tmp_path)

    # Light app icon: warm paper corner + sage green center, zero pure #000000/#FFFFFF pixels
    w, h, icon_px = _decode_rgba_png((tmp_path / "icon.png").read_bytes())
    assert _pixel_at(icon_px, w, 0, 0) == (*COLOR_BG_CANVAS_LIGHT, 255)
    assert _pixel_at(icon_px, w, w // 2, h // 2) == (*COLOR_BRAND_PRIMARY_LIGHT, 255)

    for i in range(0, len(icon_px), 4):
        r, g, b, a = icon_px[i], icon_px[i + 1], icon_px[i + 2], icon_px[i + 3]
        assert a == 255
        assert (r, g, b) != (0, 0, 0)
        assert (r, g, b) != (255, 255, 255)

    # Adaptive icon foreground & splash icons must have transparent corners
    for transparent_name in (
        "android-icon-foreground.png",
        "android-icon-monochrome.png",
        "splash-icon.png",
        "splash-icon-dark.png",
    ):
        tw, th, px = _decode_rgba_png((tmp_path / transparent_name).read_bytes())
        assert _pixel_at(px, tw, 0, 0)[3] == 0
        assert _pixel_at(px, tw, tw // 2, th // 2)[3] == 255

    # Dark splash icon center matches dark brand-primary (#6CA896)
    dw, dh, dark_px = _decode_rgba_png((tmp_path / "splash-icon-dark.png").read_bytes())
    assert _pixel_at(dark_px, dw, dw // 2, dh // 2) == (*COLOR_BRAND_PRIMARY_DARK, 255)


def test_brand_mark_svg_is_esoteric_free_and_uses_design_tokens() -> None:
    svg = build_brand_mark_svg()
    assert 'aria-label="Soma Geometrischer Atem-Kreis"' in svg
    assert "atemfokus" not in svg.lower()
    assert "#F8F7F4" in svg
    assert "#2F5D50" in svg
    assert "#E3ECE9" in svg
    assert "#000000" not in svg.lower()
    assert "#ffffff" not in svg.lower()
    assert re.search(r"\b(?:lotus|mandala|chakra|prana|om)\b", svg, re.IGNORECASE) is None


def test_cli_is_deterministic_and_idempotent(tmp_path: Path) -> None:
    assert main(["--output-dir", str(tmp_path)]) == 0
    first_icon = (tmp_path / "icon.png").read_bytes()

    assert main(["--output-dir", str(tmp_path)]) == 0
    second_icon = (tmp_path / "icon.png").read_bytes()
    assert first_icon == second_icon


def test_edge_cases_invalid_dimensions_raise_value_error() -> None:
    with pytest.raises(ValueError, match="positive even integer"):
        render_radial_rgba(0, lambda _d, _aa: (0, 0, 0, 0))
    with pytest.raises(ValueError, match="positive even integer"):
        render_radial_rgba(33, lambda _d, _aa: (0, 0, 0, 0))
    with pytest.raises(ValueError, match="Expected 4 rows"):
        encode_rgba_png(4, 4, [b"\x00" * 16])
