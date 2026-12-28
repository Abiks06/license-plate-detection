import type { Box, Picture, Point, Quad } from './types';

export type Grey = { width: number; height: number; data: Float32Array };

/** How the source was fitted into the detector's square input. */
export type Fit = { scale: number; dx: number; dy: number };

export function fit(width: number, height: number, size: number): Fit {
  const scale = Math.min(size / width, size / height);
  return { scale, dx: (size - width * scale) / 2, dy: (size - height * scale) / 2 };
}

/** Detector output [4 + 1, anchors] to boxes in source pixels. */
export function toBoxes(out: Float32Array, anchors: number, threshold: number, f: Fit, width: number, height: number): Box[] {
  const boxes: Box[] = [];
  for (let i = 0; i < anchors; i++) {
    const score = out[4 * anchors + i];
    if (score < threshold) continue;
    const [cx, cy, w, h] = [out[i], out[anchors + i], out[2 * anchors + i], out[3 * anchors + i]];
    const x0 = clamp((cx - w / 2 - f.dx) / f.scale, 0, width);
    const y0 = clamp((cy - h / 2 - f.dy) / f.scale, 0, height);
    const x1 = clamp((cx + w / 2 - f.dx) / f.scale, 0, width);
    const y1 = clamp((cy + h / 2 - f.dy) / f.scale, 0, height);
    if (x1 - x0 >= 8 && y1 - y0 >= 4) boxes.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0, score });
  }
  return boxes;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function overlap(a: Box, b: Box): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (w <= 0 || h <= 0) return 0;
  return (w * h) / (a.w * a.h + b.w * b.h - w * h);
}

/** Keeps the best of each group of overlapping boxes. */
export function thin(boxes: Box[], limit = 0.45, most = 24): Box[] {
  const kept: Box[] = [];
  for (const b of [...boxes].sort((p, q) => q.score - p.score)) {
    if (kept.every((k) => overlap(k, b) <= limit)) kept.push(b);
    if (kept.length === most) break;
  }
  return kept;
}

/** The matrix taking the unit square onto a quad, as [a b c d e f g h] with i = 1. */
export function homography(q: Quad): number[] {
  const [p0, p1, p2, p3] = q;
  const sx = p0.x - p1.x + p2.x - p3.x;
  const sy = p0.y - p1.y + p2.y - p3.y;
  const [dx1, dy1, dx2, dy2] = [p1.x - p2.x, p1.y - p2.y, p3.x - p2.x, p3.y - p2.y];
  const det = dx1 * dy2 - dx2 * dy1;
  const g = (sx * dy2 - dx2 * sy) / det;
  const h = (dx1 * sy - sx * dy1) / det;
  return [p1.x - p0.x + g * p1.x, p3.x - p0.x + h * p3.x, p0.x, p1.y - p0.y + g * p1.y, p3.y - p0.y + h * p3.y, p0.y, g, h];
}

const project = (m: number[], u: number, v: number): Point => {
  const w = m[6] * u + m[7] * v + 1;
  return { x: (m[0] * u + m[1] * v + m[2]) / w, y: (m[3] * u + m[4] * v + m[5]) / w };
};

/** Bilinear sample with the edge repeated; pixel centres sit at .5, as in PyTorch's grid_sample. */
function sample(data: ArrayLike<number>, width: number, height: number, channels: number, channel: number, x: number, y: number) {
  x = clamp(x - 0.5, 0, width - 1);
  y = clamp(y - 0.5, 0, height - 1);
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const x1 = Math.min(x0 + 1, width - 1), y1 = Math.min(y0 + 1, height - 1);
  const [fx, fy] = [x - x0, y - y0];
  const at = (px: number, py: number) => data[(py * width + px) * channels + channel];
  return (at(x0, y0) * (1 - fx) + at(x1, y0) * fx) * (1 - fy) + (at(x0, y1) * (1 - fx) + at(x1, y1) * fx) * fy;
}

/** Splits a picture into red, green and blue planes. */
export function toPlanes(rgba: ArrayLike<number>, width: number, height: number): Grey[] {
  return [0, 1, 2].map((c) => {
    const data = new Float32Array(width * height);
    for (let i = 0, p = c; i < data.length; i++, p += 4) data[i] = rgba[p];
    return { width, height, data };
  });
}

/** Resizes part of an image (which may run past its edges), averaging several samples per pixel when shrinking. */
export function cut(src: Grey, x: number, y: number, w: number, h: number, width: number, height: number): Grey {
  const [sx, sy] = [w / width, h / height];
  const [nx, ny] = [Math.max(1, Math.ceil(sx)), Math.max(1, Math.ceil(sy))];
  const data = new Float32Array(width * height);
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      let sum = 0;
      for (let b = 0; b < ny; b++) {
        for (let a = 0; a < nx; a++) sum += sample(src.data, src.width, src.height, 1, 0, x + (i + (a + 0.5) / nx) * sx, y + (j + (b + 0.5) / ny) * sy);
      }
      data[j * width + i] = sum / (nx * ny);
    }
  }
  return { width, height, data };
}

/** Lays the quad flat into a width x height rectangle. */
export function straighten(src: Grey, quad: Quad, width: number, height: number): Float32Array {
  const m = homography(quad);
  const out = new Float32Array(width * height);
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      const p = project(m, (i + 0.5) / width, (j + 0.5) / height);
      out[j * width + i] = sample(src.data, src.width, src.height, 1, 0, p.x, p.y);
    }
  }
  return out;
}

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** The straightened plate as whole-number colour, with a little border, for the second reader. */
export function colourFlat(planes: Grey[], quad: Quad, room: number, width: number, height: number): Uint8Array {
  const cx = quad.reduce((s, p) => s + p.x, 0) / 4, cy = quad.reduce((s, p) => s + p.y, 0) / 4;
  const wide = quad.map((p) => ({ x: cx + (p.x - cx) * room, y: cy + (p.y - cy) * room })) as Quad;
  const out = new Uint8Array(width * height * 3);
  planes.forEach((plane, c) => straighten(plane, wide, width, height).forEach((v, i) => (out[i * 3 + c] = Math.floor(v + 0.5))));
  return out;
}

/** In colour and at a size worth looking at, for the log's picture of the plate. */
export function picture(rgba: Uint8ClampedArray, srcWidth: number, srcHeight: number, quad: Quad, width = 240): Picture {
  const aspect = (distance(quad[0], quad[1]) + distance(quad[3], quad[2])) / (distance(quad[0], quad[3]) + distance(quad[1], quad[2]) || 1);
  const height = Math.round(width / clamp(aspect, 1.2, 5.2));
  const m = homography(quad);
  const data = new Uint8ClampedArray(width * height * 4);
  for (let j = 0, o = 0; j < height; j++) {
    for (let i = 0; i < width; i++, o += 4) {
      const p = project(m, (i + 0.5) / width, (j + 0.5) / height);
      for (let c = 0; c < 3; c++) data[o + c] = sample(rgba, srcWidth, srcHeight, 4, c, p.x, p.y);
      data[o + 3] = 255;
    }
  }
  return { width, height, data };
}

/** True for four corners that make a sensible plate: convex, clockwise, not folded flat. */
export function soundQuad(q: Quad): boolean {
  let area = 0;
  for (let i = 0; i < 4; i++) {
    const [a, b, c] = [q[i], q[(i + 1) % 4], q[(i + 2) % 4]];
    if ((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) <= 0) return false;
    area += a.x * b.y - b.x * a.y;
  }
  return area / 2 > 16;
}
