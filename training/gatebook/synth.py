"""Draws Ghanaian number plates and photographs them badly.

`plate()` draws a clean plate; `photograph()` puts it on a patch of a real photo with perspective,
shadow, blur, noise and JPEG damage, and returns the picture with the plate's four true corners.
"""

from __future__ import annotations

import os
import random
from functools import lru_cache
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

from .grammar import sample

FONT_DIR = Path(os.environ.get("GATEBOOK_FONTS", "C:/Windows/Fonts"))
# Ghanaian plates are pressed in a face close to DIN 1451; Bahnschrift is the nearest here.
FONTS = [("bahnschrift.ttf", 10), ("ARIALNB.TTF", 1.2), ("FRAMDCN.TTF", 1), ("consolab.ttf", 0.8), ("seguisb.ttf", 0.6)]
CROP = (192, 128)  # width, height of the stored loose crop
BLESSINGS = ["SHOWERS OF BLESSING", "THANK U JESUS", "TOYOTA GHANA", "GOD IS ABLE", "JAPAN MOTORS", "PRIVATE VEHICLE",
             "GRACE AUTOS", "PSALM 23", "www.dvla.gov.gh", "COMMERCIAL VEHICLE", "STILL BY GRACE"]
REGION_NAMES = ["GREATER ACCRA", "ASHANTI", "CENTRAL", "EASTERN", "VOLTA", "NORTHERN", "WESTERN", "BONO"]


@lru_cache(maxsize=512)
def font(name: str, size: int, weight: int = 600, width: int = 100) -> ImageFont.FreeTypeFont:
    f = ImageFont.truetype(str(FONT_DIR / name), size)
    if name.startswith("bahn"):
        f.set_variation_by_axes([weight, width])
    return f


