"""Cuts real plates out of the detector's training photos and labels the ones two outside readers agree on.

Synthetic plates teach the alphabet; these teach what real paint, dirt and cameras look like, and keep
the reader able to read plates that aren't Ghanaian. Labels come from fast-plate-ocr's two public models
(MIT): a crop is kept only when both give the same text with high confidence. No Ghanaian test photo is used.

    python training/label_real.py --splits train
"""

from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import cv2
import numpy as np
import onnxruntime as ort

from gatebook.grammar import ALPHABET, BLANK
from gatebook.nets import MARGIN
from gatebook.synth import CROP

CACHE = Path.home() / ".cache/fast-plate-ocr"
TEACHERS = ("cct-s-v2-global-model/cct_s_v2_global.onnx", "cct-xs-v2-global-model/cct_xs_v2_global.onnx")


def crops(photo: Path) -> list[tuple[np.ndarray, np.ndarray]]:
    """(loose grey crop at CROP size, tight RGB 128x64) for each labelled plate at least 48 px wide."""
    label = Path(str(photo).replace("images", "labels")).with_suffix(".txt")
    boxes = [tuple(map(float, line.split()[1:5])) for line in label.read_text().splitlines() if line] if label.exists() else []
    if not boxes:
        return []
    im = cv2.imread(str(photo))
    H, W = im.shape[:2]
    out = []
    for cx, cy, w, h in boxes:
        if w * W < 48 or h * H < 14:
            continue

        def cut(m: float, size: tuple[int, int]) -> np.ndarray:
            bw, bh = w * W * (1 + 2 * m), h * H * (1 + 2 * m)
            x, y = cx * W - bw / 2, cy * H - bh / 2
            M = np.float32([[size[0] / bw, 0, -x * size[0] / bw], [0, size[1] / bh, -y * size[1] / bh]])
            return cv2.warpAffine(im, M, size, flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)

        out.append((cv2.cvtColor(cut(MARGIN, CROP), cv2.COLOR_BGR2GRAY), cut(0, (128, 64))[:, :, ::-1]))
    return out


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--splits", nargs="+", default=["train"])
    p.add_argument("--min-confidence", type=float, default=0.8, help="lowest character probability allowed")
    p.add_argument("--out", type=Path, default=Path("data/gatebook/real.npz"))
    a = p.parse_args()

    photos = [f for s in a.splits for f in sorted(Path(f"data/yolo/images/{s}").glob("*.jpg"))]
    with ThreadPoolExecutor(12) as pool:
        found = [c for cs in pool.map(crops, photos, chunksize=32) for c in cs]
    loose, tight = np.stack([c[0] for c in found]), np.stack([c[1] for c in found])
    print(f"{len(photos)} photos, {len(found)} plates", flush=True)

    texts, sure = [], np.ones(len(found), bool)
    for t in TEACHERS:
        s = ort.InferenceSession(str(CACHE / t), providers=["CPUExecutionProvider"])
        name = s.get_inputs()[0].name
        probs = np.concatenate([s.run(["plate"], {name: tight[i : i + 64]})[0] for i in range(0, len(tight), 64)])
        texts.append(probs.argmax(2))
        sure &= probs.max(2).min(1) > a.min_confidence
    labels = texts[0]
    keep = sure & (texts[0] == texts[1]).all(1) & ((labels != BLANK).sum(1) >= 4)
    np.savez(a.out, images=loose[keep], labels=labels[keep].astype(np.uint8))
    np.savez(a.out.with_name("real-unlabelled.npz"), images=loose[~keep])
    names = {"".join(ALPHABET[c] for c in row).strip("_") for row in labels[keep]}
    print(f"kept {keep.sum()} ({len(names)} distinct), e.g. {sorted(names)[::max(1, len(names) // 12)]}")


if __name__ == "__main__":
    main()
