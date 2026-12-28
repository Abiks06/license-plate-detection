"""The app's reading pipeline in Python, step for step as in web/src/engine/worker.ts.

Everything measured in this repository goes through here, so a score describes what the app does.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Callable

import cv2
import numpy as np

from .grammar import Reading, decode
from .nets import FLAT, LOOSE, MARGIN

CROP = (192, 128)
COLOUR = (64, 128)  # what the second reader was trained on
ROOM = 1.06  # it likes a little border around the plate
SURE, MAYBE, PROOF = 0.35, 0.12, 0.9
Net = Callable[[np.ndarray], np.ndarray]


@dataclass
class Found:
    box: tuple[float, float, float, float]  # x, y, w, h
    score: float
    quad: np.ndarray  # [4, 2] image pixels
    probs: np.ndarray
    reading: Reading


def sample(src: np.ndarray, x: np.ndarray, y: np.ndarray) -> np.ndarray:
    """Bilinear, edges repeated, pixel centres at .5."""
    h, w = src.shape
    x, y = np.clip(x - 0.5, 0, w - 1), np.clip(y - 0.5, 0, h - 1)
    x0, y0 = np.floor(x).astype(int), np.floor(y).astype(int)
    x1, y1 = np.minimum(x0 + 1, w - 1), np.minimum(y0 + 1, h - 1)
    fx, fy = x - x0, y - y0
    return (src[y0, x0] * (1 - fx) + src[y0, x1] * fx) * (1 - fy) + (src[y1, x0] * (1 - fx) + src[y1, x1] * fx) * fy


def cut(src: np.ndarray, x: float, y: float, w: float, h: float, width: int, height: int) -> np.ndarray:
    sx, sy = w / width, h / height
    nx, ny = max(1, int(np.ceil(sx))), max(1, int(np.ceil(sy)))
    xs = x + (np.arange(width * nx) + 0.5) / nx * sx
    ys = y + (np.arange(height * ny) + 0.5) / ny * sy
    big = sample(src, *np.meshgrid(xs, ys))
    return big.reshape(height, ny, width, nx).mean((1, 3)).astype(np.float32)


def homography(q: np.ndarray) -> np.ndarray:
    s, d1, d2 = q[0] - q[1] + q[2] - q[3], q[1] - q[2], q[3] - q[2]
    det = d1[0] * d2[1] - d2[0] * d1[1]
    g, h = (s[0] * d2[1] - d2[0] * s[1]) / det, (d1[0] * s[1] - s[0] * d1[1]) / det
    a, b = q[1] - q[0] + g * q[1], q[3] - q[0] + h * q[3]
    return np.array([[a[0], b[0], q[0][0]], [a[1], b[1], q[0][1]], [g, h, 1]])


def straighten(src: np.ndarray, quad: np.ndarray, size: tuple[int, int] = FLAT) -> np.ndarray:
    h, w = size
    u, v = np.meshgrid((np.arange(w) + 0.5) / w, (np.arange(h) + 0.5) / h)
    p = np.stack([u, v, np.ones_like(u)], -1) @ homography(quad).T
    return sample(src, p[..., 0] / p[..., 2], p[..., 1] / p[..., 2]).astype(np.float32)


def sound(q: np.ndarray) -> bool:
    a, b, c = q, np.roll(q, -1, 0), np.roll(q, -2, 0)
    turn = (b[:, 0] - a[:, 0]) * (c[:, 1] - b[:, 1]) - (b[:, 1] - a[:, 1]) * (c[:, 0] - b[:, 0])
    return bool((turn > 0).all() and (a[:, 0] * b[:, 1] - b[:, 0] * a[:, 1]).sum() / 2 > 16)


def overlap(a, b) -> float:
    w = min(a[0] + a[2], b[0] + b[2]) - max(a[0], b[0])
    h = min(a[1] + a[3], b[1] + b[3]) - max(a[1], b[1])
    return 0.0 if w <= 0 or h <= 0 else w * h / (a[2] * a[3] + b[2] * b[3] - w * h)


def detect(image: np.ndarray, net: Net, size: int = 640, threshold: float = MAYBE) -> list[tuple[tuple, float]]:
    """RGB image -> [(box, score)], best first, one per plate."""
    H, W = image.shape[:2]
    scale = min(size / W, size / H)
    w, h = round(W * scale), round(H * scale)
    dx, dy = (size - W * scale) / 2, (size - H * scale) / 2
    square = np.full((size, size, 3), 114, np.uint8)
    small = image if (w, h) == (W, H) else cv2.resize(image, (w, h), interpolation=cv2.INTER_AREA if scale < 1 else cv2.INTER_LINEAR)
    square[round(dy) : round(dy) + h, round(dx) : round(dx) + w] = small
    out = net(square.astype(np.float32).transpose(2, 0, 1)[None] / 255)[0]
    kept: list[tuple[tuple, float]] = []
    out = out[:, out[4] >= threshold]
    for cx, cy, bw, bh, score in out[:, np.argsort(-out[4])].T:
        x0, x1 = (np.clip((cx + s * bw / 2 - dx) / scale, 0, W) for s in (-1, 1))
        y0, y1 = (np.clip((cy + s * bh / 2 - dy) / scale, 0, H) for s in (-1, 1))
        box = (float(x0), float(y0), float(x1 - x0), float(y1 - y0))
        if box[2] >= 8 and box[3] >= 4 and all(overlap(box, k) <= 0.45 for k, _ in kept):
            kept.append((box, float(score)))
    return kept[:24]


def agree(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    """Two readers' opinions with equal say: the normalised geometric mean, position by position."""
    p = np.sqrt(np.maximum(a, 1e-5) * np.maximum(b, 1e-5))
    return p / p.sum(-1, keepdims=True)


