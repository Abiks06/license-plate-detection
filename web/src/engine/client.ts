// The page's side of the engine: downloads the models, starts the worker, and swaps in a GPU one when it is ready.

import cpuWasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import gpuWasm from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url';
import type { Backend, FoundPlate, FromWorker, Mode, Models, Timing, ToWorker } from './types';

export type EngineState =
  | { status: 'loading'; progress: number }
  | { status: 'ready'; backend: Backend }
  | { status: 'failed'; message: string };

export type ReadResult = { plates: FoundPlate[]; timing: Timing };

class Desk {
  private worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  private waiting = new Map<number, { resolve(r: ReadResult): void; reject(e: Error): void }>();
  private next = 1;
  private started!: { resolve(): void; reject(e: Error): void };
  readonly ready = new Promise<void>((resolve, reject) => (this.started = { resolve, reject }));

  constructor(m: Extract<ToWorker, { type: 'start' }>) {
    this.worker.onmessage = (e: MessageEvent<FromWorker>) => {
      const r = e.data;
      if (r.type === 'ready') this.started.resolve();
      else if (r.type === 'result') this.settle(r.id)?.resolve(r);
      else if (r.id === undefined) this.started.reject(new Error(r.message));
      else this.settle(r.id)?.reject(new Error(r.message));
    };
    this.worker.onerror = (e) => {
      const error = new Error(e.message || 'The reading engine stopped.');
      this.started.reject(error);
      for (const id of this.waiting.keys()) this.settle(id)?.reject(error);
    };
    this.worker.postMessage(m, [m.wasm]);
  }

  private settle(id: number) {
    const w = this.waiting.get(id);
    this.waiting.delete(id);
    return w;
  }

  get idle() {
    return this.waiting.size === 0;
  }

  read(image: ImageBitmap, mode: Mode): Promise<ReadResult> {
    const id = this.next++;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.worker.postMessage({ type: 'read', id, image, mode } satisfies ToWorker, [image]);
    });
  }

  close() {
    this.worker.terminate();
  }
}

/** Downloads a file, reporting bytes as they arrive. */
async function download(url: string, onBytes?: (n: number) => void): Promise<ArrayBuffer> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not download ${url.split('/').pop()} (${res.status})`);
  if (!res.body || !onBytes) return res.arrayBuffer();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let length = 0;
  const from = res.body.getReader();
  for (;;) {
    const { done, value } = await from.read();
    if (done) break;
    parts.push(value);
    length += value.length;
    onBytes(value.length);
  }
  const all = new Uint8Array(length);
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.length;
  }
  return all.buffer;
}

/** Only a real GPU is worth switching to: software ones are slower than the CPU path. */
async function hasGpu(): Promise<boolean> {
  type Adapter = { isFallbackAdapter?: boolean; info?: { isFallbackAdapter?: boolean } } | null;
  const gpu = (navigator as unknown as { gpu?: { requestAdapter(): Promise<Adapter> } }).gpu;
  const adapter = await gpu?.requestAdapter().catch(() => null);
  return !!adapter && !adapter.isFallbackAdapter && !adapter.info?.isFallbackAdapter;
}

export class Engine {
  state: EngineState = { status: 'loading', progress: 0 };
  models?: Models;
  private desk?: Desk;
  private listeners = new Set<() => void>();
  private begun = false;
  private wake: (() => void)[] = [];
  private gpuFailed = false;

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  snapshot = () => this.state;

  private set(state: EngineState) {
    this.state = state;
    this.listeners.forEach((fn) => fn());
    if (state.status !== 'loading') this.wake.splice(0).forEach((fn) => fn());
  }

  start() {
    if (this.begun) return;
    this.begun = true;
    this.boot().catch((e: unknown) => {
      this.begun = false;
      this.set({ status: 'failed', message: e instanceof Error ? e.message : String(e) });
    });
  }

  retry() {
    this.set({ status: 'loading', progress: 0 });
    this.start();
  }

  private async boot() {
    const res = await fetch('/model/models.json');
    if (!res.ok) throw new Error(`Could not download the model list (${res.status})`);
    const m = (this.models = (await res.json()) as Models);
    const WASM_SIZE = 13e6;
    const total = m.detector.size + m.corners.size + m.reader.size + m.second.size + WASM_SIZE;
    let got = 0;
    const tick = (n: number) => {
      got += n;
      const progress = Math.min(0.99, got / total);
      if (this.state.status === 'loading' && progress - this.state.progress > 0.01) this.set({ status: 'loading', progress });
    };
    const [wasm, detector, corners, reader, second] = await Promise.all([
      download(cpuWasm, tick),
      download(`/model/${m.detector.file}`, tick),
      download(`/model/${m.corners.file}`, tick),
      download(`/model/${m.reader.file}`, tick),
      download(`/model/${m.second.file}`, tick),
    ]);
    const parts = { type: 'start' as const, detector, corners, reader, second, input: m.detector.input };
    const forced = new URLSearchParams(location.search).get('backend');
    const cpu = new Desk({ ...parts, backend: 'wasm', wasm });
    await cpu.ready;
    this.desk = cpu;
    this.set({ status: 'ready', backend: 'wasm' });

    // Answer from the CPU at once; a GPU takes over after compiling its shaders in the background.
    if (forced === 'wasm' || this.gpuFailed || !(await hasGpu())) return;
    let gpu: Desk | undefined;
    try {
      gpu = new Desk({ ...parts, backend: 'webgpu', wasm: await download(gpuWasm) });
      await gpu.ready;
      const speed = async (d: Desk) => {
        const image = await createImageBitmap(new ImageData(640, 480));
        return (await d.read(image, 'live')).timing.find;
      };
      await speed(gpu);
      const [a, b] = [await speed(gpu), await speed(cpu)];
      if (forced !== 'webgpu' && a > b) return gpu.close();
      this.desk = gpu;
      this.set({ status: 'ready', backend: 'webgpu' });
      const retire = () => (cpu.idle ? cpu.close() : setTimeout(retire, 500));
      retire();
    } catch (e) {
      gpu?.close();
      console.info('Staying on the CPU:', e);
    }
  }

  async read(image: ImageBitmap, mode: Mode): Promise<ReadResult> {
    if (this.state.status === 'loading') await new Promise<void>((resolve) => this.wake.push(resolve));
    if (this.state.status === 'failed' || !this.desk) throw new Error('The reading engine is not available.');
    const { desk, state } = this;
    try {
      return await desk.read(image, mode);
    } catch (e) {
      if (state.status !== 'ready' || state.backend !== 'webgpu') throw e;
      // Graphics cards drop out when a laptop sleeps or a driver restarts. Carry on with the processor.
      if (this.desk === desk) {
        this.gpuFailed = true;
        this.desk = undefined;
        desk.close();
        this.begun = false;
        this.retry();
      }
      if (mode === 'live') return { plates: [], timing: { find: 0, read: 0, total: 0 } }; // the next frame waits for it
      throw new Error('The graphics card stopped. Gatebook is switching to the processor; try again in a moment.');
    }
  }
}

export const engine = new Engine();
