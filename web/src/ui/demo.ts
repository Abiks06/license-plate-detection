// The demo gate: real photos of Ghanaian cars, played as if each one were driving up to the barrier.

export type DemoShot = { src: string; x: number; y: number; w: number };

const ARRIVE = 3800; // ms per car
const FADE = 260;
export const DEMO_SIZE = { width: 960, height: 720 };

export async function loadDemo(): Promise<DemoShot[]> {
  const res = await fetch('/samples/samples.json');
  if (!res.ok) throw new Error('The demo photos could not be loaded.');
  return ((await res.json()) as { demo: DemoShot[] }).demo;
}

const ease = (t: number) => 1 - (1 - t) ** 3;

/** Draws the demo on a canvas until stopped. */
export function playDemo(canvas: HTMLCanvasElement, shots: DemoShot[]): () => void {
  const ctx = canvas.getContext('2d')!;
  const images = shots.map((s) => {
    const im = new Image();
    im.src = s.src;
    return im;
  });
  const start = performance.now();
  let raf = 0;
  const frame = () => {
    raf = requestAnimationFrame(frame);
    const t = performance.now() - start;
    const n = Math.floor(t / ARRIVE);
    const local = t % ARRIVE;
    const shot = shots[n % shots.length], im = images[n % shots.length];
    ctx.fillStyle = '#0c1411';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (!im.complete || !im.naturalWidth) return;
    // Drive in: from the whole photo to a closer view of the plate, with a little hand shake.
    const k = ease(Math.min(1, local / 2600));
    const zoom = 1 + k * 0.55;
    const w = im.naturalWidth / zoom, h = Math.min(im.naturalHeight, (w * canvas.height) / canvas.width);
    const shake = Math.sin(t / 190) * 1.5 + Math.sin(t / 71);
    const x = Math.min(im.naturalWidth - w, Math.max(0, im.naturalWidth * (0.5 + (shot.x - 0.5) * k) - w / 2 + shake));
    const y = Math.min(im.naturalHeight - h, Math.max(0, im.naturalHeight * (0.5 + (shot.y - 0.5) * Math.max(k, 0.6)) - h / 2 + shake * 0.6));
    ctx.globalAlpha = Math.min(1, local / FADE, (ARRIVE - local) / FADE);
    ctx.drawImage(im, x, y, w, h, 0, 0, canvas.width, canvas.height);
    ctx.globalAlpha = 1;
  };
  frame();
  return () => cancelAnimationFrame(raf);
}
