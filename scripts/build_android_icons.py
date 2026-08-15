"""Rebuild Android adaptive foreground + notification icons with real transparency.

The previous foreground PNG was flattened onto a gray checkerboard (RGB, no alpha),
which hid the coral adaptive background and made the launcher icon look gray.
"""

from __future__ import annotations

import struct
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
IMAGES = ROOT / "assets" / "images"


def paeth(a: int, b: int, c: int) -> int:
    p = a + b - c
    pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
    if pa <= pb and pa <= pc:
        return a
    if pb <= pc:
        return b
    return c


def read_png(path: Path) -> tuple[int, int, int, list[bytearray]]:
    data = path.read_bytes()
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError(f"{path} is not a PNG")
    pos = 8
    ihdr = None
    idat: list[bytes] = []
    while pos < len(data):
        length = struct.unpack(">I", data[pos : pos + 4])[0]
        ctype = data[pos + 4 : pos + 8]
        chunk = data[pos + 8 : pos + 8 + length]
        if ctype == b"IHDR":
            ihdr = struct.unpack(">IIBBBBB", chunk)
        elif ctype == b"IDAT":
            idat.append(chunk)
        elif ctype == b"IEND":
            break
        pos += 12 + length
    if ihdr is None:
        raise ValueError(f"{path} missing IHDR")
    w, h, bit, color, _comp, _filt, _inter = ihdr
    if bit != 8 or color not in (2, 6):
        raise ValueError(f"{path} unsupported PNG type bit={bit} color={color}")
    raw = zlib.decompress(b"".join(idat))
    ch = 3 if color == 2 else 4
    rows: list[bytearray] = []
    i = 0
    prev = bytearray(w * ch)
    for _y in range(h):
        ft = raw[i]
        i += 1
        row = raw[i : i + w * ch]
        i += w * ch
        out = bytearray(w * ch)
        for x, v in enumerate(row):
            a = out[x - ch] if x >= ch else 0
            b = prev[x]
            c = prev[x - ch] if x >= ch else 0
            if ft == 0:
                out[x] = v
            elif ft == 1:
                out[x] = (v + a) & 255
            elif ft == 2:
                out[x] = (v + b) & 255
            elif ft == 3:
                out[x] = (v + ((a + b) // 2)) & 255
            elif ft == 4:
                out[x] = (v + paeth(a, b, c)) & 255
            else:
                raise ValueError(f"bad filter {ft}")
        rows.append(out)
        prev = out
    return w, h, color, rows


def write_rgba_png(path: Path, w: int, h: int, pixels: bytearray) -> None:
    def chunk(tag: bytes, payload: bytes) -> bytes:
        crc = zlib.crc32(tag + payload) & 0xFFFFFFFF
        return struct.pack(">I", len(payload)) + tag + payload + struct.pack(">I", crc)

    raw = bytearray()
    stride = w * 4
    for y in range(h):
        raw.append(0)
        raw.extend(pixels[y * stride : (y + 1) * stride])
    png = b"\x89PNG\r\n\x1a\n"
    png += chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(bytes(raw), 9))
    png += chunk(b"IEND", b"")
    path.write_bytes(png)


def extract_white_logo(w: int, h: int, color: int, rows: list[bytearray]) -> bytearray:
    """Turn the coral+white composite into white RGB with alpha."""
    out = bytearray(w * h * 4)
    bpp = 3 if color == 2 else 4
    i = 0
    for y in range(h):
        row = rows[y]
        for x in range(w):
            o = x * bpp
            r, g, b = row[o], row[o + 1], row[o + 2]
            # Coral is high-R / mid-G / mid-B. The wallet is near-white.
            gb = g if g < b else b
            if gb <= 150:
                a = 0
            elif gb >= 245:
                a = 255
            else:
                a = int(round((gb - 150) * 255 / 95))
            out[i] = 255
            out[i + 1] = 255
            out[i + 2] = 255
            out[i + 3] = a
            i += 4
    return out


def bounding_box(pixels: bytearray, w: int, h: int, threshold: int = 16) -> tuple[int, int, int, int]:
    min_x, min_y, max_x, max_y = w, h, -1, -1
    i = 3
    for y in range(h):
        for x in range(w):
            if pixels[i] > threshold:
                if x < min_x:
                    min_x = x
                if y < min_y:
                    min_y = y
                if x > max_x:
                    max_x = x
                if y > max_y:
                    max_y = y
            i += 4
    if max_x < 0:
        raise ValueError("no opaque pixels")
    return min_x, min_y, max_x, max_y


def crop(pixels: bytearray, w: int, h: int, x0: int, y0: int, cw: int, ch: int) -> bytearray:
    out = bytearray(cw * ch * 4)
    for y in range(ch):
        src = ((y0 + y) * w + x0) * 4
        dst = y * cw * 4
        out[dst : dst + cw * 4] = pixels[src : src + cw * 4]
    return out


def scale_rgba(pixels: bytearray, sw: int, sh: int, dw: int, dh: int) -> bytearray:
    out = bytearray(dw * dh * 4)
    for y in range(dh):
        sy = (y + 0.5) * sh / dh - 0.5
        y0 = int(sy)
        y1 = min(y0 + 1, sh - 1)
        y0 = 0 if y0 < 0 else y0
        fy = sy - y0
        if fy < 0:
            fy = 0
        for x in range(dw):
            sx = (x + 0.5) * sw / dw - 0.5
            x0 = int(sx)
            x1 = min(x0 + 1, sw - 1)
            x0 = 0 if x0 < 0 else x0
            fx = sx - x0
            if fx < 0:
                fx = 0
            di = (y * dw + x) * 4
            for c in range(4):
                p00 = pixels[(y0 * sw + x0) * 4 + c]
                p10 = pixels[(y0 * sw + x1) * 4 + c]
                p01 = pixels[(y1 * sw + x0) * 4 + c]
                p11 = pixels[(y1 * sw + x1) * 4 + c]
                top = p00 + (p10 - p00) * fx
                bot = p01 + (p11 - p01) * fx
                out[di + c] = int(round(top + (bot - top) * fy))
    return out


def fit_in_canvas(pixels: bytearray, w: int, h: int, canvas: int, fill_ratio: float) -> bytearray:
    x0, y0, x1, y1 = bounding_box(pixels, w, h)
    gw, gh = x1 - x0 + 1, y1 - y0 + 1
    cropped = crop(pixels, w, h, x0, y0, gw, gh)
    target = int(round(canvas * fill_ratio))
    scale = min(target / gw, target / gh)
    dw = max(1, int(round(gw * scale)))
    dh = max(1, int(round(gh * scale)))
    scaled = scale_rgba(cropped, gw, gh, dw, dh)
    out = bytearray(canvas * canvas * 4)
    ox = (canvas - dw) // 2
    oy = (canvas - dh) // 2
    for y in range(dh):
        src = y * dw * 4
        dst = ((oy + y) * canvas + ox) * 4
        out[dst : dst + dw * 4] = scaled[src : src + dw * 4]
    return out


def main() -> None:
    src = IMAGES / "icon.png"
    w, h, color, rows = read_png(src)
    logo = extract_white_logo(w, h, color, rows)
    x0, y0, x1, y1 = bounding_box(logo, w, h)
    print(f"source {src.name} {w}x{h} glyph=({x0},{y0})-({x1},{y1})")

    # Adaptive foreground: keep the original composition so the wallet matches icon.png,
    # but with a real alpha channel instead of a baked checkerboard.
    write_rgba_png(IMAGES / "android-icon-foreground.png", w, h, logo)
    fg_size = (IMAGES / "android-icon-foreground.png").stat().st_size
    print(f"wrote android-icon-foreground.png ({fg_size} bytes)")

    # Notification small icon: crop the glyph so it stays readable at 24dp.
    pad = int(round(max(x1 - x0 + 1, y1 - y0 + 1) * 0.10))
    cx0 = max(0, x0 - pad)
    cy0 = max(0, y0 - pad)
    cx1 = min(w - 1, x1 + pad)
    cy1 = min(h - 1, y1 + pad)
    cw, ch = cx1 - cx0 + 1, cy1 - cy0 + 1
    notif = fit_in_canvas(crop(logo, w, h, cx0, cy0, cw, ch), cw, ch, 96, 0.92)
    write_rgba_png(IMAGES / "notification-icon.png", 96, 96, notif)
    n_size = (IMAGES / "notification-icon.png").stat().st_size
    print(f"wrote notification-icon.png ({n_size} bytes)")


if __name__ == "__main__":
    main()
