import { Download, ImagePlus, Undo2 } from 'lucide-react';
import { type PointerEvent, useEffect, useRef, useState } from 'react';
import type { Point, Quad } from '../engine/types';
import { save } from './hooks';
import { type ReadPhoto, readPhoto } from './photos';
import { BlankPlate } from './Plate';

/** A quad grown around its centre, so no edge of a character peeks out. */
function grow(q: Quad, by: number): Point[] {
  const cx = q.reduce((s, p) => s + p.x, 0) / 4, cy = q.reduce((s, p) => s + p.y, 0) / 4;
  return q.map((p) => ({ x: cx + (p.x - cx) * by, y: cy + (p.y - cy) * by }));
}

/** Paints over each area with one flat colour. Unlike blur or pixels, nothing of the plate is left to recover. */
function cover(ctx: CanvasRenderingContext2D, area: Point[]) {
  const xs = area.map((p) => p.x), ys = area.map((p) => p.y);
  const [x, y] = [Math.max(0, Math.floor(Math.min(...xs))), Math.max(0, Math.floor(Math.min(...ys)))];
  const w = Math.max(1, Math.min(ctx.canvas.width, Math.ceil(Math.max(...xs))) - x), h = Math.max(1, Math.min(ctx.canvas.height, Math.ceil(Math.max(...ys))) - y);
  const { data } = ctx.getImageData(x, y, w, h);
  const sum = [0, 0, 0];
  for (let i = 0; i < data.length; i += 4) for (let c = 0; c < 3; c++) sum[c] += data[i + c];
  ctx.fillStyle = `rgb(${sum.map((s) => Math.round(s / (data.length / 4))).join(' ')})`;
  ctx.beginPath();
  area.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.closePath();
  ctx.fill();
}

export function RedactPage() {
  const [photo, setPhoto] = useState<ReadPhoto>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [extra, setExtra] = useState<Point[][]>([]);
  const [draft, setDraft] = useState<[Point, Point]>();
  const input = useRef<HTMLInputElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo.url); }, [photo]);

  const open = async (file?: File) => {
    if (!file) return;
    setBusy(true);
    setError(undefined);
    setExtra([]);
    try {
      setPhoto(await readPhoto(file, 'still', 4096));
    } catch (e) {
      setPhoto(undefined);
      setError(e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
  };

  useEffect(() => {
    if (!photo) return;
    let live = true;
    const im = new Image();
    im.onload = () => {
      const c = canvas.current;
      if (!live || !c) return;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(im, 0, 0, photo.width, photo.height);
      photo.plates.forEach((p) => cover(ctx, grow(p.quad, 1.16)));
      extra.forEach((a) => cover(ctx, a));
    };
    im.src = photo.url;
    return () => { live = false; };
  }, [photo, extra]);

  const at = (e: PointerEvent): Point => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * photo!.width, y: ((e.clientY - r.top) / r.height) * photo!.height };
  };
  const finish = () => {
    if (draft) {
      const [a, b] = draft;
      if (Math.abs(a.x - b.x) > photo!.width / 100 && Math.abs(a.y - b.y) > photo!.width / 200) setExtra([...extra, [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }]]);
    }
    setDraft(undefined);
  };
  const hidden = (photo?.plates.length ?? 0) + extra.length;

  return (
    <div className="page" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void open(e.dataTransfer.files[0]); }}>
      <header className="page-head">
        <h1>Hide plates</h1>
        <p>Cover the number plates in a photo before you share it. The saved copy also loses the hidden details phones add, such as where it was taken.</p>
      </header>
      <div className={photo ? 'tools' : 'blank'}>
        {!photo && <><BlankPlate covered /><h2>Drop a photo here</h2><p>It stays on this device while Gatebook covers the plates.</p></>}
        <button className={photo ? undefined : 'primary'} onClick={() => input.current?.click()}><ImagePlus aria-hidden size={18} />{photo ? 'Another photo' : 'Choose a photo'}</button>
        {photo && (
          <>
            <button className="primary" onClick={() => canvas.current!.toBlob((b) => b && save(b, `${photo.name.replace(/\.\w+$/, '')}-plates-hidden.jpg`), 'image/jpeg', 0.92)}><Download aria-hidden size={18} />Save photo</button>
            {extra.length > 0 && <button onClick={() => setExtra(extra.slice(0, -1))}><Undo2 aria-hidden size={18} />Undo last cover</button>}
          </>
        )}
        <input ref={input} type="file" accept="image/*" hidden onChange={(e) => { void open(e.target.files?.[0]); e.target.value = ''; }} />
      </div>
      <p role="status" className="redact-status">
        {busy ? 'Looking for plates…' : error ?? (photo && `${hidden === 0 ? 'No plate found.' : hidden === 1 ? 'One plate covered.' : `${hidden} plates covered.`} Missed one? Drag across it to cover it.`)}
      </p>
      {photo && !busy && (
        <div className="picture redact" style={{ aspectRatio: `${photo.width} / ${photo.height}`, '--ratio': photo.width / photo.height } as React.CSSProperties}>
          <canvas
            ref={canvas}
            width={photo.width}
            height={photo.height}
            role="img"
            aria-label={`${photo.name} with ${hidden} plates covered`}
            onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); setDraft([at(e), at(e)]); }}
            onPointerMove={(e) => draft && setDraft([draft[0], at(e)])}
            onPointerUp={finish}
            onPointerCancel={() => setDraft(undefined)}
          />
          {draft && (
            <svg className="overlay" viewBox={`0 0 ${photo.width} ${photo.height}`} aria-hidden>
              <rect className="draft" x={Math.min(draft[0].x, draft[1].x)} y={Math.min(draft[0].y, draft[1].y)} width={Math.abs(draft[0].x - draft[1].x)} height={Math.abs(draft[0].y - draft[1].y)} strokeWidth={photo.width / 300} />
            </svg>
          )}
        </div>
      )}
    </div>
  );
}
