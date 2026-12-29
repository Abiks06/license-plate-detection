import { ArrowDownLeft, ArrowUpRight, Ban, Camera, CircleCheck, Film, ImagePlus, Play, Square, SwitchCamera, Volume2, VolumeX } from 'lucide-react';
import { type DragEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { engine } from '../engine/client';
import { describe } from '../engine/grammar';
import type { Sighting } from '../engine/tracker';
import { store } from '../log/store';
import { type Visit, eventTime, lookUp, onSite } from '../log/visits';
import { chime, wakeSound } from './chime';
import { clock, useBook, useEngine, useNow } from './hooks';
import { LiveStage, type LiveSource } from './LiveStage';
import { PhotoStage } from './PhotoStage';
import { BlankPlate, EditablePlate, hasDoubt, Plate } from './Plate';
import { toast } from './Toast';

type Source = LiveSource | { kind: 'photos'; files: File[] };
type Latest = { id: string; event: 'in' | 'out' | 'still'; at: number };

const USED = 'gatebook.used';

/** New visitors see the demo at once. Anyone who has used their own camera or photos gets a quiet gate. */
const firstSource = (): Source | undefined => {
  if (localStorage.getItem(USED) || matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined;
  return { kind: 'demo' };
};

const longDay = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
export function GatePage({ shown }: { shown: boolean }) {
  const [source, setSource] = useState<Source | undefined>(firstSource);
  const [latest, setLatest] = useState<Latest>();
  const [error, setError] = useState<string>();
  const [pace, setPace] = useState<number>();
  const [ended, setEnded] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [used, setUsed] = useState(() => !!localStorage.getItem(USED));
  const now = useNow();
  const photos = useRef<HTMLInputElement>(null);
  const film = useRef<HTMLInputElement>(null);
  const state = useEngine();
  const book = useBook();

  const change = useCallback((next?: Source) => {
    wakeSound();
    if (next && next.kind !== 'demo') {
      localStorage.setItem(USED, '1');
      setUsed(true);
    }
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
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const recent = (demo ? visits : visits.filter((v) => eventTime(v) >= midnight || onSite(v))).slice(0, 12);
  const live = source && source.kind !== 'photos' && !ended;

  const drop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    open(e.dataTransfer.files);
  };

  const inside = visits.filter(onSite).length;

  return (
    <div className="gate" data-welcome={!used || undefined} data-dragging={dragging || undefined} onDragOver={(e) => { e.preventDefault(); setDragging(true); }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false); }} onDrop={drop}>
      <header className="intro">
        <h1>{used ? 'Gate' : 'The gate logbook that writes itself'}</h1>
        <div className="lead">
          {used ? <p>{longDay.format(now)}</p> : <p>Point a camera at the gate. Gatebook reads every number plate and logs each vehicle in and out. Free, with no account, and nothing leaves your device.</p>}
          <div className="controls">
            {source?.kind === 'camera' ? (
              <button className="primary" onClick={() => change()}><Square aria-hidden size={16} />Stop camera</button>
            ) : (
              <button className="primary" onClick={() => change({ kind: 'camera', facing: 'environment' })}><Camera aria-hidden size={18} />Start camera</button>
            )}
            {source?.kind === 'camera' && (
              <button onClick={() => change({ kind: 'camera', facing: source.facing === 'user' ? 'environment' : 'user' })}><SwitchCamera aria-hidden size={18} />Other camera</button>
            )}
            <button onClick={() => photos.current?.click()}><ImagePlus aria-hidden size={18} />Photos</button>
            <button onClick={() => film.current?.click()}><Film aria-hidden size={18} />Video</button>
            <input ref={photos} type="file" accept="image/*" multiple hidden onChange={(e) => { open(e.target.files); e.target.value = ''; }} />
            <input ref={film} type="file" accept="video/*" hidden onChange={(e) => { open(e.target.files); e.target.value = ''; }} />
          </div>
        </div>
      </header>

      <div className="console" data-photos={source?.kind === 'photos' || undefined}>
        <section className="stage" aria-label="Camera">
          {state.status === 'failed' ? (
            <div className="stage-note" role="alert"><p>The plate reader couldn’t be downloaded. Check the connection and try again.</p><button onClick={() => engine.retry()}>Try again</button></div>
          ) : error ? (
            <div className="stage-note" role="alert"><p>{error}</p></div>
          ) : !source ? (
            <div className="stage-note">
              <p><strong>The camera is off</strong>Start it, or drop photos or a video here.</p>
              <button onClick={() => change({ kind: 'demo' })}><Play aria-hidden size={16} />Watch the demo</button>
            </div>
          ) : source.kind === 'photos' ? (
            <PhotoStage files={source.files} onWrite={(f) => void write(f)} />
          ) : demo && !shown ? null /* a camera keeps logging out of sight; the demo needn't */ : (
            <LiveStage source={source} onSighting={(s, at) => void saw(s, at, demo)} onError={setError} onEnd={() => setEnded(true)} onPace={setPace} />
          )}
          {source && state.status === 'loading' && (
            <p className="loading"><span>Downloading the plate reader. This happens once.</span><progress max={1} value={state.progress} aria-label="Downloading the plate reader" /></p>
          )}
          {demo && !error && (
            <div className="demo-bar">
              <span>Demo with real photos</span>
              <button onClick={() => change()}><Square aria-hidden size={14} />Stop demo</button>
            </div>
          )}
          <button
            className="icon sound"
            aria-pressed={book.settings.sound}
            aria-label="Sound when a vehicle is written"
            title={book.settings.sound ? 'Sound is on' : 'Sound is off'}
            onClick={() => { wakeSound(); void store.configure({ sound: !book.settings.sound }); }}
          >
            {book.settings.sound ? <Volume2 aria-hidden size={18} /> : <VolumeX aria-hidden size={18} />}
          </button>
        </section>

        <div className="side">
          {source?.kind !== 'photos' && <Sign visit={current} latest={latest} waiting={!!live && !error && state.status === 'ready'} ended={ended} idle={!source} />}
          <section className="today" aria-labelledby="today">
            <header>
              <h2 id="today">{demo ? 'Demo log' : 'Today'}</h2>
              <p>{[recent.length > 0 && `${inside} on site`, pace && live && speed(pace)].filter(Boolean).join(', ')}</p>
            </header>
            {recent.length ? (
              <div className="scroll" role="region" aria-labelledby="today" tabIndex={0}>
                <ol className="ticker">
                  {recent.map((v) => <TickerRow key={v.id} visit={v} fresh={v.id === latest?.id} />)}
                </ol>
              </div>
            ) : (
              <p className="empty">Vehicles appear here as they are read, newest first.</p>
            )}
            {demo ? <p className="foot">Demo entries disappear when the demo stops.</p> : <a className="foot" href="#log">Open the full log</a>}
          </section>
        </div>
      </div>
    </div>
  );
}

/** How often it looks, in words that make sense when it's slow as well as fast. */
const speed = (ms: number) => (ms > 700 ? `one look every ${(ms / 1000).toFixed(1)} s` : `${Math.round(1000 / ms)} looks a second`);

/** Beside the picture: who just came, where the plate is from, and whether they're on a list. */
function Sign({ visit, latest, waiting, ended, idle }: { visit?: Visit; latest?: Latest; waiting: boolean; ended: boolean; idle: boolean }) {
  const { list } = useBook();
  if (!visit || !latest) {
    return (
      <div className="sign quiet">
        <BlankPlate />
        <p>
          <strong>{ended ? 'End of the video' : waiting ? 'Watching for the first vehicle' : idle ? 'Ready when you are' : 'Getting ready'}</strong>
          {ended ? 'Every vehicle it saw is in the log.' : 'Each plate appears here, large enough to read from a distance.'}
        </p>
      </div>
    );
  }
  const hit = lookUp(visit.text, list);
  const says = describe(visit.text, visit.kind);
  const out = visit.outAt !== undefined;
  return (
    <div className="sign" data-list={hit?.entry.list} role="status">
      {hit && (
        <p className="hit">
          {hit.entry.list === 'blocked' ? <Ban aria-hidden size={22} /> : <CircleCheck aria-hidden size={22} />}
          <span><strong>{hit.exact ? '' : 'Possibly '}{hit.entry.list === 'blocked' ? (hit.exact ? 'Blocked' : 'blocked') : hit.exact ? 'Expected' : 'expected'}</strong>{hit.exact ? hit.entry.name : `Looks like ${hit.entry.text}${hit.entry.name ? `, ${hit.entry.name}` : ''}`}</span>
        </p>
      )}
      <div className="reading" key={visit.id}>
        <EditablePlate id={visit.id} text={visit.text} ground={visit.ground} kind={visit.kind} chars={visit.chars} size="large" />
      </div>
      <dl className="facts">
        <div><dt>{out ? 'Out' : 'In'}</dt><dd>{clock(visit.outAt ?? visit.inAt ?? visit.lastSeen)}</dd></div>
        {says.place && <div><dt>Region</dt><dd>{says.place}</dd></div>}
        {says.year && <div><dt>Registered</dt><dd>{says.year}</dd></div>}
      </dl>
      {!visit.sure && <p className="unsure">{hasDoubt(visit.chars) ? 'Check the underlined characters' : 'Check this one'}</p>}
    </div>
  );
}

function TickerRow({ visit: v, fresh }: { visit: Visit; fresh: boolean }) {
  const { list } = useBook();
  const hit = lookUp(v.text, list);
  return (
    <li data-fresh={fresh || undefined}>
      <Plate text={v.text} ground={v.ground} kind={v.kind} chars={v.chars} size="small" />
      {hit?.exact && <span className="flagged" data-list={hit.entry.list}>{hit.entry.list === 'blocked' ? <Ban aria-hidden size={14} /> : <CircleCheck aria-hidden size={14} />}{hit.entry.name || (hit.entry.list === 'blocked' ? 'Blocked' : 'Expected')}</span>}
      {!v.sure && <span className="unsure">Check</span>}
      <span className="way" data-way={v.outAt ? 'out' : 'in'}>{v.outAt ? <ArrowUpRight aria-hidden size={16} /> : <ArrowDownLeft aria-hidden size={16} />}{v.outAt ? 'Out' : 'In'} <time>{clock(eventTime(v))}</time></span>
    </li>
  );
}
