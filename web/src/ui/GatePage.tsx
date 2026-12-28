import { ArrowDownLeft, ArrowUpRight, Ban, Camera, CircleCheck, CircleStop, Film, ImagePlus, Play, ShieldCheck, SwitchCamera, Volume2, VolumeX } from 'lucide-react';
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
import { EditablePlate, hasDoubt, Plate } from './Plate';
import { Scene, TaxiMark } from './Taxi';
import { toast } from './Toast';

type Source = LiveSource | { kind: 'photos'; files: File[] };
type Latest = { id: string; event: 'in' | 'out' | 'still'; at: number };

const USED = 'gatebook.used';

/** New visitors see the demo at once. Anyone who has used their own camera or photos gets a quiet gate. */
const firstSource = (): Source | undefined => {
  if (localStorage.getItem(USED) || matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined;
  return { kind: 'demo' };
};

const today = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
const greeting = (now: number) => {
  const h = new Date(now).getHours();
  return h < 5 ? 'Good evening' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
};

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
  const blocked = !!current && lookUp(current.text, book.list)?.entry.list === 'blocked';

  return (
    <div className="gate" data-welcome={!used || undefined} data-dragging={dragging || undefined} onDragOver={(e) => { e.preventDefault(); setDragging(true); }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false); }} onDrop={drop}>
      <header className="intro">
        {used ? (
          <div className="hello">
            <h1>{greeting(now)}</h1>
            <p>{today.format(now)}</p>
          </div>
        ) : (
          <div className="hello">
            <h1><span lang="ak">Akwaaba!</span> Let the gate logbook write itself.</h1>
            <p>Point a camera at the gate. Gatebook reads each number plate and writes the car in and out, with the time.</p>
          </div>
        )}
        <div className="controls">
          {source?.kind === 'camera' ? (
            <button className="primary" onClick={() => change()}><CircleStop aria-hidden size={20} />Stop camera</button>
          ) : (
            <button className="primary" onClick={() => change({ kind: 'camera', facing: 'environment' })}><Camera aria-hidden size={20} />Start camera</button>
          )}
          {source?.kind === 'camera' && (
            <button onClick={() => change({ kind: 'camera', facing: source.facing === 'user' ? 'environment' : 'user' })}><SwitchCamera aria-hidden size={20} />Other camera</button>
          )}
          <button onClick={() => photos.current?.click()}><ImagePlus aria-hidden size={20} />Photos</button>
          <button onClick={() => film.current?.click()}><Film aria-hidden size={20} />Video</button>
          {demo ? (
            <button className="plain" onClick={() => change()}><CircleStop aria-hidden size={20} />Stop demo</button>
          ) : (
            !source && <button className="plain" onClick={() => change({ kind: 'demo' })}><Play aria-hidden size={20} />Demo</button>
          )}
          <input ref={photos} type="file" accept="image/*" multiple hidden onChange={(e) => { open(e.target.files); e.target.value = ''; }} />
          <input ref={film} type="file" accept="video/*" hidden onChange={(e) => { open(e.target.files); e.target.value = ''; }} />
        </div>
        {!used && <p className="promise"><ShieldCheck aria-hidden size={20} />Free, no account, and nothing leaves your device.</p>}
        {!used && <div className="drive"><TaxiMark /></div>}
      </header>

      <section className="post" aria-label="Camera">
        <div className="stage">
          {state.status === 'failed' ? (
            <div className="picture"><Scene /><div className="stage-note" role="alert"><p>The plate reader couldn’t be downloaded. Check the connection and try again.</p><button onClick={() => engine.retry()}>Try again</button></div></div>
          ) : error ? (
            <div className="picture"><Scene /><p className="stage-note" role="alert">{error}</p></div>
          ) : !source ? (
            <div className="picture"><Scene label="A taxi waiting at the gate" /></div>
          ) : source.kind === 'photos' ? (
            <PhotoStage files={source.files} onWrite={(f) => void write(f)} />
          ) : demo && !shown ? null /* a camera keeps logging out of sight; the demo needn't */ : (
            <LiveStage source={source} onSighting={(s, at) => void saw(s, at, demo)} onError={setError} onEnd={() => setEnded(true)} onPace={setPace} />
          )}
          {source && state.status === 'loading' && (
            <p className="loading"><progress max={1} value={state.progress} aria-label="Downloading the plate reader" />Downloading the plate reader. This happens once.</p>
          )}
          {demo && !error && <p className="tag">Demo: real photos, not a live gate</p>}
          <button
            className="icon sound"
            aria-pressed={book.settings.sound}
            aria-label="Sound when a vehicle is written"
            title={book.settings.sound ? 'Sound is on' : 'Sound is off'}
            onClick={() => { wakeSound(); void store.configure({ sound: !book.settings.sound }); }}
          >
            {book.settings.sound ? <Volume2 aria-hidden size={20} /> : <VolumeX aria-hidden size={20} />}
          </button>
          {source?.kind !== 'photos' && <Barrier event={current && latest?.event !== 'still' ? latest : undefined} blocked={blocked} />}
        </div>

        {source?.kind !== 'photos' && <Sign visit={current} latest={latest} waiting={!!live && !error && state.status === 'ready'} ended={ended} idle={!source} />}
      </section>

      <section className="today" aria-labelledby="today">
        <header>
          <h2 id="today">{demo ? 'Demo log' : 'Today at the gate'}</h2>
          <p>{[recent.length > 0 && `${inside} on site`, pace && live && speed(pace)].filter(Boolean).join(', ')}</p>
        </header>
        {recent.length ? (
          <ol className="ticker">
            {recent.map((v) => <TickerRow key={v.id} visit={v} fresh={v.id === latest?.id} />)}
          </ol>
        ) : (
          <p className="empty">Cars show up here as they are read, newest first.</p>
        )}
        {demo ? <p className="empty">Demo entries disappear when the demo stops. Yours stay until you delete them.</p> : <a className="more" href="#log">Open the full log</a>}
      </section>
    </div>
  );
}

