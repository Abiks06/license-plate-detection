"""Scores the whole pipeline on the 310 real Ghanaian plates, start to finish: find, straighten, read.

    python training/evaluate.py                 the ONNX files the app serves
    python training/evaluate.py --checkpoints   the latest training checkpoints
    python training/evaluate.py --ablate        what each part adds
    python training/evaluate.py --tune          choose the decoder's priors, on development plates only
"""

from __future__ import annotations

import argparse
import itertools
import json
import pickle
from pathlib import Path

import cv2
import numpy as np

from gatebook import grammar, pipeline
from gatebook.nets import MARGIN
from gatebook.pipeline import MAYBE, SURE, detect, onnx_net, overlap, read, read_boxes, torch_net
from gatebook.plates310 import load, score

MODELS = Path("web/public/model")
SECOND = Path("data/fast-plate-ocr/cct-s-v2-global.fp16.onnx")
RESULTS = Path("training/results.json")
CACHE = Path("data/gatebook/detections.pkl")


def networks(checkpoints: bool):
    if checkpoints:
        import torch

        from gatebook.nets import CornerFinder, Reader

        out = []
        for net, name in ((CornerFinder(), "corners"), (Reader(), "reader")):
            net.load_state_dict(torch.load(f"runs/gatebook/{name}.pt")["average"])
            out.append(torch_net(net))
        return [*out, onnx_net(SECOND)]
    m = json.loads((MODELS / "models.json").read_text())
    return [onnx_net(MODELS / m[k]["file"]) for k in ("corners", "reader", "second")]


def detections(photos, images, fresh: bool):
    """Finding plates is the slow part and doesn't change between readers, so keep its answers."""
    if CACHE.exists() and not fresh:
        return pickle.loads(CACHE.read_bytes())
    net = onnx_net(next(MODELS.glob("detector-*.onnx")))
    found = [detect(im, net) for im in images]
    CACHE.parent.mkdir(parents=True, exist_ok=True)
    CACHE.write_bytes(pickle.dumps(found))
    return found


def truth_box(plate, image):
    h, w = image.shape[:2]
    cx, cy, bw, bh = plate["box"]
    return (cx - bw / 2) * w, (cy - bh / 2) * h, bw * w, bh * h


def measure(photos, images, found, corners, reader, second):
    """Every labelled plate with what was read there, and how many faint boxes were accepted where no label is."""
    rows = []  # (read, truth, dev, how)
    extra = 0
    for photo, image, boxes in zip(photos, images, found):
        plates = read(image, None, corners, reader, second, boxes)
        matched = set()
        for t in photo.plates:
            box = truth_box(t, image)
            best = max(plates, key=lambda f: overlap(f.box, box), default=None)
            if best is None or overlap(best.box, box) < 0.5:
                rows.append(("", t["text"], t["dev"], "missed", False))
                continue
            matched.add(id(best))
            rows.append((grammar.bare(best.reading.text), t["text"], t["dev"], "faint" if best.score < SURE else "found", best.reading.sure))
        extra += sum(id(f) not in matched and f.score < SURE for f in plates)
    return rows, extra


def summary(rows) -> dict:
    result = {
        split: score([(r, t) for r, t, dev, *_ in rows if split == "all" or dev == (split == "dev")])
        for split in ("dev", "test", "all")
    }
    result["found"] = round(sum(r[3] != "missed" for r in rows) / len(rows), 4)
    result["rescued_by_reading"] = sum(r[3] == "faint" for r in rows)
    certain = [r for r in rows if r[4]]
    result["called_certain"] = len(certain)
    result["certain_and_right"] = sum(r[0] == r[1] for r in certain)
    return result


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--checkpoints", action="store_true")
    p.add_argument("--tune", action="store_true")
    p.add_argument("--ablate", action="store_true")
    p.add_argument("--fresh", action="store_true", help="run the detector again instead of using its kept answers")
    p.add_argument("--errors", action="store_true", help="list misread development plates")
    a = p.parse_args()

    photos = load()
    images = [cv2.imread(str(f.path))[:, :, ::-1] for f in photos]
    found = detections(photos, images, a.fresh)
    corners, reader, second = networks(a.checkpoints)

    if a.tune:
        tune(photos, images, found, corners, reader, second)
        return

    if a.ablate:
        both, m = pipeline.agree, MARGIN / (1 + 2 * MARGIN)
        box = np.array([[m, m], [1 - m, m], [1 - m, 1 - m], [m, 1 - m]], np.float32)
        unstraightened = lambda x: np.repeat(box[None], len(x), 0)  # noqa: E731
        kept = json.loads(RESULTS.read_text())
        kept["ablation"] = {}
        for name, c, mix in (
            ("own reader only", corners, lambda own, other: own),
            ("second reader only", corners, lambda own, other: other),
            ("both, not straightened", unstraightened, both),
            ("both, straightened", corners, both),
        ):
            pipeline.agree = mix
            rows, _ = measure(photos, images, found, c, reader, second)
            kept["ablation"][name] = {k: v["exact"] for k, v in summary(rows).items() if k in ("dev", "test", "all")}
            print(f"{name:24}", kept["ablation"][name])
        RESULTS.write_text(json.dumps(kept, indent=2) + "\n")
        return

    rows, extra = measure(photos, images, found, corners, reader, second)
    result = summary(rows)
    result["faint_boxes_accepted_elsewhere"] = extra
    print(json.dumps(result, indent=2))
    if a.errors:
        for r, t, dev, how, _ in rows:
            if dev and r != t:
                print(f"  {t:10} read as {r or '-':10} {how}")
    if not a.checkpoints:
        kept = json.loads(RESULTS.read_text()) if RESULTS.exists() else {}
        RESULTS.write_text(json.dumps({**kept, "gatebook": result}, indent=2) + "\n")


def tune(photos, images, found, corners, reader, second) -> None:
    """Tries decoder priors on the development plates. The test plates are not looked at."""
    pairs = []
    for photo, image, boxes in zip(photos, images, found):
        for t in photo.plates:
            box = truth_box(t, image)
            best = max((b for b, s in boxes if s >= MAYBE), key=lambda b: overlap(b, box), default=None)
            if t["dev"] and best and overlap(best, box) >= 0.5:
                pairs.append((read_boxes(image, [best], corners, reader, second)[0][1], t["text"]))
    scores = []
    for letter, region, margin in itertools.product((0, -1, -2, -3), (-1, -2, -3, -4.5), (6, 9, 12, 16)):
        grammar.KIND_PRIOR["letter"], grammar.UNKNOWN_REGION, grammar.FOREIGN_MARGIN = letter, region, margin
        right = sum(grammar.bare(grammar.decode(probs).text) == t for probs, t in pairs)
        scores.append((right, letter, region, margin))
    scores.sort(reverse=True)
    print(f"{len(pairs)} development plates found; best settings (right, letter prior, unknown region, foreign margin):")
    print("\n".join(map(str, scores[:8])), "\n worst", scores[-1])


if __name__ == "__main__":
    main()
