import { useEffect, useRef, useState } from 'react';
import { engine } from '../engine/client';
import { type Sighting, type Track, Tracker } from '../engine/tracker';
import { DEMO_SIZE, loadDemo, playDemo } from './demo';
import { Overlay } from './Overlay';

export type LiveSource = { kind: 'camera'; facing: 'environment' | 'user' } | { kind: 'video'; file: File } | { kind: 'demo' };

type Props = {
  source: LiveSource;
  onSighting(s: Sighting, at: number): void;
  onError(message: string): void;
  onEnd(): void;
  onPace(msPerFrame: number): void;
};

function cameraProblem(e: unknown): string {
  const name = e instanceof DOMException ? e.name : '';
  if (name === 'NotAllowedError') return 'Gatebook isn’t allowed to use the camera. Allow it in your browser’s site settings, then start again.';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No camera was found on this device. You can open photos or a video instead.';
  if (name === 'NotReadableError') return 'Another app is using the camera. Close it, then start again.';
  return 'The camera could not start. Try again, or open photos or a video instead.';
}

/** Plays a camera, a video or the demo, and reads it continuously. */
export function LiveStage({ source, onSighting, onError, onEnd, onPace }: Props) {
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState(DEMO_SIZE);
  const [tracks, setTracks] = useState<Track[]>([]);
  // The reading loop outlives renders; let it always call the newest handlers.
  const handlers = useRef({ onSighting, onError, onEnd, onPace });
  useEffect(() => {
    handlers.current = { onSighting, onError, onEnd, onPace };
  });

  useEffect(() => {
    let live = true;
    const undo: (() => void)[] = [];
    const tracker = new Tracker();
    const call = handlers;
    let car = 0; // which demo car is in the picture, so a reading isn't drawn over the next one
    let carCame = 0;
    let written = false; // the demo writes each car once, while it is still in the picture
    let carRead = () => {};
    // A video's own clock decides the times written in the log, counted from the moment the file was saved.
    const base = source.kind === 'video' ? source.file.lastModified : 0;
    const el = video.current!;
    const moment = () => (source.kind === 'video' ? el.currentTime * 1000 : performance.now());
    const stamp = () => {
      if (source.kind !== 'video') return Date.now();
      const length = Number.isFinite(el.duration) ? el.duration * 1000 : 0;
      return base - length + el.currentTime * 1000;
    };
    const report = (list: Sighting[]) => list.forEach((s) => call.current.onSighting(s, stamp()));

    async function open() {
      if (source.kind === 'demo') {
        const shots = await loadDemo();
        if (live) {
          carCame = performance.now();
          const demo = playDemo(canvas.current!, shots, () => { report(tracker.finish()); car++; carCame = performance.now(); written = false; setTracks([]); });
          undo.push(demo.stop);
          carRead = demo.read;
        }
        setSize(DEMO_SIZE);
        return;
      }
      if (source.kind === 'camera') {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: source.facing }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        });
        undo.push(() => stream.getTracks().forEach((t) => t.stop()));
        if (!live) return undo.splice(0).forEach((fn) => fn());
        stream.getVideoTracks()[0].onended = () => live && call.current.onError('The camera was disconnected.');
        el.srcObject = stream;
        const lock = await navigator.wakeLock?.request('screen').catch(() => undefined);
        undo.push(() => void lock?.release());
      } else {
        const url = URL.createObjectURL(source.file);
        undo.push(() => URL.revokeObjectURL(url));
        el.src = url;
      }
      await new Promise<void>((resolve, reject) => {
        el.onloadedmetadata = () => resolve();
        el.onerror = () => reject(new Error('This video can’t be played here. MP4 (H.264) and WebM work in most browsers.'));
      });
      setSize({ width: el.videoWidth, height: el.videoHeight });
      if (!live) return;
      await el.play();
      if (source.kind === 'video') {
        // Browsers hand over a video's picture only once it has shown one. From here on readLoop steps through it.
        el.pause();
        await seek(el, 0);
      }
    }

    async function readLoop() {
      const picture = source.kind === 'demo' ? canvas.current! : el;
      while (live) {
        const ended = source.kind === 'video' && el.ended;
        if (ended) {
          report(tracker.finish());
          setTracks([]);
          call.current.onEnd();
          return;
        }
        try {
          const now = moment();
          const looked = car;
          const frame = await createImageBitmap(picture);
          const { plates, timing } = await engine.read(frame, 'live');
          if (!live) return;
          if (source.kind === 'demo' && (written || looked !== car)) {
            await new Promise((r) => requestAnimationFrame(r));
            continue;
          }
          const news = tracker.update(plates, now);
          report(news);
          const seen = [...tracker.tracks].filter((t) => t.lastSeen === now);
          setTracks(seen);
          if (source.kind === 'demo') {
            if (news.length || seen.some((t) => t.settled)) carRead();
            else if (now - carCame > 3400 && seen.some((t) => t.frames >= 6)) {
              report(tracker.finish()); // a good look and still unsure: write it down to be checked
              written = true;
              carRead();
            }
          }
          call.current.onPace(timing.total);
        } catch (e) {
          if (!live) return;
          call.current.onError(e instanceof Error ? e.message : String(e));
          return;
        }
        if (source.kind === 'video') {
          // The video waits for the reader, so no car is missed on a slow device.
          await seek(el, el.currentTime + 0.12);
        } else await new Promise((r) => requestAnimationFrame(r));
      }
    }

    open()
      .then(() => (live ? readLoop() : undefined))
      .catch((e: unknown) => live && handlers.current.onError(source.kind === 'camera' ? cameraProblem(e) : e instanceof Error ? e.message : String(e)));
    return () => {
      if (source.kind !== 'demo') report(tracker.finish()); // stopping the demo wipes its log
      live = false;
      undo.forEach((fn) => fn());
      el.srcObject = null;
      el.removeAttribute('src');
    };
  }, [source]);

  return (
    <div className="picture" data-fill={source.kind === 'demo' || undefined} style={{ aspectRatio: `${size.width} / ${size.height}`, '--ratio': size.width / size.height } as React.CSSProperties}>
      {source.kind === 'demo' ? (
        <canvas ref={canvas} {...DEMO_SIZE} role="img" aria-label="Demo: photos of cars arriving at a gate" />
      ) : null}
      <video ref={video} muted playsInline hidden={source.kind === 'demo'} aria-label="What the camera sees" />
      <Overlay {...size} fill={source.kind === 'demo'} marks={tracks.map((t) => ({ key: t.id, quad: t.quad, reading: t.reading, settled: t.settled }))} />
    </div>
  );
}

/** Moves a video to a moment and waits for its picture. */
function seek(el: HTMLVideoElement, to: number): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      el.removeEventListener('seeked', done);
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(done, 1500);
    el.addEventListener('seeked', done);
    el.currentTime = Math.min(el.duration || Infinity, to);
  });
}
