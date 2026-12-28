import { ArrowDownLeft, ArrowUpRight, Ban, Camera, CircleCheck, CircleStop, Film, ImagePlus, Play, SwitchCamera, Volume2, VolumeX } from 'lucide-react';
import { type DragEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { engine } from '../engine/client';
import { describe } from '../engine/grammar';
import type { Sighting } from '../engine/tracker';
import { store } from '../log/store';
import { type Visit, eventTime, lookUp, onSite } from '../log/visits';
import { chime, wakeSound } from './chime';
import { clock, useBook, useEngine } from './hooks';
import { LiveStage, type LiveSource } from './LiveStage';
import { PhotoStage } from './PhotoStage';
import { EditablePlate, Plate } from './Plate';
import { toast } from './Toast';

type Source = LiveSource | { kind: 'photos'; files: File[] };
type Latest = { id: string; event: 'in' | 'out' | 'still'; at: number };

const USED = 'gatebook.used';

/** New visitors see the demo at once. Anyone who has used their own camera or photos gets a quiet gate. */
const firstSource = (): Source | undefined => {
  if (localStorage.getItem(USED) || matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined;
  return { kind: 'demo' };
};

export function GatePage({ shown }: { shown: boolean }) {
  const [source, setSource] = useState<Source | undefined>(firstSource);
  const [latest, setLatest] = useState<Latest>();
  const [error, setError] = useState<string>();
  const [pace, setPace] = useState<number>();
  const [ended, setEnded] = useState(false);
  const [dragging, setDragging] = useState(false);
  const photos = useRef<HTMLInputElement>(null);
  const film = useRef<HTMLInputElement>(null);
  const state = useEngine();
  const book = useBook();

  const change = useCallback((next?: Source) => {
    wakeSound();
    if (next && next.kind !== 'demo') localStorage.setItem(USED, '1');
    setSource((now) => {
      if (now?.kind === 'demo' && next?.kind !== 'demo') void store.tidy(); // demo entries leave with the demo
      return next;
    });
    setLatest(undefined);
    setError(undefined);
    setEnded(false);
    setPace(undefined);
  }, []);

  const open = useCallback((list: FileList | File[] | null) => {
    const files = [...(list ?? [])];
    const movie = files.find((f) => f.type.startsWith('video/'));
    const images = files.filter((f) => f.type.startsWith('image/'));
    if (movie) change({ kind: 'video', file: movie });
    else if (images.length) change({ kind: 'photos', files: images });
    else if (files.length) setError('That file isn’t a photo or a video.');
  }, [change]);

  useEffect(() => {
    if (!shown) return;
    const paste = (e: ClipboardEvent) => {
      if (e.clipboardData?.files.length) open(e.clipboardData.files);
    };
    addEventListener('paste', paste);
    return () => removeEventListener('paste', paste);
  }, [shown, open]);

  const demo = source?.kind === 'demo';
  const saw = useCallback(async (s: Sighting, at: number, isDemo: boolean) => {
    const { visit, event } = await store.saw(s, at, isDemo);
    if (!s.again) setLatest({ id: visit.id, event, at });
    if (event === 'still' || !store.book.settings.sound) return;
    chime(lookUp(visit.text, store.book.list)?.entry.list === 'blocked' ? 'blocked' : 'entry');
  }, []);

  const write = async (found: { sighting: Sighting; at: number }[]) => {
    for (const { sighting, at } of [...found].sort((a, b) => a.at - b.at)) await saw(sighting, at, false);
    toast({ text: found.length === 1 ? 'Written in the log.' : `${found.length} vehicles written in the log.`, action: { label: 'See the log', run: () => { location.hash = 'log'; } } });
  };

  // The demo keeps its own page of the book.
  const visits = useMemo(
    () => book.visits.filter((v) => !!v.demo === demo).sort((a, b) => eventTime(b) - eventTime(a)),
    [book.visits, demo],
  );
  const current = visits.find((v) => v.id === latest?.id);
  const today = new Date().setHours(0, 0, 0, 0);
  const recent = (demo ? visits : visits.filter((v) => eventTime(v) >= today || onSite(v))).slice(0, 12);
  const live = source && source.kind !== 'photos' && !ended;

  const drop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    open(e.dataTransfer.files);
  };

  return (
    <div className="gate" onDragOver={(e) => { e.preventDefault(); setDragging(true); }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false); }} onDrop={drop}>
      <h1 className="sr">Gate</h1>
      <section className="post" aria-label="Camera" data-dragging={dragging || undefined}>
        <div className="controls">
          {source?.kind === 'camera' ? (
            <button className="primary" onClick={() => change()}><CircleStop aria-hidden size={18} />Stop camera</button>
          ) : (
            <button className="primary" onClick={() => change({ kind: 'camera', facing: 'environment' })}><Camera aria-hidden size={18} />Start camera</button>
          )}
          {source?.kind === 'camera' && (
            <button onClick={() => change({ kind: 'camera', facing: source.facing === 'user' ? 'environment' : 'user' })}><SwitchCamera aria-hidden size={18} />Other camera</button>
          )}
          <button onClick={() => photos.current?.click()}><ImagePlus aria-hidden size={18} />Photos</button>
          <button onClick={() => film.current?.click()}><Film aria-hidden size={18} />Video</button>
          {demo ? (
            <button onClick={() => change()}><CircleStop aria-hidden size={18} />Stop demo</button>
          ) : (
            !source && <button onClick={() => change({ kind: 'demo' })}><Play aria-hidden size={18} />Demo</button>
          )}
          <button
            className="icon push"
            aria-pressed={book.settings.sound}
            aria-label="Sound when a vehicle is written"
            title={book.settings.sound ? 'Sound is on' : 'Sound is off'}
            onClick={() => { wakeSound(); void store.configure({ sound: !book.settings.sound }); }}
          >
            {book.settings.sound ? <Volume2 aria-hidden size={20} /> : <VolumeX aria-hidden size={20} />}
          </button>
          <input ref={photos} type="file" accept="image/*" multiple hidden onChange={(e) => { open(e.target.files); e.target.value = ''; }} />
          <input ref={film} type="file" accept="video/*" hidden onChange={(e) => { open(e.target.files); e.target.value = ''; }} />
        </div>

        <div className="stage">
          {state.status === 'failed' ? (
            <div className="picture"><div className="stage-note" role="alert"><p>The plate reader couldn’t be downloaded. Check the connection and try again.</p><button onClick={() => engine.retry()}>Try again</button></div></div>
          ) : error ? (
            <div className="picture"><p className="stage-note" role="alert">{error}</p></div>
          ) : !source ? (
            <div className="picture">
              <div className="stage-note">
                <p><strong>Point a camera at the gate.</strong> Every plate it reads is written in the log with the time. Or drop photos or a video here.</p>
              </div>
            </div>
          ) : source.kind === 'photos' ? (
            <PhotoStage files={source.files} onWrite={(f) => void write(f)} />
          ) : demo && !shown ? null /* a camera keeps logging out of sight; the demo needn't */ : (
            <LiveStage source={source} onSighting={(s, at) => void saw(s, at, demo)} onError={setError} onEnd={() => setEnded(true)} onPace={setPace} />
          )}
          {source && state.status === 'loading' && (
            <p className="loading"><progress max={1} value={state.progress} aria-label="Downloading the plate reader" />Downloading the plate reader. This happens once.</p>
          )}
          {demo && !error && <p className="tag">Demo: real photos, not a live gate</p>}
        </div>

        {source?.kind !== 'photos' && <Sign visit={current} latest={latest} waiting={!!live && !error && state.status === 'ready'} ended={ended} />}
      </section>

      <section className="today" aria-labelledby="today">
        <header>
          <h2 id="today">{demo ? 'Demo log' : 'Today at the gate'}</h2>
          <p>{[recent.length > 0 && `${visits.filter(onSite).length} on site`, pace && live && speed(pace)].filter(Boolean).join(' · ')}</p>
        </header>
        {recent.length ? (
          <ol className="ticker">
            {recent.map((v) => <TickerRow key={v.id} visit={v} fresh={v.id === latest?.id} />)}
          </ol>
        ) : (
          <p className="empty">Vehicles appear here as they are read, newest first. Tap the pencil to correct a plate.</p>
        )}
        {!demo && <a className="more" href="#log">Open the full log</a>}
        {demo && <p className="empty">Demo entries disappear when the demo stops. Yours stay until you delete them.</p>}
      </section>
    </div>
  );
}

