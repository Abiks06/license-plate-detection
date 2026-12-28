// The demo gate: real photos of Ghanaian cars, played as if each one were driving up to the barrier.

export type DemoShot = { src: string; x: number; y: number; w: number };

const STAY = 3800; // ms each car stays, at least
const PATIENCE = 14_000; // and at most, while a slow device is still reading it
const AFTER = 1400; // time to look at the answer once it's there
const FADE = 260;
export const DEMO_SIZE = { width: 960, height: 720 };

export async function loadDemo(): Promise<DemoShot[]> {
  const res = await fetch('/samples/samples.json');
  if (!res.ok) throw new Error('The demo photos could not be loaded.');
  return ((await res.json()) as { demo: DemoShot[] }).demo;
}

const ease = (t: number) => 1 - (1 - t) ** 3;

/** Draws the demo on a canvas until stopped. A car drives off once it has been read; onNext tells when another takes its place. */
export function playDemo(canvas: HTMLCanvasElement, shots: DemoShot[], onNext: () => void): { read(): void; stop(): void } {
  const ctx = canvas.getContext('2d')!;
  const images = shots.map((s) => {
    const im = new Image();
    im.src = s.src;
    return im;
  });
  let raf = 0;
  let n = 0;
  let came = performance.now();
  let leaves = came + PATIENCE;
  const frame = () => {
    raf = requestAnimationFrame(frame);
    const t = performance.now();
    if (t >= leaves) {
      n++;
      came = t;
      leaves = t + PATIENCE;
      onNext();
    }
    const local = t - came;
    const shot = shots[n % shots.length], im = images[n % shots.length];
    ctx.fillStyle = '#9cc4dc'; // cars fade through the sky, not through black
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (!im.complete || !im.naturalWidth) return;
    // Drive in: from the whole photo to a closer view of the plate, with a little hand shake.
    const k = ease(Math.min(1, local / 2600));
    const zoom = 1 + k * 0.35;
    const w = im.naturalWidth / zoom, h = Math.min(im.naturalHeight, (w * canvas.height) / canvas.width);
    const shake = Math.sin(t / 190) * 1.5 + Math.sin(t / 71);
    const x = Math.min(im.naturalWidth - w, Math.max(0, im.naturalWidth * (0.5 + (shot.x - 0.5) * k) - w / 2 + shake));
    const y = Math.min(im.naturalHeight - h, Math.max(0, im.naturalHeight * (0.5 + (shot.y - 0.5) * Math.max(k, 0.6)) - h / 2 + shake * 0.6));
    ctx.globalAlpha = Math.min(1, local / FADE, (leaves - t) / FADE);
    ctx.drawImage(im, x, y, w, h, 0, 0, canvas.width, canvas.height);
    ctx.globalAlpha = 1;
  };
  frame();
  return {
    read: () => { leaves = Math.min(leaves, Math.max(came + STAY, performance.now() + AFTER)); },
    stop: () => cancelAnimationFrame(raf),
  };
}
