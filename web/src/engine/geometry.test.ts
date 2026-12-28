import { expect, it } from 'vitest';
import { cut, fit, homography, overlap, soundQuad, straighten, thin, toBoxes } from './geometry';
import type { Quad } from './types';

const square: Quad = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];

it('maps the unit square onto a tilted quad', () => {
  const q: Quad = [{ x: 3, y: 5 }, { x: 40, y: 2 }, { x: 44, y: 21 }, { x: 1, y: 30 }];
  const m = homography(q);
  const at = (u: number, v: number) => {
    const w = m[6] * u + m[7] * v + 1;
    return [(m[0] * u + m[1] * v + m[2]) / w, (m[3] * u + m[4] * v + m[5]) / w];
  };
  [[0, 0], [1, 0], [1, 1], [0, 1]].forEach(([u, v], i) => {
    expect(at(u, v)[0]).toBeCloseTo(q[i].x);
    expect(at(u, v)[1]).toBeCloseTo(q[i].y);
  });
});

it('straightening an upright rectangle is just a crop', () => {
  const src = { width: 10, height: 10, data: Float32Array.from({ length: 100 }, (_, i) => i) };
  expect([...straighten(src, square, 10, 10)].map((v) => Math.round(v * 1000) / 1000)).toEqual([...src.data]);
  expect([...cut(src, 0, 0, 10, 10, 10, 10).data]).toEqual([...src.data]);
});

it('repeats the edge when a cut runs past the image', () => {
  const src = { width: 2, height: 1, data: Float32Array.of(10, 20) };
  expect([...cut(src, -2, 0, 6, 1, 6, 1).data]).toEqual([10, 10, 10, 20, 20, 20]);
});

it('undoes the letterbox', () => {
  const f = fit(1280, 720, 640);
  const out = Float32Array.of(320, 320, 100, 50, 0.9); // one anchor at the centre
  expect(toBoxes(out, 1, 0.5, f, 1280, 720)[0]).toMatchObject({ x: 540, y: 310, w: 200, h: 100 });
});

it('keeps one box per plate', () => {
  const a = { x: 0, y: 0, w: 10, h: 10, score: 0.9 };
  expect(thin([{ ...a, x: 1, score: 0.5 }, a, { ...a, x: 50 }])).toHaveLength(2);
  expect(overlap(a, a)).toBe(1);
});

it('spots folded quads', () => {
  expect(soundQuad(square)).toBe(true);
  expect(soundQuad([square[0], square[2], square[1], square[3]])).toBe(false);
});
