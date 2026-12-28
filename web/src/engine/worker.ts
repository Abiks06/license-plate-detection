/// <reference lib="webworker" />
// Everything heavy happens here: find plates, find their corners, straighten them, read them.

import cpuLoader from 'onnxruntime-web/ort-wasm-simd-threaded.mjs?url';
import gpuLoader from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url';
import type { InferenceSession, Tensor } from 'onnxruntime-web/wasm';
import { colourFlat, cut, fit, overlap, picture, soundQuad, straighten, thin, toBoxes, toPlanes } from './geometry';
import { ALPHABET, SLOTS, agree, decode } from './grammar';
import { groundOf } from './ground';
import type { Backend, Box, FoundPlate, FromWorker, Mode, Quad, ToWorker } from './types';

declare const self: DedicatedWorkerGlobalScope;

// These sizes are what the networks were trained on (training/gatebook/nets.py).
const MARGIN = 0.15;
const CROP = { w: 192, h: 128 };
const LOOSE = { w: 96, h: 64 };
const FLAT = { w: 144, h: 48 };
const COLOUR = { w: 128, h: 64 };
const ROOM = 1.06;

// A box above SURE is a plate. Between MAYBE and SURE it counts only if it can be read as one.
const SURE = 0.35;
const MAYBE = 0.12;
const PROOF = 0.9;

let ort: typeof import('onnxruntime-web/wasm');
let detector: InferenceSession, corners: InferenceSession, reader: InferenceSession, second: InferenceSession;
let size = 640;
let square: OffscreenCanvas;
let input: Float32Array;
const scratch = new OffscreenCanvas(1, 1);

const post = (m: FromWorker, transfer: Transferable[] = []) => self.postMessage(m, transfer);

async function start(m: Extract<ToWorker, { type: 'start' }>) {
  ort = m.backend === 'webgpu' ? await import('onnxruntime-web/webgpu') : await import('onnxruntime-web/wasm');
  ort.env.wasm.wasmPaths = { mjs: m.backend === 'webgpu' ? gpuLoader : cpuLoader };
  ort.env.wasm.wasmBinary = m.wasm;
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1;
  ort.env.logLevel = 'error';
  size = m.input;
  square = new OffscreenCanvas(size, size);
  input = new Float32Array(3 * size * size);
  const open = (bytes: ArrayBuffer, provider: Backend) =>
    ort.InferenceSession.create(new Uint8Array(bytes), { executionProviders: [provider], graphOptimizationLevel: 'all', logSeverityLevel: 3 });
  detector = await open(m.detector, m.backend);
  // The small networks stay on the CPU: moving a plate to the GPU and back costs more than reading it.
  corners = await open(m.corners, 'wasm');
  reader = await open(m.reader, 'wasm');
  second = await open(m.second, 'wasm');
  // First runs compile kernels and shaders; do that before anyone is waiting.
  await run(detector, input, [1, 3, size, size]);
  await run(corners, new Float32Array(LOOSE.w * LOOSE.h), [1, 1, LOOSE.h, LOOSE.w]);
  await run(reader, new Float32Array(FLAT.w * FLAT.h), [1, 1, FLAT.h, FLAT.w]);
  await run(second, new Uint8Array(COLOUR.w * COLOUR.h * 3), [1, COLOUR.h, COLOUR.w, 3]);
  post({ type: 'ready', backend: m.backend });
}

async function run(session: InferenceSession, data: Float32Array | Uint8Array, dims: number[]): Promise<Tensor> {
  const out = await session.run({ [session.inputNames[0]]: data instanceof Uint8Array ? new ort.Tensor('uint8', data, dims) : new ort.Tensor('float32', data, dims) });
  return out[session.outputNames[0]];
}

