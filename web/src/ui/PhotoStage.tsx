import { ChevronLeft, ChevronRight, NotebookPen } from 'lucide-react';
import { useEffect, useState } from 'react';
import { describe } from '../engine/grammar';
import { GROUND_MEANS } from '../engine/ground';
import type { Sighting } from '../engine/tracker';
import { isSure } from '../engine/tracker';
import { Overlay } from './Overlay';
import { type ReadPhoto, readPhoto } from './photos';
import { Plate } from './Plate';

type Item = { file: File; result?: ReadPhoto; error?: string };
type Props = { files: File[]; onWrite(found: { sighting: Sighting; at: number }[]): void };

/** Reads a set of photos one after another and offers to write what it finds in the log. */
export function PhotoStage({ files, onWrite }: Props) {
  const [items, setItems] = useState<Item[]>(() => files.map((file) => ({ file })));
  const [at, setAt] = useState(0);
  const [written, setWritten] = useState(false);

  useEffect(() => {
    let live = true;
    const urls: string[] = [];
    setItems(files.map((file) => ({ file })));
    setAt(0);
    setWritten(false);
    void (async () => {
      for (const [i, file] of files.entries()) {
        const done: Item = await readPhoto(file).then(
          (result) => ({ file, result }),
          (e: unknown) => ({ file, error: e instanceof Error ? e.message : String(e) }),
        );
        if (done.result) urls.push(done.result.url);
        if (!live) return urls.forEach((u) => URL.revokeObjectURL(u));
        setItems((all) => all.map((x, n) => (n === i ? done : x)));
      }
    })();
    return () => {
      live = false;
      urls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [files]);

  const item = items[at];
  const done = items.filter((i) => i.result || i.error).length;
  const found = items.flatMap((i) => (i.result ? i.result.plates.filter((p) => p.reading.text).map((p) => ({ plate: p, at: i.result!.takenAt })) : []));
  const write = () => {
    onWrite(found.map(({ plate: p, at }, id) => ({ at, sighting: { id, at, frames: 1, reading: p.reading, ground: p.ground, picture: p.picture, sure: isSure(p.reading) } })));
    setWritten(true);
  };

  return (
    <>
      <div className="picture" style={item.result ? ({ aspectRatio: `${item.result.width} / ${item.result.height}`, '--ratio': item.result.width / item.result.height } as React.CSSProperties) : undefined}>
        {item.result ? (
          <>
            <img src={item.result.url} alt={`Photo ${item.file.name}`} />
            <Overlay width={item.result.width} height={item.result.height} marks={item.result.plates.map((p, key) => ({ key, quad: p.quad, reading: p.reading, settled: true }))} />
          </>
        ) : (
          <p className="stage-note">{item.error ?? 'Reading…'}</p>
        )}
      </div>
      <section className="found">
        {items.length > 1 && (
          <div className="pager">
            <button className="icon" aria-label="Previous photo" disabled={at === 0} onClick={() => setAt(at - 1)}><ChevronLeft aria-hidden /></button>
            <span>Photo {at + 1} of {items.length}</span>
            <button className="icon" aria-label="Next photo" disabled={at === items.length - 1} onClick={() => setAt(at + 1)}><ChevronRight aria-hidden /></button>
          </div>
        )}
        <h2 aria-live="polite">
          {done < items.length && items.length > 1 ? `Reading, ${done} of ${items.length} done` : !item.result ? (item.error ? 'Couldn’t read this photo' : 'Reading') : item.result.plates.length === 0 ? 'No plate found' : item.result.plates.length === 1 ? 'One plate' : `${item.result.plates.length} plates`}
        </h2>
        {item.result?.plates.length === 0 && <p>Try a closer photo, or one with less glare on the plate.</p>}
        <ul>
          {item.result?.plates.map((p, i) => {
            const says = describe(p.reading.text, p.reading.kind);
            return (
              <li key={i}>
                <Plate text={p.reading.text || '?'} ground={p.ground} kind={p.reading.kind} chars={p.reading.chars} />
                <span>
                  {p.reading.kind === 'other' ? 'Not a Ghanaian format' : [says.place, says.year, GROUND_MEANS[p.ground]].filter(Boolean).join(', ')}
                  {!isSure(p.reading) && <em> Check this one.</em>}
                </span>
              </li>
            );
          })}
        </ul>
        {found.length > 0 && done === items.length && (
          <button className="primary" onClick={write} disabled={written}>
            <NotebookPen aria-hidden size={18} />
            {written ? 'Written in the log' : found.length === 1 ? 'Write it in the log' : `Write all ${found.length} in the log`}
          </button>
        )}
      </section>
    </>
  );
}
