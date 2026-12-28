// Follows plates from frame to frame and adds up what each frame saw, so a car driving past is read once, well.

import { overlap } from './geometry';
import { ALPHABET, SLOTS, decode, lookalikeDistance } from './grammar';
import type { Box, FoundPlate, Ground, Picture, Quad, Reading } from './types';

export type Track = {
  id: number;
  box: Box;
  quad: Quad;
  reading: Reading;
  ground: Ground;
  /** Straightened picture from the clearest frame. */
  picture: Picture;
  frames: number;
  firstSeen: number;
  lastSeen: number;
  settled: boolean;
};

export type Sighting = Pick<Track, 'id' | 'reading' | 'ground' | 'picture' | 'frames'> & {
  at: number;
  sure: boolean;
  /** Already reported, and still standing there. */
  again?: boolean;
};

type Memory = Track & {
  sum: Float64Array;
  weight: number;
  best: number;
  reported: number;
  grounds: Partial<Record<Ground, number>>;
  vx: number;
  vy: number;
};

const FORGET = 900; // ms unseen before a plate counts as gone, or longer on a device that looks less often
const REMIND = 30_000; // ms between reports of a plate that stays in view, so the log knows it never left
const ENOUGH = 3; // frames before a reading may settle

export const isSure = (r: Reading) => r.kind !== 'other' && r.confidence >= 0.9 && Math.min(...r.chars) >= 0.6;

export class Tracker {
  private memories: Memory[] = [];
  private next = 1;
  private lastLook?: number;
  private gap = 0;

  get tracks(): Track[] {
    return this.memories;
  }

  /** Feed one frame's plates. Returns readings that just became certain, or were the best we got before the plate left. */
  update(plates: FoundPlate[], now: number): Sighting[] {
    if (this.lastLook !== undefined) this.gap = this.gap ? this.gap * 0.7 + (now - this.lastLook) * 0.3 : now - this.lastLook;
    this.lastLook = now;
    const free = new Set(this.memories);
    const pairs = plates
      .flatMap((p) => this.memories.map((m) => ({ p, m, score: affinity(m, p, now) })))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score);
    const used = new Set<FoundPlate>();
    const out: Sighting[] = [];
    for (const { p, m } of pairs) {
      if (used.has(p) || !free.has(m)) continue;
      used.add(p);
      free.delete(m);
      this.see(m, p, now);
    }
    for (const p of plates) if (!used.has(p)) this.memories.push(this.begin(p, now));

    for (const m of this.memories) {
      if (!m.settled && m.frames >= ENOUGH && isSure(m.reading)) {
        m.settled = true;
        m.reported = now;
        out.push(sighting(m, true));
      } else if (m.settled && m.lastSeen === now && now - m.reported >= REMIND) {
        m.reported = now;
        out.push({ ...sighting(m, true), again: true });
      }
    }
    out.push(...this.expire(now - Math.max(FORGET, this.gap * 2.5)));
    return out;
  }

  /** The source stopped: settle whatever is still in view. */
  finish(): Sighting[] {
    return this.expire(Infinity);
  }

  private expire(before: number): Sighting[] {
    const gone = this.memories.filter((m) => m.lastSeen < before);
    this.memories = this.memories.filter((m) => m.lastSeen >= before);
    // Left before we were certain. Worth a doubtful entry only if it was seen properly and says something.
    return gone
      .filter((m) => !m.settled && m.frames >= 2 && m.reading.kind !== 'other' && m.reading.confidence >= 0.7)
      .map((m) => sighting(m, false));
  }

  private begin(p: FoundPlate, now: number): Memory {
    const m: Memory = {
      id: this.next++,
      box: p.box,
      quad: p.quad,
      reading: p.reading,
      ground: p.ground,
      picture: p.picture,
      frames: 0,
      firstSeen: now,
      lastSeen: now,
      settled: false,
      sum: new Float64Array(SLOTS * ALPHABET.length),
      weight: 0,
      best: -1,
      reported: now,
      grounds: {},
      vx: 0,
      vy: 0,
    };
    this.see(m, p, now);
    return m;
  }

  private see(m: Memory, p: FoundPlate, now: number) {
    const dt = now - m.lastSeen;
    if (dt > 0) {
      const step = (a: number, b: number, v: number) => v * 0.5 + ((b - a) / dt) * 0.5;
      m.vx = step(m.box.x + m.box.w / 2, p.box.x + p.box.w / 2, m.vx);
      m.vy = step(m.box.y + m.box.h / 2, p.box.y + p.box.h / 2, m.vy);
    }
    // Clear, close frames speak louder.
    const clarity = p.reading.confidence ** 2 * Math.min(1, p.box.w / 110);
    const w = Math.max(0.02, clarity);
    for (let i = 0; i < m.sum.length; i++) m.sum[i] += w * Math.log(Math.max(p.probs[i], 1e-4));
    m.weight += w;
    m.frames++;
    m.box = p.box;
    m.quad = p.quad;
    m.lastSeen = now;
    m.grounds[p.ground] = (m.grounds[p.ground] ?? 0) + w;
    m.ground = (Object.entries(m.grounds) as [Ground, number][]).reduce((a, b) => (b[1] > a[1] ? b : a))[0];
    if (clarity > m.best) {
      m.best = clarity;
      m.picture = p.picture;
    }
    m.reading = decode(combine(m.sum, m.weight, m.frames));
  }
}

/**
 * Average the evidence, then sharpen by the square root of the number of frames: neighbouring frames
 * share their blur and glare, so ten of them are not ten independent opinions.
 */
export function combine(sum: Float64Array, weight: number, frames: number): Float64Array {
  const N = ALPHABET.length;
  const out = new Float64Array(sum.length);
  const k = Math.sqrt(frames) / weight;
  for (let s = 0; s < SLOTS; s++) {
    let max = -Infinity;
    for (let c = 0; c < N; c++) max = Math.max(max, sum[s * N + c] * k);
    let total = 0;
    for (let c = 0; c < N; c++) total += out[s * N + c] = Math.exp(sum[s * N + c] * k - max);
    for (let c = 0; c < N; c++) out[s * N + c] /= total;
  }
  return out;
}

const sighting = (m: Memory, sure: boolean): Sighting => ({ id: m.id, reading: m.reading, ground: m.ground, picture: m.picture, frames: m.frames, at: m.lastSeen, sure });

/** How likely a plate in this frame is the one we were following; 0 for no. */
function affinity(m: Memory, p: FoundPlate, now: number): number {
  const dt = now - m.lastSeen;
  const moved = { ...m.box, x: m.box.x + m.vx * dt, y: m.box.y + m.vy * dt };
  const iou = Math.max(overlap(moved, p.box), overlap(m.box, p.box));
  const same = lookalikeDistance(m.reading.text, p.reading.text) <= 1 && m.reading.text.length > 4;
  const dx = Math.abs(moved.x + moved.w / 2 - p.box.x - p.box.w / 2), dy = Math.abs(moved.y + moved.h / 2 - p.box.y - p.box.h / 2);
  const near = dx < 1.5 * Math.max(m.box.w, p.box.w) && dy < 3 * Math.max(m.box.h, p.box.h);
  const ratio = p.box.w / m.box.w;
  if (ratio < 0.4 || ratio > 2.5) return 0;
  if (same && near) return 1 + iou;
  // Two confident, different readings are two cars, even in the very same spot: the next one has pulled up.
  if (m.reading.confidence > 0.85 && p.reading.confidence > 0.85 && lookalikeDistance(m.reading.text, p.reading.text) > 2) return 0;
  return iou > 0.1 ? iou : 0;
}
