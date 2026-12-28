import { describe, expect, it } from 'vitest';
import { decode } from './grammar';
import { reads } from './testing';
import { Tracker } from './tracker';
import type { FoundPlate } from './types';

function plate(text: string, x: number, p = 0.95, rivals: Record<number, [string, number]> = {}): FoundPlate {
  const probs = reads(text, p, rivals);
  const box = { x, y: 100, w: 120, h: 40, score: 0.8 };
  const quad = [{ x, y: 100 }, { x: x + 120, y: 100 }, { x: x + 120, y: 140 }, { x, y: 140 }] as FoundPlate['quad'];
  return { box, quad, probs, reading: decode(probs), ground: 'white', picture: { width: 1, height: 1, data: new Uint8ClampedArray(4) } };
}

describe('Tracker', () => {
  it('reports a plate once, however long it stays', () => {
    const t = new Tracker();
    const out = Array.from({ length: 20 }, (_, i) => t.update([plate('GR396621', i * 4)], i * 100)).flat();
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ sure: true, reading: { text: 'GR 3966-21' } });
  });

  it('outvotes one bad frame', () => {
    const t = new Tracker();
    const frames = ['GR396621', 'GR396621', 'GR896621', 'GR396621'].map((s, i) => plate(s, i * 4, s === 'GR896621' ? 0.7 : 0.9));
    frames.forEach((f, i) => t.update([f], i * 100));
    expect(t.tracks[0].reading.text).toBe('GR 3966-21');
  });

  it('recovers a character no single frame was sure of', () => {
    const t = new Tracker();
    // Each frame leans the right way only slightly; together they settle it.
    for (let i = 0; i < 9; i++) t.update([plate('GR396621', i * 3, 0.94, i === 4 ? { 2: ['8', 0.93] } : {})], i * 100);
    expect(t.tracks[0].reading.text).toBe('GR 3966-21');
    expect(Math.min(...t.tracks[0].reading.chars)).toBeGreaterThan(0.95);
  });

  it('still works on a device that manages less than one look a second', () => {
    const t = new Tracker();
    const out = Array.from({ length: 4 }, (_, i) => t.update([plate('GR396621', i * 10)], i * 1300)).flat();
    expect(out.map((s) => s.reading.text)).toEqual(['GR 3966-21']);
  });

  it('keeps reporting a parked car, so the log knows it never left', () => {
    const t = new Tracker();
    const out = Array.from({ length: 700 }, (_, i) => t.update([plate('GR396621', 0)], i * 100)).flat();
    expect(out.map((s) => !!s.again)).toEqual([false, true, true]);
  });

  it('notices when the next car stops exactly where the last one stood', () => {
    const t = new Tracker();
    const out = Array.from({ length: 12 }, (_, i) => t.update([plate(i < 6 ? 'GG309617' : 'GW613620', 0)], i * 150)).flat();
    expect(out.map((s) => s.reading.text)).toEqual(['GG 3096-17', 'GW 6136-20']);
  });

  it('keeps two cars apart', () => {
    const t = new Tracker();
    const out = Array.from({ length: 5 }, (_, i) => t.update([plate('GR396621', i * 4), plate('AS227218', 400 - i * 4)], i * 100)).flat();
    expect(out.map((s) => s.reading.text).sort()).toEqual(['AS 2272-18', 'GR 3966-21']);
  });

  it('starts afresh when a different car takes the same spot', () => {
    const t = new Tracker();
    for (let i = 0; i < 5; i++) t.update([plate('GR396621', 0)], i * 100);
    t.update([], 2000);
    t.update([], 2100);
    const out = Array.from({ length: 5 }, (_, i) => t.update([plate('AS227218', 0)], 2200 + i * 100)).flat();
    expect(out.map((s) => s.reading.text)).toEqual(['AS 2272-18']);
  });

  it('offers a doubtful reading when the plate leaves too soon, and nothing for a single glimpse', () => {
    const t = new Tracker();
    t.update([plate('GR396621', 0, 0.8)], 0);
    t.update([plate('GR396621', 4, 0.8)], 100);
    expect(t.finish()).toMatchObject([{ sure: false }]);
    t.update([plate('GR396621', 0, 0.8)], 5000);
    expect(t.finish()).toEqual([]);
  });
});
