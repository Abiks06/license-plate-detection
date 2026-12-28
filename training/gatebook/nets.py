"""The two networks. Both are plain convolutions on greyscale so they stay quick in a browser on a CPU."""

from __future__ import annotations

import torch
import torch.nn.functional as F
from torch import Tensor, nn

from .grammar import ALPHABET, SLOTS

LOOSE = (64, 96)  # height, width of the corner finder's input: the detector's box grown by MARGIN
FLAT = (48, 144)  # height, width of the straightened plate the reader sees
MARGIN = 0.15


def conv(i: int, o: int, stride: int = 1, groups: int = 1) -> nn.Sequential:
    return nn.Sequential(nn.Conv2d(i, o, 3, stride, 1, groups=groups, bias=False), nn.BatchNorm2d(o), nn.ReLU(inplace=True))


class Residual(nn.Module):
    def __init__(self, c: int):
        super().__init__()
        self.a, self.b = conv(c, c), nn.Sequential(nn.Conv2d(c, c, 3, 1, 1, bias=False), nn.BatchNorm2d(c))

    def forward(self, x: Tensor) -> Tensor:
        return F.relu(x + self.b(self.a(x)))


def normalise(x: Tensor) -> Tensor:
    """Per-image contrast, inside the network so the app only hands over grey levels 0-255."""
    mean = x.mean((2, 3), keepdim=True)
    return (x - mean) / ((x - mean).pow(2).mean((2, 3), keepdim=True).sqrt() + 8.0)


class CornerFinder(nn.Module):
    """Grey 64x96 loose crop -> the plate's corners, [B, 4, 2] in 0-1, clockwise from top-left."""

    def __init__(self):
        super().__init__()
        self.body = nn.Sequential(conv(1, 16, 2), conv(16, 32), conv(32, 48, 2), conv(48, 64), conv(64, 80, 2), conv(80, 48))
        self.head = nn.Sequential(nn.Flatten(), nn.Linear(48 * 8 * 12, 96), nn.ReLU(inplace=True), nn.Linear(96, 8))
        m = MARGIN / (1 + 2 * MARGIN)
        self.register_buffer("rest", torch.tensor([m, m, 1 - m, m, 1 - m, 1 - m, m, 1 - m]))
        nn.init.zeros_(self.head[-1].weight)
        nn.init.zeros_(self.head[-1].bias)

    def forward(self, x: Tensor) -> Tensor:
        return (self.rest + self.head(self.body(normalise(x)))).reshape(-1, 4, 2)


class Reader(nn.Module):
    """Grey 48x144 straightened plate -> [B, 10, 37] character probabilities.

    Ten learned queries, one per character, each look over the whole feature map. That is what lets
    one network read both the long single-line plate and the square two-line one.
    """

    def __init__(self, dim: int = 128):
        super().__init__()
        self.body = nn.Sequential(
            conv(1, 24, 2), conv(24, 32), nn.MaxPool2d(2), conv(32, 64), Residual(64), nn.MaxPool2d(2),
            conv(64, dim), Residual(dim),
        )
        self.where = nn.Parameter(torch.randn(1, 6 * 18, dim) * 0.02)
        self.queries = nn.Parameter(torch.randn(1, SLOTS, dim) * 0.02)
        self.heads = 4
        self.key, self.value, self.ask = nn.Linear(dim, dim), nn.Linear(dim, dim), nn.Linear(dim, dim)
        self.join = nn.Linear(dim, dim)
        self.norm1, self.norm2, self.norm3 = nn.LayerNorm(dim), nn.LayerNorm(dim), nn.LayerNorm(dim)
        self.context = nn.Linear(SLOTS, SLOTS)  # lets each character see its neighbours
        self.think = nn.Sequential(nn.Linear(dim, dim * 2), nn.GELU(), nn.Linear(dim * 2, dim))
        self.drop = nn.Dropout(0.1)
        self.out = nn.Linear(dim, len(ALPHABET))

    def logits(self, x: Tensor) -> Tensor:
        f = self.norm1(self.body(normalise(x)).flatten(2).transpose(1, 2))
        n, d = f.shape[0], f.shape[2] // self.heads
        split = lambda t: t.reshape(t.shape[0], -1, self.heads, d).transpose(1, 2)  # noqa: E731
        q, k, v = split(self.ask(self.queries)), split(self.key(f + self.where)), split(self.value(f + self.where))
        look = (q @ k.transpose(2, 3) / d**0.5).softmax(-1)
        s = self.join((look @ v).transpose(1, 2).reshape(n, SLOTS, -1)) + self.queries
        s = s + self.context(self.norm2(s).transpose(1, 2)).transpose(1, 2)
        s = s + self.think(self.norm3(s))
        return self.out(self.drop(s))

    def forward(self, x: Tensor) -> Tensor:
        return self.logits(x).softmax(-1)


def homography(quad: Tensor) -> Tensor:
    """[B, 4, 2] corners -> [B, 3, 3] mapping the unit square onto them."""
    x0, x1, x2, x3 = quad[:, 0], quad[:, 1], quad[:, 2], quad[:, 3]
    s, d1, d2 = x0 - x1 + x2 - x3, x1 - x2, x3 - x2
    det = d1[:, 0] * d2[:, 1] - d2[:, 0] * d1[:, 1]
    g = (s[:, 0] * d2[:, 1] - d2[:, 0] * s[:, 1]) / det
    h = (d1[:, 0] * s[:, 1] - s[:, 0] * d1[:, 1]) / det
    a = x1 - x0 + g[:, None] * x1
    b = x3 - x0 + h[:, None] * x3
    one = torch.ones_like(g)
    return torch.stack([a[:, 0], b[:, 0], x0[:, 0], a[:, 1], b[:, 1], x0[:, 1], g, h, one], 1).reshape(-1, 3, 3)


def straighten(images: Tensor, quad: Tensor, size: tuple[int, int] = FLAT) -> Tensor:
    """Cuts the plate out of [B, C, H, W] images along its corners (0-1) and lays it flat."""
    h, w = size
    v, u = torch.meshgrid((torch.arange(h) + 0.5) / h, (torch.arange(w) + 0.5) / w, indexing="ij")
    p = torch.stack([u, v, torch.ones_like(u)], -1).reshape(1, -1, 3).to(images)
    q = p @ homography(quad).transpose(1, 2)
    grid = (q[..., :2] / q[..., 2:]).reshape(-1, h, w, 2) * 2 - 1
    return F.grid_sample(images, grid, mode="bilinear", padding_mode="border", align_corners=False)