def _text(rng: random.Random, text: str, height: int, color, face, slashed: bool, squeeze: float, gap: int) -> Image.Image:
    """One run of characters, cap height == `height`, on a transparent strip."""
    name, weight, width = face
    f = font(name, int(height * 1.38), weight, width)
    top, bottom = f.getbbox("H")[1], f.getbbox("H")[3]
    widths = [f.getbbox(c)[2] - f.getbbox(c)[0] if c != " " else height // 3 for c in text]
    im = Image.new("RGBA", (sum(widths) + gap * (len(text) + 1), bottom - top + 4), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    x = gap
    for c, w in zip(text, widths):
        if c != " ":
            d.text((x - f.getbbox(c)[0], 2 - top), c, font=f, fill=color)
            if c == "0" and slashed:
                h = bottom - top
                d.line((x + w * 0.3, h * 0.72, x + w * 0.72, h * 0.28), fill=color, width=max(2, h // 11))
        x += w + gap
    return im.resize((max(1, int(im.width * squeeze)), im.height), Image.BILINEAR)


def _flag(d: ImageDraw.ImageDraw, x: float, y: float, w: float, h: float) -> None:
    for i, c in enumerate(((206, 17, 38), (252, 209, 22), (0, 107, 63))):
        d.rectangle((x, y + h * i / 3, x + w, y + h * (i + 1) / 3), fill=c)
    d.ellipse((x + w * 0.42, y + h * 0.36, x + w * 0.58, y + h * 0.64), fill=(15, 15, 15))


def plate(rng: random.Random, text: str | None = None, kind: str | None = None) -> tuple[Image.Image, str]:
    """A clean plate, square to the camera. Returns (image, text)."""
    if text is None or kind is None:
        text, kind = sample(rng)
    two_line = kind == "bike" or (rng.random() < 0.45 and kind != "other")
    W, H = (520, 112) if not two_line else (rng.randint(260, 330), rng.randint(160, 200))

    ink, ground = (22, 22, 24), (236, 236, 232)
    roll = rng.random()
    if kind == "bike":
        ground, ink = rng.choice([((25, 60, 150), (240, 240, 238)), ((30, 75, 170), (240, 240, 238)), ((236, 236, 232), (22, 22, 24))])
    elif text.startswith("DV"):
        ink = (190, 30, 40)
    elif roll < 0.30:
        ground = rng.choice([(247, 196, 22), (240, 170, 20), (250, 225, 30)])
    elif roll < 0.34:
        ground, ink = (178, 28, 38), (240, 240, 238)
    elif roll < 0.38:
        ground, ink = (25, 60, 140), (240, 240, 238)
    elif roll < 0.42:
        ink = (10, 100, 55)
    im = Image.new("RGB", (W, H), ground)
    d = ImageDraw.Draw(im)

    names, weights = zip(*[f for f in FONTS if (FONT_DIR / f[0]).exists()])
    face = (rng.choices(names, weights)[0], rng.randint(430, 700), rng.randint(75, 100))
    slashed = rng.random() < 0.35
    gap = rng.randint(3, 9)
    paste = lambda strip, x, y: im.paste(strip, (int(x), int(y)), strip)  # noqa: E731
    small = lambda s, size, x, y, c=ink: d.text((x, y), s, font=font("bahnschrift.ttf" if "bahnschrift.ttf" in names else names[0], max(6, int(size))), fill=c)  # noqa: E731

    head, _, tail = text.partition(" ")
    if kind == "office" and rng.random() < 0.75:  # the 2027 design
        small("REPUBLIC OF GHANA", H * 0.12, W * 0.28, H * 0.03)
        small(rng.choice(REGION_NAMES), H * 0.12, W * rng.uniform(0.3, 0.42), H * 0.85)
        _flag(d, W * 0.88, H * 0.05, W * 0.09, H * 0.16)
        if two_line:
            for i, part in enumerate((head, tail)):
                s = _text(rng, part, int(H * 0.29), ink, face, slashed, 1.0, gap)
                s = s.resize((min(s.width, int(W * 0.86)), s.height))
                paste(s, (W - s.width) / 2, H * (0.18 + 0.33 * i))
        else:
            s = _text(rng, text, int(H * 0.60), ink, face, slashed, 1.0, gap)
            s = s.resize((min(s.width, int(W * 0.84)), s.height))
            paste(s, (W - s.width) / 2, H * 0.19)
    elif two_line:
        cap = int(H * rng.uniform(0.33, 0.39))
        a = _text(rng, head, cap, ink, face, slashed, 1.0, gap)
        b = _text(rng, tail, cap, ink, face, slashed, 1.0, gap)
        b = b.resize((min(int(W * 0.92), int(b.width * rng.uniform(0.9, 1.15))), b.height))
        a = a.resize((min(a.width, int(W * 0.92)), a.height))
        paste(a, (W - a.width) / 2 + rng.randint(-14, 8) * (kind != "bike"), H * 0.09)
        paste(b, (W - b.width) / 2, H * 0.53)
        r = H * 0.055
        cx, cy = W * 0.14, H * 0.24
        if kind == "bike":
            _flag(d, W * 0.84, H * 0.58, W * 0.09, H * 0.11)
            small("GH", H * 0.12, W * 0.84, H * 0.72)
        else:
            if rng.random() < 0.85:
                d.ellipse((cx - r, cy - r, cx + r, cy + r), outline=(120, 120, 120), width=2)
            if rng.random() < 0.9:
                _flag(d, W * 0.72, H * 0.12, W * 0.10, H * 0.10)
                small("GH", H * 0.11, W * 0.85, H * 0.11)
    elif kind == "other":
        s = _text(rng, text, int(H * 0.66), ink, face, slashed, 1.0, gap)
        s = s.resize((min(s.width, int(W * 0.92)), s.height))
        paste(s, (W - s.width) / 2, H * 0.16)
    else:
        cap = int(H * rng.uniform(0.56, 0.68))
        a = _text(rng, head, cap, ink, face, slashed, 1.0, gap)
        if kind == "letter" and head != "DV" and rng.random() < 0.3:
            tail = tail.replace(" ", " - ")
        b = _text(rng, tail, cap, ink, face, slashed, 1.0, gap)
        mark = rng.randint(24, 40) if head != "DV" else rng.randint(34, 60)
        room = W * (0.90 if head != "DV" else 0.78) - 14 - mark
        k = min(1.0, room / (a.width + b.width))
        a, b = (s.resize((max(1, int(s.width * k)), s.height)) for s in (a, b))
        y = (H - a.height) / 2
        paste(a, 12, y)
        cx, cy, r = 12 + a.width + mark / 2, H * rng.uniform(0.5, 0.62), rng.uniform(5, 9)
        if head == "DV":
            d.rectangle((cx - 13, cy - 18, cx + 13, cy + 12), outline=(110, 110, 110), width=2)
            d.ellipse((W * 0.83, H * 0.42, W * 0.87, H * 0.6), fill=(40, 120, 200))
            small(f"20\n{rng.randint(20, 27)}", H * 0.22, W * 0.91, H * 0.2)
        else:
            if rng.random() < 0.85:
                d.ellipse((cx - r, cy - r, cx + r, cy + r), outline=(110, 110, 110), width=2)
            _flag(d, W * 0.935, H * 0.12, W * 0.045, H * 0.25)
            small("GH", H * 0.2, W * 0.935, H * 0.45)
        paste(b, 12 + a.width + mark, y)

    if rng.random() < 0.8:
        d.rounded_rectangle((3, 3, W - 4, H - 4), radius=9, outline=tuple(int(c * 0.8) for c in ink), width=rng.randint(2, 4))
    for _ in range(rng.choice((0, 0, 1, 2, 4))):  # screws, dirt, flaked paint
        x, y, r = rng.uniform(0, W), rng.uniform(0, H), rng.uniform(2, 7)
        g = rng.randint(40, 200)
        d.ellipse((x - r, y - r, x + r, y + r), fill=(g, g, int(g * 0.9)))
    return im, text


def _emboss(a: np.ndarray, rng: random.Random) -> np.ndarray:
    g = cv2.cvtColor(a, cv2.COLOR_RGB2GRAY).astype(np.float32)
    dx, dy = rng.choice(((2, 2), (-2, 2), (1, 2), (0, 2)))
    relief = np.roll(g, (dy, dx), (0, 1)) - np.roll(g, (-dy, -dx), (0, 1))
    return np.clip(a + relief[..., None] * rng.uniform(0.05, 0.3), 0, 255)


def photograph(rng: random.Random, im: Image.Image, background: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Returns (RGB uint8 crop of size CROP, corners [4, 2] in 0-1, clockwise from top-left).

    The crop imitates what the detector hands over: a loose box around the plate.
    """
    W, H = CROP
    a = np.asarray(im).astype(np.float32)
    h, w = a.shape[:2]
    if rng.random() < 0.6:
        a = _emboss(a.astype(np.uint8), rng)
    if rng.random() < 0.5:  # a frame around the plate, sometimes with words on it
        b, foot = rng.randint(4, 14), rng.randint(4, 26)
        shade = rng.choice((18, 30, 45, 190, 225))
        framed = np.full((h + b + foot, w + 2 * b, 3), shade, np.float32)
        framed[b : b + h, b : b + w] = a
        if foot > 15 and rng.random() < 0.7:
            fi = Image.fromarray(framed.astype(np.uint8))
            ImageDraw.Draw(fi).text((w * rng.uniform(0.1, 0.4), h + b + 1), rng.choice(BLESSINGS), font=font("seguisb.ttf", foot - 6), fill=(255 - shade,) * 3)
            framed = np.asarray(fi).astype(np.float32)
        a, origin = framed, (b, b)
    else:
        origin = (0, 0)
    fh, fw = a.shape[:2]

    # Pose: roll, plus yaw and pitch through a pinhole camera.
    roll = np.radians(rng.gauss(0, 7))
    yaw, pitch = np.radians(rng.gauss(0, 24)), np.radians(rng.gauss(0, 14))
    yaw, pitch = np.clip(yaw, -1.05, 1.05), np.clip(pitch, -0.8, 0.8)
    cy, sy, cp, sp, cr, sr = np.cos(yaw), np.sin(yaw), np.cos(pitch), np.sin(pitch), np.cos(roll), np.sin(roll)
    R = np.array([[cr, -sr, 0], [sr, cr, 0], [0, 0, 1]]) @ np.array([[1, 0, 0], [0, cp, -sp], [0, sp, cp]]) @ np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]])
    dist = fw * rng.uniform(1.8, 6)

    def project(p):
        q = (np.asarray(p, float) - (fw / 2, fh / 2)) @ R[:, :2].T
        return q[:, :2] * (dist / (dist + q[:, 2:3]))

    outer = project([(0, 0), (fw, 0), (fw, fh), (0, fh)])
    ox, oy = origin
    inner = project([(ox, oy), (ox + w, oy), (ox + w, oy + h), (ox, oy + h)])

    # The loose box: plate extent, then uneven margins like a detector's. Labels hug the plate, not the frame.
    lo, hi = inner.min(0), inner.max(0)
    size = hi - lo
    margin = 0.15
    j = lambda: rng.gauss(margin, 0.05)  # noqa: E731
    x0, y0 = lo - size * (j(), j())
    x1, y1 = hi + size * (j(), j())
    to_crop = lambda p: (p - (x0, y0)) * (W / (x1 - x0), H / (y1 - y0))  # noqa: E731
    outer, inner = to_crop(outer), to_crop(inner)

    M = cv2.getPerspectiveTransform(np.float32([(0, 0), (fw, 0), (fw, fh), (0, fh)]), np.float32(outer))
    # Pre-blur when shrinking, so the warp doesn't alias.
    k = max(fw * (W / (x1 - x0)) / W, 0.5) and max(1.0, fw / max(8.0, np.ptp(outer[:, 0])))
    if k > 1.4:
        a = cv2.GaussianBlur(a, (0, 0), k * 0.35)
    warped = cv2.warpPerspective(a, M, (W, H), flags=cv2.INTER_LINEAR)
    mask = cv2.warpPerspective(np.ones((fh, fw), np.float32), M, (W, H), flags=cv2.INTER_LINEAR)[..., None]

    # Light on the plate is not the light on the car.
    warped = warped * rng.uniform(0.45, 1.1) + rng.uniform(-10, 25)
    if rng.random() < 0.5:
        gx, gy = rng.uniform(-0.45, 0.45), rng.uniform(-0.45, 0.45)
        ramp = 1 + gx * np.linspace(-1, 1, W)[None, :] + gy * np.linspace(-1, 1, H)[:, None]
        warped = warped * ramp[..., None]
    out = background.astype(np.float32) * (1 - mask) + warped * mask
    if rng.random() < 0.25:  # a hard shadow or a strip of glare across everything
        p = np.array([[rng.uniform(-40, W + 40), rng.uniform(-40, H + 40)] for _ in range(4)], np.int32)
        m = cv2.GaussianBlur(cv2.fillConvexPoly(np.zeros((H, W), np.float32), cv2.convexHull(p), 1.0), (0, 0), rng.uniform(1, 9))[..., None]
        out = out * (1 - m) + (out * rng.uniform(0.4, 0.8) if rng.random() < 0.7 else out + rng.uniform(30, 110)) * m
    out *= np.array([rng.uniform(0.86, 1.14), 1.0, rng.uniform(0.86, 1.14)])

    # The camera: distance (resolution), focus, motion, noise, JPEG.
    native = int(np.exp(rng.uniform(np.log(50), np.log(260))))
    nw, nh = native, max(14, int(native * (y1 - y0) / (x1 - x0)))
    if rng.random() < 0.45:
        out = cv2.GaussianBlur(out, (0, 0), rng.uniform(0.4, 2.0))
    if rng.random() < 0.3:
        n = rng.choice((3, 5, 7, 9))
        kernel = np.zeros((n, n), np.float32)
        t = np.radians(rng.choice((0, 0, 0, 90, rng.uniform(0, 180))))
        c = (n - 1) / 2
        cv2.line(kernel, (round(c - c * np.cos(t)), round(c - c * np.sin(t))), (round(c + c * np.cos(t)), round(c + c * np.sin(t))), 1.0)
        out = cv2.filter2D(out, -1, kernel / kernel.sum())
    out = cv2.resize(np.clip(out, 0, 255).astype(np.float32), (nw, nh), interpolation=cv2.INTER_AREA)
    if rng.random() < 0.6:
        out += np.random.default_rng(rng.getrandbits(32)).normal(0, rng.uniform(1, 11), out.shape)
    out = np.clip(out, 0, 255).astype(np.uint8)
    if rng.random() < 0.7:
        ok, buf = cv2.imencode(".jpg", out, [cv2.IMWRITE_JPEG_QUALITY, rng.randint(28, 92)])
        out = cv2.imdecode(buf, cv2.IMREAD_COLOR)
    out = cv2.resize(out, (W, H), interpolation=cv2.INTER_LINEAR)
    return out, (inner / (W, H)).astype(np.float32)
