// What a Ghanaian plate can say, and the most probable plate given the reader's output.
// training/gatebook/grammar.py is the same decoder; vectors.json keeps the two in step.

import rules from './plates.json';
import type { PlateKind, Reading } from './types';

export const ALPHABET = rules.alphabet;
export const SLOTS = rules.slots;
const N = ALPHABET.length;
const BLANK = ALPHABET.indexOf('_');
const A = ALPHABET.indexOf('A');
const [FIRST_YEAR, LAST_YEAR] = rules.years;

const REGION_OF = new Map(Object.entries(rules.regions).flatMap(([name, codes]) => codes.map((c) => [c, name] as const)));
const SERVICES = new Map(Object.entries(rules.services));
const CODES = [...REGION_OF.keys(), ...SERVICES.keys()].sort();

export const bare = (text: string) => text.toUpperCase().replace(/[^A-Z0-9]/g, '');

export function pretty(text: string, kind: PlateKind): string {
  if (kind === 'year' || kind === 'office') return `${text.slice(0, 2)} ${text.slice(2, -2)}-${text.slice(-2)}`;
  if (kind === 'letter') return `${text.slice(0, 2)} ${text.slice(2, -1)} ${text.slice(-1)}`;
  if (kind === 'bike') return `M-${text.slice(1, 3)}-${text.slice(3, 5)} ${text.slice(5)}`;
  return text;
}

/** Two readers' opinions with equal say: the normalised geometric mean, position by position. */
export function agree(a: ArrayLike<number>, b: ArrayLike<number>): Float32Array {
  const N = ALPHABET.length;
  const out = new Float32Array(a.length);
  for (let s = 0; s < a.length; s += N) {
    let sum = 0;
    for (let i = s; i < s + N; i++) sum += out[i] = Math.sqrt(Math.max(a[i], 1e-5) * Math.max(b[i], 1e-5));
    for (let i = s; i < s + N; i++) out[i] /= sum;
  }
  return out;
}

/** probs: SLOTS rows of ALPHABET probabilities. */
export function decode(probs: ArrayLike<number>): Reading {
  const logp = Float64Array.from({ length: SLOTS * N }, (_, i) => Math.log(Math.max(probs[i], 1e-7)));
  const at = (slot: number, c: number) => logp[slot * N + c];
  const top = (slot: number, from: number, to: number) => {
    let best = from;
    for (let c = from + 1; c < to; c++) if (at(slot, c) > at(slot, best)) best = c;
    return best;
  };
  const blankAfter = Array.from({ length: SLOTS + 1 }, () => 0);
  for (let i = SLOTS - 1; i >= 0; i--) blankAfter[i] = blankAfter[i + 1] + at(i, BLANK);

  /** Known codes first, any other letter pair with a penalty. */
  const region = (slot: number) => {
    const [a, b] = [top(slot, A, BLANK), top(slot + 1, A, BLANK)];
    let best = { score: at(slot, a) + at(slot + 1, b) + rules.unknownRegion, code: ALPHABET[a] + ALPHABET[b] };
    for (const code of CODES) {
      const score = at(slot, ALPHABET.indexOf(code[0])) + at(slot + 1, ALPHABET.indexOf(code[1]));
      if (score >= best.score) best = { score, code };
    }
    return best;
  };
  const number = (slot: number, digits: number) => {
    let text = '', score = 0;
    for (let i = 0; i < digits; i++) {
      const d = top(slot + i, i ? 0 : 1, 10); // numbers never start with 0
      text += ALPHABET[d];
      score += at(slot + i, d);
    }
    return { text, score };
  };

  let best = { score: -Infinity, text: '', kind: 'other' as PlateKind };
  const front = region(0), bikeRegion = region(3);
  const [y1, y2] = [top(1, 0, 10), top(2, 0, 10)];
  const bikeStart = at(0, ALPHABET.indexOf('M')) + at(1, y1) + at(2, y2) + bikeRegion.score;
  for (let digits = 1; digits <= 4; digits++) {
    const end = 2 + digits;
    const n = number(2, digits), m = number(5, digits);
    const start = front.code + n.text;
    const score = front.score + n.score;
    let year = { score: -Infinity, text: '' };
    for (let y = FIRST_YEAR; y <= LAST_YEAR; y++) {
      const s = at(end, Math.floor(y / 10)) + at(end + 1, y % 10);
      if (s >= year.score) year = { score: s, text: String(y).padStart(2, '0') };
    }
    const [l1, l2] = [top(end, A, BLANK), top(end + 1, A, BLANK)];
    const options: [Exclude<PlateKind, 'other'>, number, string][] = [
      ['year', score + year.score + blankAfter[end + 2], start + year.text],
      ['letter', score + at(end, l1) + blankAfter[end + 1], start + ALPHABET[l1]],
      ['office', score + at(end, l1) + at(end + 1, l2) + blankAfter[end + 2], start + ALPHABET[l1] + ALPHABET[l2]],
      ['bike', bikeStart + m.score + blankAfter[5 + digits], `M${y1}${y2}${bikeRegion.code}${m.text}`],
    ];
    for (const [kind, value, text] of options) {
      const total = value + rules.kindPrior[kind];
      if (total > best.score) best = { score: total, text, kind };
    }
  }

  // Nothing Ghanaian comes close: believe what is printed.
  const free = Array.from({ length: SLOTS }, (_, i) => top(i, 0, N));
  const freeScore = free.reduce((sum, c, i) => sum + at(i, c), 0);
  if (freeScore - best.score > rules.foreignMargin) {
    const used = free.map((c, i) => ({ c, i })).filter(({ c }) => c !== BLANK);
    return finish(used.map(({ c }) => ALPHABET[c]).join(''), 'other', used.map(({ c, i }) => probs[i * N + c]));
  }
  return finish(best.text, best.kind, [...best.text].map((c, i) => probs[i * N + ALPHABET.indexOf(c)]));
}