/** Runs the detector on one region of the image, returning boxes in image pixels. */
async function find(image: ImageBitmap, x: number, y: number, w: number, h: number): Promise<Box[]> {
  const f = fit(w, h, size);
  const ctx = square.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = 'rgb(114,114,114)';
  ctx.fillRect(0, 0, size, size);
  ctx.drawImage(image, x, y, w, h, f.dx, f.dy, w * f.scale, h * f.scale);
  const { data } = ctx.getImageData(0, 0, size, size);
  const plane = size * size;
  for (let i = 0, p = 0; i < plane; i++, p += 4) {
    input[i] = data[p] / 255;
    input[plane + i] = data[p + 1] / 255;
    input[2 * plane + i] = data[p + 2] / 255;
  }
  const out = await run(detector, input, [1, 3, size, size]);
  return toBoxes(out.data as Float32Array, out.dims[2], MAYBE, f, w, h).map((b) => ({ ...b, x: b.x + x, y: b.y + y }));
}

/** Large photos get a second, closer look in four overlapping quarters, for plates too small at full view. */
async function findAll(image: ImageBitmap, mode: Mode): Promise<Box[]> {
  const { width: W, height: H } = image;
  const boxes = await find(image, 0, 0, W, H);
  if (mode === 'still' && Math.max(W, H) >= size * 1.5) {
    const [w, h] = [Math.round(W * 0.6), Math.round(H * 0.6)];
    for (const [x, y] of [[0, 0], [W - w, 0], [0, H - h], [W - w, H - h]]) {
      const inside = await find(image, x, y, w, h);
      // A plate cut by the quarter's edge is seen whole elsewhere; drop the stump.
      const touches = (b: Box) =>
        (x > 0 && b.x < x + 2) || (y > 0 && b.y < y + 2) || (x + w < W && b.x + b.w > x + w - 2) || (y + h < H && b.y + b.h > y + h - 2);
      boxes.push(...inside.filter((b) => !touches(b)));
    }
  }
  return thin(boxes);
}

/** The pixels around a box, at most ~600 px wide, with the scale they were drawn at. */
function grab(image: ImageBitmap, b: Box) {
  const m = MARGIN + 0.1;
  const x = Math.max(0, Math.floor(b.x - b.w * m)), y = Math.max(0, Math.floor(b.y - b.h * m));
  const w = Math.min(image.width, Math.ceil(b.x + b.w * (1 + m))) - x, h = Math.min(image.height, Math.ceil(b.y + b.h * (1 + m))) - y;
  const scale = Math.min(1, 600 / w);
  const [sw, sh] = [Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale))];
  if (scratch.width < sw || scratch.height < sh) {
    scratch.width = Math.max(scratch.width, sw);
    scratch.height = Math.max(scratch.height, sh);
  }
  const ctx = scratch.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(image, x, y, w, h, 0, 0, sw, sh);
  return { x, y, sx: sw / w, sy: sh / h, width: sw, height: sh, rgba: ctx.getImageData(0, 0, sw, sh).data };
}