/** A boom barrier between the picture and the reading. It lifts for each vehicle written, and stays down for a blocked one. */
function Barrier({ event, blocked }: { event?: Latest; blocked: boolean }) {
  return (
    <div className="barrier" data-state={event ? (blocked ? 'stop' : 'go') : undefined} aria-hidden>
      <span className="arm" key={event?.at} />
      <span className="lamp" />
    </div>
  );
}

/** How often it looks, in words that make sense when it's slow as well as fast. */
const speed = (ms: number) => (ms > 700 ? `one look every ${(ms / 1000).toFixed(1)} s` : `${Math.round(1000 / ms)} looks a second`);

/** Under the picture: who just came, where the plate is from, and whether they're on a list. */
function Sign({ visit, latest, waiting, ended, idle }: { visit?: Visit; latest?: Latest; waiting: boolean; ended: boolean; idle: boolean }) {
  const { list } = useBook();
  if (!visit || !latest) {
    return (
      <div className="sign quiet">
        <p>
          <strong>{ended ? 'That’s the end of the video' : waiting ? 'Watching for the first car' : idle ? 'Ready when you are' : 'Getting ready'}</strong>
          {idle ? 'Start the camera, or drop photos or a video anywhere here.' : ended ? 'Every car it saw is in the log.' : 'Its plate will appear here, big enough to read from a distance.'}
        </p>
      </div>
    );
  }
  const hit = lookUp(visit.text, list);
  const says = describe(visit.text, visit.kind);
  const out = visit.outAt !== undefined;
  const Arrow = out ? ArrowUpRight : ArrowDownLeft;
  return (
    <div className="sign" data-list={hit?.entry.list} role="status">
      <EditablePlate id={visit.id} text={visit.text} ground={visit.ground} kind={visit.kind} chars={visit.chars} size="large" />
      {hit && (
        <p className="hit">
          {hit.entry.list === 'blocked' ? <Ban aria-hidden /> : <CircleCheck aria-hidden />}
          <span><strong>{hit.exact ? '' : 'Possibly '}{hit.entry.list === 'blocked' ? (hit.exact ? 'Blocked' : 'blocked') : hit.exact ? 'Expected' : 'expected'}</strong>{hit.exact ? hit.entry.name : `Looks like ${hit.entry.text}${hit.entry.name ? `, ${hit.entry.name}` : ''}`}</span>
        </p>
      )}
      <p className="says">
        <strong><Arrow aria-hidden size={20} strokeWidth={2.6} />{out ? 'Out' : 'In'} at {clock(visit.outAt ?? visit.inAt ?? visit.lastSeen)}</strong>
        {(says.place || says.year) && <span>{[says.place, says.year && (says.year.includes('–') ? `registered ${says.year}` : `registered in ${says.year}`)].filter(Boolean).join(', ')}</span>}
        {!visit.sure && <span>{hasDoubt(visit.chars) ? 'Check the underlined characters' : 'Check this one'}</span>}
      </p>
    </div>
  );
}

function TickerRow({ visit: v, fresh }: { visit: Visit; fresh: boolean }) {
  const { list } = useBook();
  const hit = lookUp(v.text, list);
  return (
    <li data-fresh={fresh || undefined}>
      <Plate text={v.text} ground={v.ground} kind={v.kind} chars={v.chars} size="small" />
      <span className="way" data-way={v.outAt ? 'out' : 'in'}>{v.outAt ? <ArrowUpRight aria-hidden size={18} /> : <ArrowDownLeft aria-hidden size={18} />}{v.outAt ? 'Out' : 'In'} <time>{clock(eventTime(v))}</time></span>
      {hit?.exact && <span className="flagged" data-list={hit.entry.list}>{hit.entry.list === 'blocked' ? <Ban aria-hidden size={16} /> : <CircleCheck aria-hidden size={16} />}{hit.entry.name || (hit.entry.list === 'blocked' ? 'Blocked' : 'Expected')}</span>}
      {!v.sure && <span className="unsure">Check</span>}
    </li>
  );
}
