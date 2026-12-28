# Gatebook

**The vehicle logbook that writes itself.** Point a phone or laptop camera at a gate. Gatebook reads each number plate and writes down when the vehicle came in and when it left. It is built for Ghanaian plates, runs entirely in the browser, and works offline. No picture or plate leaves the device.

**[Open Gatebook](https://platesight-xi.vercel.app)** (it starts with a demo, so you need no camera to try it)

![Gatebook reading a car at the gate, with today's log beside it](docs/gate.webp)

## What it does

- **Keeps the log.** The first sight of a vehicle is written as *in*, the next as *out*. A car that waits at the barrier is one visit, not twenty.
- **Reads from a camera, a video or a pile of photos.** Drop, paste or choose files. A video is read frame by frame, so no car is missed on a slow device.
- **Knows who is expected and who isn't.** Put plates on a list, and the panel under the camera turns green or red when they arrive. The barrier drawn above it lifts, or stays shut for a blocked one. A plate that differs by one look-alike character is flagged as *possibly* listed.
- **Says when it isn't sure.** Doubtful characters are underlined, and any plate can be corrected in place. Search allows for look-alikes, so `0` finds `D`.
- **Hides plates in photos.** Plates are painted over with flat colour, so there is nothing to sharpen back.
- **Exports to Excel,** and deletes old visits after a period you choose.

It follows the device's light or dark setting, works by keyboard and screen reader, and installs as an app.

## How well it reads

Measured on photos of Ghanaian plates that were not used to train anything in this repository. A plate counts only if **every character** is right, and a plate the detector misses counts as wrong.

| Whole plate right, start to finish | Gatebook | Version 1 |
| :-- | :-- | :-- |
| **Test plates** (208 plates, 71 vehicles) | **94.2%** | 78.8% |
| All plates (310 plates, 111 vehicles) | 93.5% | 79.0% |
| Test plates, each vehicle counted once | 90.6% | 75.1% |

The settings were chosen on the 102 development plates only. The test plates are different vehicles. I transcribed all of the plates by hand without seeing any model's reading; the labels are in [`training/labels`](training/labels/ghana-plates.csv) and the full scores in [`training/results.json`](training/results.json).

**It knows when it's right.** Gatebook called 263 of the 310 readings certain, and 261 of those were correct. The rest are marked for a person to check.

**Most of what's left is finding, not reading.** The detector misses 4.5% of the plates; of those it finds, 98.0% are read exactly.

**What each part adds,** on the test plates:

| | Whole plate right |
| :-- | :-- |
| Gatebook's own reader | 72.6% |
| The open-source reader | 88.9% |
| Both together, without straightening | 81.2% |
| **Both together, straightened** | **94.2%** |

My own reader is the weaker of the two, but it makes different mistakes, and that is what makes the pair strong.

These are single photos. On live video, Gatebook adds up the evidence from every frame of a passing car. I have no labelled Ghanaian video, so I can't put a number on that gain.

## How it works

```mermaid
flowchart LR
  A[Camera, video<br>or photo] --> B[Find plates<br>YOLO11n]
  B --> C[Find the four corners<br>0.57 M parameters]
  C --> D[Straighten]
  D --> E1[Own reader<br>0.62 M parameters]
  D --> E2[fast-plate-ocr<br>reader]
  E1 --> F[Agree, and fit Ghana's<br>plate layouts]
  E2 --> F
  F --> G[Add up frames<br>of the same car]
  G --> H[Logbook]
```

1. **Find.** A YOLO11n detector looks at the whole picture, and at four closer quarters of large photos. A faint detection is kept only if what's inside reads as a Ghanaian plate.
2. **Straighten.** A small network finds the plate's true corners, and the plate is flattened as if photographed head on. The reader never has to cope with steep angles.
3. **Read twice.** Two small networks each give a probability for every character in ten positions: one trained here, and the open-source [fast-plate-ocr](https://github.com/ankandrew/fast-plate-ocr) model. Their opinions count equally.
4. **Fit the layout.** The most probable text that fits a real layout wins: `GR 3966-21`, the older `GR 672 H`, motorcycles' `M-19-GR 903`, and the office-code design the DVLA [starts issuing on 1 February 2027](https://www.graphic.com.gh/news/general-news/dvla-to-begin-issuing-2027-vehicle-number-plates-from-feb-1-it-will-be-radio-frequency-identification-enabled.html), `GR 2224-AD`. If nothing Ghanaian comes close, the plate is given as printed.
5. **Remember.** Plates are followed from frame to frame, and clear frames count for more than blurred ones.

The corner finder and the first reader were designed and trained from scratch for this project, on a laptop, with drawn Ghanaian plates and real plates from other countries. [`training/`](training/README.md) has the whole recipe.

### Decisions

| Chose | Over | Because |
| :-- | :-- | :-- |
| Two small readers with equal say | the better one alone | They make different mistakes. Together they read 94.2% of test plates; the better one alone reads 88.9%. |
| Straighten the plate first | read the detector's box | It adds 13 points on the test plates. |
| Drawn plates for training | the 310 real ones | There are too few real ones to both train on and measure with, so they are kept for measuring. |
| One 5.4 MB detector | version 1's extra 19 MB model | Closer looks and "keep it only if it reads" recover faint plates without the download. |
| Start on the processor | wait for the graphics card | It's ready in about two seconds, and moves over only if the graphics card is measurably faster. |

### Speed

On an Intel i7-1255U laptop in Chrome, with one plate in view: 3 to 5 looks a second on the processor, about 7 on its built-in graphics. The networks are 10.6 MB together, downloaded once.

### Privacy and safety

The site sends a strict content security policy that blocks requests to any other server, and a [browser test](web/e2e/gate.spec.ts) fails if the app ever makes one or sends anything at all. The log is stored in the browser's own database.

## What it can't do

- Heavily blurred, dirty or cut-off plates are still misread. Check a reading before you act on it.
- The 2027 design was learned from drawings based on published descriptions. No public photos existed to test it on. Motorcycle plates were also learned from drawings only.
- The test photos are of parked and slow cars in Accra by day. Night, rain and fast traffic are untested.
- I tested it in Chrome on Windows, including at phone size, but not on real phones or in Safari or Firefox.
- The log lives in one browser on one device. It doesn't sync, and clearing the browser's data clears the log.

## Run it

```bash
cd web
npm install
npm run dev      # http://localhost:5173
npm test         # unit tests, including parity with the Python code
npm run build && npm run e2e   # browser tests, using your installed Chrome
```

Add `?backend=wasm` or `?backend=webgpu` to the address to force the processor or the graphics card.

```
web/src/engine/   find, straighten, read, follow
web/src/log/      visits, lists, storage
web/src/ui/       the five screens
web/e2e/          browser tests: reading, offline, accessibility, nothing sent
training/         drawing plates, training, scoring, export
```

## Background

Gatebook began as the license plate detection model from my Research Methods group project at Academic City University (February to May 2026), which I led. Version 1, *PlateSight*, is kept at the [`v1`](https://github.com/Abiks06/license-plate-detection/tree/v1) tag. Version 2 is a new app with a new reading pipeline; the detector's and the open-source reader's weights carry over.

## Credits and licence

- Test photos and demo: [Ghanaian License Plates](https://universe.roboflow.com/luther-eyandi/ghanaian-license-plates) (public domain).
- Detector training photos: [Vehicle Registration Plates](https://universe.roboflow.com/augmented-startups/vehicle-registration-plates-trudk) (CC BY 4.0) and [Open Images V7](https://storage.googleapis.com/openimages/web/index.html) (annotations CC BY 4.0, photos mostly CC BY 2.0).
- [Ultralytics YOLO11](https://github.com/ultralytics/ultralytics) (AGPL-3.0) for the detector; [fast-plate-ocr](https://github.com/ankandrew/fast-plate-ocr) (MIT) for the second reader and for labelling real plates.
- Fonts: Gabarito, Figtree and Barlow (SIL Open Font License). Icons: Lucide (ISC).

Licensed under [AGPL-3.0](LICENSE), as the detector requires.