function finish(text: string, kind: PlateKind, chars: number[]): Reading {
  return { text: pretty(text, kind), kind, chars, confidence: chars.length ? chars.reduce((a, b) => a + b, 0) / chars.length : 0 };
}

/** Works out the kind of a plate someone typed. */
export function parse(input: string): { text: string; kind: PlateKind } {
  const t = bare(input);
  const kind: PlateKind = /^[A-Z]{2}[1-9]\d{0,3}(09|1\d|2\d)$/.test(t) && yearIn(t.slice(-2))
    ? 'year'
    : /^[A-Z]{2}[1-9]\d{0,3}[A-Z]$/.test(t)
      ? 'letter'
      : /^[A-Z]{2}[1-9]\d{0,3}[A-Z]{2}$/.test(t)
        ? 'office'
        : /^M\d{2}[A-Z]{2}[1-9]\d{0,3}$/.test(t)
          ? 'bike'
          : 'other';
  return { text: pretty(t, kind), kind };
}

const yearIn = (yy: string) => Number(yy) >= FIRST_YEAR && Number(yy) <= LAST_YEAR;

/** What the plate itself tells you, in a few words: where and when it was registered. */
export function describe(text: string, kind: PlateKind): { place?: string; year?: string } {
  if (kind === 'other') return {};
  const t = bare(text);
  const code = t.slice(0, 2);
  const place = REGION_OF.get(code) ?? SERVICES.get(code);
  if (kind === 'bike') return { place: REGION_OF.get(t.slice(3, 5)), year: `${Number(t.slice(1, 3)) > 50 ? 19 : 20}${t.slice(1, 3)}` };
  if (kind === 'year') return { place, year: `20${t.slice(-2)}` };
  if (kind === 'letter' && code !== 'DV') {
    const letter = t.slice(-1) as keyof typeof rules.letterYears;
    return { place, year: rules.letterYears[letter]?.toString() ?? (letter < 'P' ? '1994–97' : undefined) };
  }
  return { place };
}

// Characters that look alike on a dirty plate.
const LOOKALIKE = ['0ODQ', '1I7TL', '2Z', '5S', '6G', '8B', '4A', 'VY', 'MNW', 'CG', 'UV', 'EF', 'PR', '38', '69'];
const alike = (a: string, b: string) => a === b || LOOKALIKE.some((g) => g.includes(a) && g.includes(b));

/** How many characters differ, or Infinity if any differing pair does not look alike. */
export function lookalikeDistance(a: string, b: string): number {
  const [x, y] = [bare(a), bare(b)];
  if (x.length !== y.length) return Infinity;
  let n = 0;
  for (let i = 0; i < x.length; i++) {
    if (x[i] === y[i]) continue;
    if (!alike(x[i], y[i])) return Infinity;
    n++;
  }
  return n;
}

/** Search that forgives look-alikes: "0" finds "O", "GR39" finds "GR 3966-21". */
export function matches(plate: string, query: string): boolean {
  const [p, q] = [bare(plate), bare(query)];
  if (!q) return true;
  for (let i = 0; i + q.length <= p.length; i++) {
    let misses = 0;
    let ok = true;
    for (let j = 0; j < q.length && ok; j++) {
      if (p[i + j] === q[j]) continue;
      ok = alike(p[i + j], q[j]) && ++misses <= 2;
    }
    if (ok) return true;
  }
  return false;
}