async function read(image: ImageBitmap, mode: Mode) {
  const t0 = performance.now();
  const boxes = await findAll(image, mode);
  const t1 = performance.now();
  if (!boxes.length) return { plates: [], timing: { find: t1 - t0, read: 0, total: t1 - t0 } };

  const n = boxes.length;
  const patches = boxes.map((b) => grab(image, b));
  const colours = patches.map((p, i) => {
    const b = boxes[i];
    const x = (b.x - b.w * MARGIN - p.x) * p.sx, y = (b.y - b.h * MARGIN - p.y) * p.sy;
    return toPlanes(p.rgba, p.width, p.height).map((plane) => cut(plane, x, y, b.w * (1 + 2 * MARGIN) * p.sx, b.h * (1 + 2 * MARGIN) * p.sy, CROP.w, CROP.h));
  });
  const crops = colours.map(([r, g, b]) => ({ ...r, data: r.data.map((v, i) => 0.299 * v + 0.587 * g.data[i] + 0.114 * b.data[i]) }));

  const loose = new Float32Array(n * LOOSE.w * LOOSE.h);
  crops.forEach((c, i) => loose.set(cut(c, 0, 0, CROP.w, CROP.h, LOOSE.w, LOOSE.h).data, i * LOOSE.w * LOOSE.h));
  const found = (await run(corners, loose, [n, 1, LOOSE.h, LOOSE.w])).data as Float32Array;

  const flat = new Float32Array(n * FLAT.w * FLAT.h);
  const colourFlats = new Uint8Array(n * COLOUR.w * COLOUR.h * 3);
  const quads = crops.map((c, i) => {
    const at = (k: number) => ({ x: found[i * 8 + 2 * k] * CROP.w, y: found[i * 8 + 2 * k + 1] * CROP.h });
    let quad: Quad = [at(0), at(1), at(2), at(3)];
    if (!soundQuad(quad)) {
      const m = MARGIN / (1 + 2 * MARGIN);
      const [l, t, r, b] = [m * CROP.w, m * CROP.h, (1 - m) * CROP.w, (1 - m) * CROP.h];
      quad = [{ x: l, y: t }, { x: r, y: t }, { x: r, y: b }, { x: l, y: b }];
    }
    flat.set(straighten(c, quad, FLAT.w, FLAT.h), i * FLAT.w * FLAT.h);
    colourFlats.set(colourFlat(colours[i], quad, ROOM, COLOUR.w, COLOUR.h), i * COLOUR.w * COLOUR.h * 3);
    const b = boxes[i];
    const back = (p: { x: number; y: number }) => ({
      x: b.x - b.w * MARGIN + (p.x / CROP.w) * b.w * (1 + 2 * MARGIN),
      y: b.y - b.h * MARGIN + (p.y / CROP.h) * b.h * (1 + 2 * MARGIN),
    });
    return quad.map(back) as Quad;
  });
  // Two readers that make different mistakes: each catches much of what the other gets wrong.
  const mine = (await run(reader, flat, [n, 1, FLAT.h, FLAT.w])).data as Float32Array;
  const other = (await run(second, colourFlats, [n, COLOUR.h, COLOUR.w, 3])).data as Float32Array;
  const probs = agree(mine, other);

  const per = SLOTS * ALPHABET.length;
  const plates: FoundPlate[] = [];
  boxes.forEach((box, i) => {
    const own = probs.slice(i * per, (i + 1) * per);
    const reading = decode(own);
    if (box.score < SURE && (reading.kind === 'other' || Math.min(...reading.chars) < 0.5 || reading.confidence < PROOF)) return;
    if (plates.some((p) => overlap(p.box, box) > 0.3)) return;
    const p = patches[i];
    const local = quads[i].map((q) => ({ x: (q.x - p.x) * p.sx, y: (q.y - p.y) * p.sy })) as Quad;
    const flatPicture = picture(p.rgba, p.width, p.height, local);
    plates.push({ box, quad: quads[i], probs: own, reading, ground: groundOf(flatPicture), picture: flatPicture });
  });
  const t2 = performance.now();
  return { plates, timing: { find: t1 - t0, read: t2 - t1, total: t2 - t0 } };
}

async function handle(m: ToWorker) {
  try {
    if (m.type === 'start') return await start(m);
    const { plates, timing } = await read(m.image, m.mode);
    post({ type: 'result', id: m.id, plates, timing }, plates.flatMap((p) => [p.probs.buffer, p.picture.data.buffer]));
  } catch (err) {
    post({ type: 'error', id: m.type === 'read' ? m.id : undefined, message: err instanceof Error ? err.message : String(err) });
  } finally {
    if (m.type === 'read') m.image.close();
  }
}

// One job at a time, in order.
let queue = Promise.resolve();
self.onmessage = (e: MessageEvent<ToWorker>) => {
  queue = queue.then(() => handle(e.data));
};
