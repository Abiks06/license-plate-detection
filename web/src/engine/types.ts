export type Point = { x: number; y: number };
/** A plate's corners in image pixels, clockwise from its own top-left. */
export type Quad = [Point, Point, Point, Point];
export type Box = { x: number; y: number; w: number; h: number; score: number };

export type PlateKind = 'year' | 'letter' | 'office' | 'bike' | 'other';
export type Ground = 'white' | 'yellow' | 'red' | 'blue' | 'green';

export type Reading = {
  /** As printed: "GR 3966-21". */
  text: string;
  kind: PlateKind;
  /** Probability of each letter and digit, in order; separators are not counted. */
  chars: number[];
  /** Mean of `chars`. */
  confidence: number;
};

/** Straightened colour picture of a plate, RGBA. */
export type Picture = { width: number; height: number; data: Uint8ClampedArray<ArrayBuffer> };

export type FoundPlate = {
  box: Box;
  quad: Quad;
  /** Character probabilities, slots x alphabet, kept so frames can be combined later. */
  probs: Float32Array;
  reading: Reading;
  ground: Ground;
  picture: Picture;
};

export type Mode = 'live' | 'still';
export type Backend = 'webgpu' | 'wasm';
export type Timing = { find: number; read: number; total: number };

export type Models = {
  detector: { file: string; size: number; input: number };
  corners: { file: string; size: number };
  reader: { file: string; size: number };
  second: { file: string; size: number };
  scores: Record<string, number>;
};

export type ToWorker =
  | { type: 'start'; backend: Backend; wasm: ArrayBuffer; detector: ArrayBuffer; corners: ArrayBuffer; reader: ArrayBuffer; second: ArrayBuffer; input: number }
  | { type: 'read'; id: number; image: ImageBitmap; mode: Mode };

export type FromWorker =
  | { type: 'ready'; backend: Backend }
  | { type: 'result'; id: number; plates: FoundPlate[]; timing: Timing }
  | { type: 'error'; id?: number; message: string };
