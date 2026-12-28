import { expect, it } from 'vitest';
import { cut, straighten } from './geometry';
import { decode } from './grammar';
import type { Quad } from './types';
import vectors from './vectors.json';

// training/export.py wrote these answers with the Python code the scores were measured with.

it('decodes exactly as the training code does', () => {
  for (const v of vectors.decoding) {
    const r = decode(v.probs);
    expect(r).toMatchObject({ text: v.text, kind: v.kind });
    expect(r.confidence).toBeCloseTo(v.confidence, 4);
  }
});

const g = vectors.geometry;
const src = { width: g.width, height: g.height, data: Float32Array.from(g.data) };
const close = (a: ArrayLike<number>, b: number[]) => b.forEach((v, i) => expect(a[i]).toBeCloseTo(v, 2));

it('cuts and straightens exactly as the training code does', () => {
  const [x, y, w, h, width, height] = g.cut.args;
  close(cut(src, x, y, w, h, width, height).data, g.cut.out);
  const quad = g.straighten.quad.map(([qx, qy]) => ({ x: qx, y: qy })) as Quad;
  close(straighten(src, quad, g.straighten.size[0], g.straighten.size[1]), g.straighten.out);
});
