"""Renders the synthetic training plates to data/gatebook/synth-*.npz.

    python training/render.py --count 48000 --workers 6
"""

from __future__ import annotations

import argparse
import random
import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import cv2
import numpy as np

from gatebook.grammar import encode, sample
from gatebook.synth import CROP, photograph, plate

OUT = Path("data/gatebook")


def backgrounds(rng: random.Random, folder: Path, n: int) -> list[np.ndarray]:
    files = sorted(folder.glob("*.jpg"))
    return [cv2.imread(str(f)) for f in rng.sample(files, min(n, len(files)))]


def shard(args: tuple[int, int, str, str | None]) -> str:
    seed, count, folder, kind = args
    cv2.setNumThreads(1)
    rng = random.Random(seed)
    scenes = backgrounds(rng, Path(folder), 160)
    images, corners, labels = np.empty((count, CROP[1], CROP[0]), np.uint8), np.empty((count, 4, 2), np.float32), np.empty((count, 10), np.uint8)
    for i in range(count):
        im, text = plate(rng, *sample(rng, kind)) if kind else plate(rng)
        s = rng.choice(scenes)
        h, w = s.shape[:2]
        cw = rng.randint(60, max(61, w // 2))
        ch = min(h, cw * 2 // 3)
        x, y = rng.randint(0, w - cw), rng.randint(0, h - ch)
        patch = cv2.resize(s[y : y + ch, x : x + cw], CROP)[:, :, ::-1]
        crop, corners[i] = photograph(rng, im, patch)
        images[i] = cv2.cvtColor(crop, cv2.COLOR_RGB2GRAY)
        labels[i] = encode(text)
    out = OUT / f"synth-{seed:03d}.npz"
    np.savez(out, images=images, corners=corners, labels=labels)
    return out.name


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--count", type=int, default=48000)
    p.add_argument("--workers", type=int, default=6)
    p.add_argument("--first-seed", type=int, default=0)
    p.add_argument("--scenes", default="data/yolo/images/train", help="photos to use as surroundings")
    p.add_argument("--kind", choices=("bike",), help="only this kind of plate")
    a = p.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    t, per = time.time(), min(4000, a.count)
    jobs = [(a.first_seed + i, per, a.scenes, a.kind) for i in range(-(-a.count // per))]
    with ProcessPoolExecutor(a.workers) as pool:
        for name in pool.map(shard, jobs):
            print(f"{name}  {time.time() - t:.0f}s", flush=True)


if __name__ == "__main__":
    main()
