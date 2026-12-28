# Training Gatebook's networks

Four networks run in the app.

| | Job | Input | Parameters | Trained here |
| :-- | :-- | :-- | :-- | :-- |
| Detector | finds plates in the picture | 640 × 640 colour | 2.6 M (YOLO11n) | in version 1, on a cloud GPU |
| Corner finder | finds a plate's four corners | 96 × 64 grey | 0.57 M | yes, from scratch, in minutes on a laptop CPU |
| Reader | reads the straightened plate | 144 × 48 grey | 0.62 M | yes, from scratch, 75 minutes on a laptop CPU |
| Second reader | reads it again, independently | 128 × 64 colour | CCT-S | no: [fast-plate-ocr](https://github.com/ankandrew/fast-plate-ocr) (MIT) |

Run everything from the repository root. On Linux or macOS, replace `training/.venv/Scripts/python` with `training/.venv/bin/python`.

## Set up

```bash
python -m venv training/.venv
training/.venv/Scripts/python -m pip install torch --index-url https://download.pytorch.org/whl/cpu
training/.venv/Scripts/python -m pip install -r training/requirements.txt
```

## Data

**Drawn plates.** `render.py` draws Ghanaian plates in every layout, one or two lines, with slashed and plain zeros, bolts, dirt, glare, blur and perspective, and records the true corners and text. It uses the narrow sans-serif fonts installed on Windows; elsewhere, point `GATEBOOK_FONTS` at a folder of similar fonts.

```bash
training/.venv/Scripts/python training/render.py --count 48000
training/.venv/Scripts/python training/render.py --count 8000 --kind bike --first-seed 100
```

**Real plates.** `label_real.py` cuts plates out of the photos the detector was trained on, and labels a plate only when both public [fast-plate-ocr](https://github.com/ankandrew/fast-plate-ocr) models (MIT) read the same text with high confidence. That kept 4,328 of 5,144 plates. They teach the reader real paint, dirt and cameras, and they are almost all foreign plates. The photos come from version 1's `prepare_dataset.py` (tag [`v1`](https://github.com/Abiks06/license-plate-detection/tree/v1/training/scripts)), which writes `data/yolo`.

```bash
training/.venv/Scripts/python training/label_real.py --splits train
```

**Ghanaian test plates.** Download [Ghanaian License Plates](https://universe.roboflow.com/luther-eyandi/ghanaian-license-plates) (public domain) in *YOLOv11* format and unzip it into `data/external/ghana`. I transcribed the 310 readable plates by hand in [`labels/ghana-plates.csv`](labels/ghana-plates.csv). **They are never trained on.** They are split by plate number, so photos of one car never land on both sides:

- **development**, 102 plates of 40 vehicles, for choosing settings;
- **test**, 208 plates of 71 vehicles, for the score.

**The second reader.** Install `fast-plate-ocr[onnx]`, load `cct-s-v2-global-model` once so it downloads, and convert its weights to float16, or take the converted file from tag `v1` (`web/public/model/plate-reader.fp16.onnx`). Save it as `data/fast-plate-ocr/cct-s-v2-global.fp16.onnx`.

**The detector.** Copy [`detector-*.onnx`](../web/public/model) as served; `export.py` leaves it alone.

## Train, choose settings, export, score

```bash
training/.venv/Scripts/python training/train.py corners --minutes 9
training/.venv/Scripts/python training/train.py reader --minutes 75
training/.venv/Scripts/python training/evaluate.py --checkpoints --tune   # development plates only
training/.venv/Scripts/python training/export.py                          # ONNX files, test vectors
training/.venv/Scripts/python training/evaluate.py                        # scores the files the app serves
training/.venv/Scripts/python training/evaluate.py --ablate               # what each part adds
training/.venv/Scripts/python training/export.py                          # puts the scores in the app
```

Training saves as it goes: run the same command again to continue. The decoder's settings live in [`web/src/engine/plates.json`](../web/src/engine/plates.json), which the Python and TypeScript code both read.

`gatebook/pipeline.py` repeats the app's pipeline step for step, and `export.py` writes test vectors that the app's own tests must reproduce, so the scores describe the code that ships.

## The detector

[`detector/`](detector) holds the weights, training curves, settings and scores of version 1's fast model, which the app still uses. Its training code is at tag `v1`.
