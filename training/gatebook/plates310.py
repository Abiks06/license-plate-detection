"""The 310 hand-transcribed Ghanaian plates, split once into development and test.

Nothing here is ever trained on. Choices (priors, thresholds, margins) are made on the development
plates; the test plates are for the final score. The split is by plate number, so photos of the same
car never fall on both sides.
"""

from __future__ import annotations

import csv
import hashlib
from collections import defaultdict
from dataclasses import dataclass, field
from pathlib import Path

from .grammar import bare

LABELS = Path("training/labels/ghana-plates.csv")
PHOTOS = Path("data/external/ghana")


@dataclass
class Photo:
    path: Path
    plates: list[dict] = field(default_factory=list)  # box (cx, cy, w, h in 0-1), text, dev


def is_dev(text: str) -> bool:
    return hashlib.sha256(bare(text).encode()).digest()[0] < 256 * 0.35


def load() -> list[Photo]:
    files = {f.name: f for f in PHOTOS.rglob("*.jpg")}
    if not files:
        raise SystemExit(f"No photos in {PHOTOS}: see training/README.md for the download")
    photos: dict[str, Photo] = {}
    for r in csv.DictReader(open(LABELS, encoding="utf-8")):
        if not r["plate"]:
            continue  # too blurred or cut off for a person to read
        p = photos.setdefault(r["image"], Photo(files[r["image"]]))
        p.plates.append({"box": tuple(float(r[k]) for k in ("cx", "cy", "w", "h")), "text": bare(r["plate"]), "dev": is_dev(r["plate"])})
    return list(photos.values())


def errors(pred: str, truth: str) -> int:
    d = list(range(len(truth) + 1))
    for i, p in enumerate(pred, 1):
        prev, d[0] = d[0], i
        for j, t in enumerate(truth, 1):
            prev, d[j] = d[j], min(d[j] + 1, d[j - 1] + 1, prev + (p != t))
    return d[len(truth)]


def score(rows: list[tuple[str, str]]) -> dict:
    """rows: (read, truth). `per_car` weights every distinct plate equally, however many photos it has."""
    cars = defaultdict(list)
    for p, t in rows:
        cars[t].append(p == t)
    return {
        "plates": len(rows),
        "cars": len(cars),
        "exact": round(sum(p == t for p, t in rows) / len(rows), 4),
        "per_car": round(sum(sum(v) / len(v) for v in cars.values()) / len(cars), 4),
        "wrong_characters": round(sum(errors(p, t) for p, t in rows) / sum(len(t) for _, t in rows), 4),
    }