/** How often it looks, in words that make sense when it's slow as well as fast. */
const speed = (ms: number) => (ms > 700 ? `one look every ${(ms / 1000).toFixed(1)} s` : `${Math.round(1000 / ms)} looks a second`);

/** The road sign under the picture: who just came, where the plate is from, and whether they're on a list. */
function Sign({ visit, latest, waiting, ended }: { visit?: Visit; latest?: Latest; waiting: boolean; ended: boolean }) {
  const { list } = useBook();
  if (!visit || !latest) {
    return (
      <div className="sign quiet">
        <p>{ended ? 'The video has finished.' : waiting ? 'Waiting for a plate' : 'No vehicle yet'}</p>
      </div>
    );
  }
  const hit = lookUp(visit.text, list);
  const says = describe(visit.text, visit.kind);
  const out = visit.outAt !== undefined;
  const Arrow = out ? ArrowUpRight : ArrowDownLeft;
  return (
    <div className="sign" data-list={hit?.entry.list} role="status">
      <Arrow className="arrow" aria-hidden strokeWidth={2.6} />
      <div className="who">
        <EditablePlate id={visit.id} text={visit.text} ground={visit.ground} kind={visit.kind} chars={visit.chars} size="large" />
        <p>
          <strong>{out ? 'Out' : 'In'} at {clock(visit.outAt ?? visit.inAt ?? visit.lastSeen)}</strong>
          {(says.place || says.year) && <span>{[says.place, says.year && (says.year.includes('–') ? `registered ${says.year}` : `registered in ${says.year}`)].filter(Boolean).join(', ')}</span>}
          {!visit.sure && <span>Check the underlined characters</span>}
        </p>
      </div>
      {hit && (
        <p className="hit">
          {hit.entry.list === 'blocked' ? <Ban aria-hidden /> : <CircleCheck aria-hidden />}
          <span><strong>{hit.exact ? '' : 'Possibly '}{hit.entry.list === 'blocked' ? (hit.exact ? 'Blocked' : 'blocked') : hit.exact ? 'Expected' : 'expected'}</strong>{hit.exact ? hit.entry.name : `Looks like ${hit.entry.text}${hit.entry.name ? `, ${hit.entry.name}` : ''}`}</span>
        </p>
      )}
    </div>
  );
}

function TickerRow({ visit: v, fresh }: { visit: Visit; fresh: boolean }) {
  const { list } = useBook();
  const hit = lookUp(v.text, list);
  return (
    <li data-fresh={fresh || undefined}>
      <time>{clock(eventTime(v))}</time>
      <span className="way" data-way={v.outAt ? 'out' : 'in'}>{v.outAt ? <ArrowUpRight aria-hidden size={18} /> : <ArrowDownLeft aria-hidden size={18} />}{v.outAt ? 'Out' : 'In'}</span>
      <Plate text={v.text} ground={v.ground} kind={v.kind} chars={v.chars} size="small" />
      {hit?.exact && <span className="flagged" data-list={hit.entry.list}>{hit.entry.list === 'blocked' ? <Ban aria-hidden size={16} /> : <CircleCheck aria-hidden size={16} />}{hit.entry.name || (hit.entry.list === 'blocked' ? 'Blocked' : 'Expected')}</span>}
      {!v.sure && <span className="unsure">Check</span>}
    </li>
  );
}
