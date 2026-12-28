import { ALPHABET, SLOTS } from './grammar';

/** Probabilities for a reader that is `p` sure of `text`, with optional rivals per slot. */
export function reads(text: string, p = 0.97, rivals: Record<number, [string, number]> = {}): Float32Array {
  const N = ALPHABET.length;
  const out = new Float32Array(SLOTS * N).fill((1 - p) / (N - 1));
  for (let s = 0; s < SLOTS; s++) {
    out[s * N + ALPHABET.indexOf(text[s] ?? '_')] = p;
    if (rivals[s]) out[s * N + ALPHABET.indexOf(rivals[s][0])] = rivals[s][1];
  }
  return out;
}