def colour_flat(channels: list[np.ndarray], quad: np.ndarray, size: tuple[int, int] = COLOUR) -> np.ndarray:
    """The straightened plate in colour for the second reader, as whole numbers."""
    middle = quad.mean(0)
    wide = middle + (quad - middle) * ROOM
    return np.stack([np.floor(straighten(c, wide, size) + 0.5) for c in channels], -1).astype(np.uint8)


def read_boxes(image: np.ndarray, boxes: list[tuple], corners: Net, reader: Net, second: Net | None = None) -> list[tuple[np.ndarray, np.ndarray]]:
    """[(quad in image pixels, character probabilities)] for each box."""
    if not boxes:
        return []
    rgb = image.astype(np.float32)
    k, colours, crops = 1 + 2 * MARGIN, [], []
    for x, y, w, h in boxes:
        c = [cut(rgb[:, :, i], x - w * MARGIN, y - h * MARGIN, w * k, h * k, *CROP) for i in range(3)]
        colours.append(c)
        crops.append(0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2])
    loose = np.stack([cut(c, 0, 0, *CROP, LOOSE[1], LOOSE[0]) for c in crops])[:, None].astype(np.float32)
    m = MARGIN / k
    plain = np.array([[m, m], [1 - m, m], [1 - m, 1 - m], [m, 1 - m]]) * CROP
    quads = [q if sound(q) else plain for q in corners(loose).astype(float) * CROP]
    probs = reader(np.stack([straighten(c, q) for c, q in zip(crops, quads)])[:, None].astype(np.float32))
    if second:
        probs = agree(probs, second(np.stack([colour_flat(c, q) for c, q in zip(colours, quads)])).reshape(probs.shape))
    back = [np.array([x - w * MARGIN, y - h * MARGIN]) + q / CROP * (w * k, h * k) for (x, y, w, h), q in zip(boxes, quads)]
    return list(zip(back, probs))


def read(image: np.ndarray, detector: Net, corners: Net, reader: Net, second: Net | None = None, found: list | None = None) -> list[Found]:
    found = detect(image, detector) if found is None else found
    out: list[Found] = []
    for (box, score), (quad, probs) in zip(found, read_boxes(image, [b for b, _ in found], corners, reader, second)):
        r = decode(probs)
        # A faint detection counts only if it can be read as a Ghanaian plate.
        if score < SURE and (r.kind == "other" or min(r.chars) < 0.5 or r.confidence < PROOF):
            continue
        if any(overlap(f.box, box) > 0.3 for f in out):
            continue
        out.append(Found(box, score, quad, probs, r))
    return out


def onnx_net(path, threads: int = 4) -> Net:
    import onnxruntime as ort

    o = ort.SessionOptions()
    o.intra_op_num_threads = threads
    s = ort.InferenceSession(str(path), o, providers=["CPUExecutionProvider"])
    name = s.get_inputs()[0].name
    return lambda x: s.run(None, {name: x})[0]


def torch_net(net) -> Net:
    import torch

    net.eval()

    def run(x: np.ndarray) -> np.ndarray:
        with torch.no_grad():
            return net(torch.from_numpy(x)).numpy()

    return run
