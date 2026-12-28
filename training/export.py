"""Writes the trained networks as ONNX for the browser, checks them, and writes the shared test vectors.

    python training/export.py
"""

from __future__ import annotations

import hashlib
import json
import random
import warnings
from pathlib import Path

import numpy as np
import onnx
import torch
from onnx import TensorProto, helper, numpy_helper

from gatebook.grammar import SLOTS, bare, decode, encode, sample
from gatebook.nets import FLAT, LOOSE, CornerFinder, Reader
from evaluate import SECOND
from gatebook.pipeline import agree, colour_flat, cut, onnx_net, straighten, torch_net

OUT, RUNS = Path("web/public/model"), Path("runs/gatebook")
VECTORS = Path("web/src/engine/vectors.json")


def halve(model: onnx.ModelProto) -> onnx.ModelProto:
    """Stores weights as float16 and widens them on load: half the download, the same arithmetic."""
    graph, casts = model.graph, []
    for w in graph.initializer:
        if w.data_type != TensorProto.FLOAT or np.prod(w.dims) < 64:
            continue
        name = w.name
        w.CopyFrom(numpy_helper.from_array(numpy_helper.to_array(w).astype(np.float16), name + "_half"))
        casts.append(helper.make_node("Cast", [name + "_half"], [name], to=TensorProto.FLOAT))
    nodes = list(graph.node)
    del graph.node[:]
    graph.node.extend(casts + nodes)
    onnx.checker.check_model(model)
    return model


def publish(stem: str, data: bytes) -> dict:
    """The name carries a hash of the contents, so browsers may keep the file for ever."""
    for old in OUT.glob(f"{stem}-*.onnx"):
        old.unlink()
    name = f"{stem}-{hashlib.sha256(data).hexdigest()[:10]}.onnx"
    (OUT / name).write_bytes(data)
    return {"file": name, "size": len(data)}


def export(net: torch.nn.Module, name: str, size: tuple[int, int]) -> dict:
    net.load_state_dict(torch.load(RUNS / f"{name}.pt")["average"])
    net.eval()
    x = torch.rand(3, 1, *size) * 255
    tmp = RUNS / f"{name}.onnx"
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        torch.onnx.export(net, (x,), str(tmp), input_names=["image"], output_names=["out"], opset_version=17, dynamo=False, dynamic_axes={"image": {0: "n"}, "out": {0: "n"}})
    entry = publish(name, halve(onnx.load(tmp)).SerializeToString())
    gap = np.abs(onnx_net(OUT / entry["file"])(x.numpy()) - torch_net(net)(x.numpy())).max()
    assert gap < 5e-3, f"{name}: ONNX differs from PyTorch by {gap}"
    print(f"{entry['file']}  {entry['size'] / 1e6:.2f} MB  largest difference {gap:.1e}")
    return entry


def vectors() -> None:
    """Inputs and answers from the Python side that the TypeScript side must reproduce."""
    rng, nrng = random.Random(7), np.random.default_rng(7)
    decoding = []
    for _ in range(60):
        # Noisy reader output: right most of the time, tempted by random rivals.
        logits = nrng.normal(0, 1.2, (SLOTS, 37))
        for i, c in enumerate(encode(sample(rng)[0])):
            logits[i, c] += rng.uniform(1.5, 8)
        probs = np.exp(logits) / np.exp(logits).sum(1, keepdims=True)
        probs = np.round(probs, 5)
        r = decode(probs)
        decoding.append({"probs": probs.flatten().tolist(), "text": r.text, "kind": r.kind, "confidence": round(r.confidence, 5)})
    picture = np.round(nrng.uniform(0, 255, (12, 20)))
    quad = np.array([[3.0, 2.0], [17.5, 1.0], [18.0, 9.5], [2.0, 11.0]])
    planes = [np.round(nrng.uniform(0, 255, (12, 20))) for _ in range(3)]
    x, y = decoding[0]["probs"], decoding[1]["probs"]
    geometry = {
        "width": 20, "height": 12, "data": picture.flatten().tolist(),
        "cut": {"args": [-2.5, 1.25, 21, 10, 7, 4], "out": np.round(cut(picture, -2.5, 1.25, 21, 10, 7, 4), 3).flatten().tolist()},
        "straighten": {"quad": quad.tolist(), "size": [9, 5], "out": np.round(straighten(picture, quad, (5, 9)), 3).flatten().tolist()},
    }
    second = {
        "planes": [p.flatten().tolist() for p in planes],
        "flat": colour_flat(planes, quad, (8, 16)).flatten().tolist(),
        "agree": np.round(agree(np.array(x).reshape(SLOTS, 37), np.array(y).reshape(SLOTS, 37)), 5).flatten().tolist(),
    }
    VECTORS.write_text(json.dumps({"decoding": decoding, "geometry": geometry, "second": second}) + "\n")
    print(f"{VECTORS}: {len(decoding)} readings, e.g. {[bare(d['text']) for d in decoding[:4]]}")


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    detector = next(OUT.glob("detector-*.onnx"))
    models = {
        "detector": {"file": detector.name, "size": detector.stat().st_size, "input": 640},
        "corners": export(CornerFinder(), "corners", LOOSE),
        "reader": export(Reader(), "reader", FLAT),
        "second": publish("second", SECOND.read_bytes()),
        "scores": {},
    }
    results = Path("training/results.json")
    if results.exists():
        r = json.loads(results.read_text())
        if "gatebook" in r and "previous_version" in r:
            models["scores"] = {
                "test": r["gatebook"]["test"]["exact"], "all": r["gatebook"]["all"]["exact"],
                "testBefore": r["previous_version"]["test"]["exact"], "allBefore": r["previous_version"]["all"]["exact"],
                "certain": round(r["gatebook"]["certain_and_right"] / r["gatebook"]["called_certain"], 4),
            }
    (OUT / "models.json").write_text(json.dumps(models, indent=2) + "\n")
    vectors()


if __name__ == "__main__":
    main()
