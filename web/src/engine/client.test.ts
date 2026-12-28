import { afterEach, expect, it, vi } from 'vitest';
import type { ToWorker } from './types';

/** Stands in for the reading worker. The GPU one is quick, and fails once told to. */
let gpuBroken = false;
class FakeWorker {
  static open: FakeWorker[] = [];
  onmessage?: (e: { data: unknown }) => void;
  backend = '';
  constructor() {
    FakeWorker.open.push(this);
  }
  postMessage(m: ToWorker) {
    const say = (data: unknown) => queueMicrotask(() => this.onmessage?.({ data }));
    if (m.type === 'start') {
      this.backend = m.backend;
      say({ type: 'ready', backend: m.backend });
    } else if (this.backend === 'webgpu' && gpuBroken) say({ type: 'error', id: m.id, message: 'device lost' });
    else say({ type: 'result', id: m.id, plates: [], timing: { find: this.backend === 'webgpu' ? 1 : 9, read: 0, total: 9 } });
  }
  terminate() {
    FakeWorker.open = FakeWorker.open.filter((w) => w !== this);
  }
}

afterEach(() => vi.unstubAllGlobals());

it('moves to the graphics card when that is faster, and back to the processor when it drops out', async () => {
  vi.stubGlobal('Worker', FakeWorker);
  vi.stubGlobal('location', { search: '' });
  vi.stubGlobal('navigator', { gpu: { requestAdapter: async () => ({}) } });
  vi.stubGlobal('ImageData', class {});
  vi.stubGlobal('createImageBitmap', async () => ({}));
  const file = { file: 'x', size: 1 };
  vi.stubGlobal('fetch', async (url: string) =>
    url.endsWith('.json') ? Response.json({ detector: { ...file, input: 640 }, corners: file, reader: file, second: file, scores: {} }) : new Response(new Uint8Array(4)),
  );
  const { Engine } = await import('./client');
  const engine = new Engine();
  engine.start();
  await vi.waitFor(() => expect(engine.state).toEqual({ status: 'ready', backend: 'webgpu' }));
  await vi.waitFor(() => expect(FakeWorker.open.map((w) => w.backend)).toEqual(['webgpu']));

  gpuBroken = true;
  const image = {} as ImageBitmap;
  expect((await engine.read(image, 'live')).plates).toEqual([]); // the camera keeps going
  await engine.read(image, 'live'); // waits for the processor, then reads
  expect(engine.state).toEqual({ status: 'ready', backend: 'wasm' });
  expect(FakeWorker.open.map((w) => w.backend)).toEqual(['wasm']);
});
