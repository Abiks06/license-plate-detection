// The logbook on disk: IndexedDB in this browser, mirrored in memory for the page.

import { bare, parse } from '../engine/grammar';
import type { Sighting } from '../engine/tracker';
import type { Picture } from '../engine/types';
import { type Entry, type GateMode, type ListName, type Listed, type Visit, expired, record } from './visits';

export type Settings = { mode: GateMode; keepDays: number; sound: boolean };

export type Book = { loaded: boolean; saving: boolean; visits: Visit[]; list: Listed[]; settings: Settings };

const DEFAULTS: Settings = { mode: 'both', keepDays: 30, sound: true };

const wait = <T>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });

function open(): Promise<IDBDatabase> {
  const r = indexedDB.open('gatebook', 1);
  r.onupgradeneeded = () => {
    r.result.createObjectStore('visits', { keyPath: 'id' });
    r.result.createObjectStore('list', { keyPath: 'plate' });
    r.result.createObjectStore('settings');
  };
  return wait(r);
}

export class Store {
  book: Book = { loaded: false, saving: true, visits: [], list: [], settings: DEFAULTS };
  private db?: IDBDatabase;
  private listeners = new Set<() => void>();

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  snapshot = () => this.book;

  private set(part: Partial<Book>) {
    this.book = { ...this.book, ...part };
    this.listeners.forEach((fn) => fn());
  }

  async load(now = Date.now()) {
    try {
      this.db = await open();
      const t = this.db.transaction(['visits', 'list', 'settings']);
      const [visits, list, settings] = await Promise.all([
        wait(t.objectStore('visits').getAll() as IDBRequest<Visit[]>),
        wait(t.objectStore('list').getAll() as IDBRequest<Listed[]>),
        wait(t.objectStore('settings').get('settings') as IDBRequest<Settings | undefined>),
      ]);
      this.set({ loaded: true, visits, list, settings: { ...DEFAULTS, ...settings } });
      await this.tidy(now);
    } catch (e) {
      // Private windows can refuse storage. The log still works until the tab closes, and says so.
      console.info('Storage is unavailable:', e);
      this.set({ loaded: true, saving: false });
    }
  }

  /** Deletes what is past its keeping period, and leftovers from demos. */
  async tidy(now = Date.now()) {
    const old = [...expired(this.book.visits, this.book.settings.keepDays, now), ...this.book.visits.filter((v) => v.demo)];
    if (old.length) await this.removeVisits(old.map((v) => v.id));
  }

  private async write(store: 'visits' | 'list' | 'settings', act: (s: IDBObjectStore) => void) {
    if (!this.db) return;
    try {
      const t = this.db.transaction(store, 'readwrite');
      act(t.objectStore(store));
      await new Promise<void>((resolve, reject) => {
        t.oncomplete = () => resolve();
        t.onerror = t.onabort = () => reject(t.error);
      });
    } catch (e) {
      console.info('Could not save:', e);
      this.set({ saving: false });
    }
  }

  async saw(s: Sighting, at: number, demo = false): Promise<Entry> {
    // Decide before awaiting anything, so two sightings can't both open a visit for one car.
    const seen = { text: s.reading.text, kind: s.reading.kind, ground: s.ground, sure: s.sure, chars: s.reading.chars, at, ...(demo && { demo }) };
    const entry = record(seen, this.book.visits, this.book.settings.mode, () => crypto.randomUUID());
    this.put(entry.visit);
    if (entry.event === 'in' || !entry.visit.picture) {
      const picture = await toJpeg(s.picture).catch(() => undefined);
      const current = this.book.visits.find((v) => v.id === entry.visit.id);
      if (!current) return entry; // deleted in the meantime
      entry.visit = picture ? this.put({ ...current, picture }) : current;
    }
    await this.write('visits', (o) => o.put(entry.visit));
    return entry;
  }

  private put(v: Visit): Visit {
    const rest = this.book.visits.filter((x) => x.id !== v.id);
    this.set({ visits: [v, ...rest] });
    return v;
  }

  async correct(id: string, input: string) {
    const v = this.book.visits.find((x) => x.id === id);
    if (!v || !bare(input)) return;
    const fixed = this.put({ ...v, ...parse(input), sure: true, chars: [] });
    await this.write('visits', (o) => o.put(fixed));
  }

  async checkOut(id: string, at = Date.now()) {
    const v = this.book.visits.find((x) => x.id === id);
    if (!v) return;
    const out = this.put({ ...v, outAt: at, lastSeen: Math.max(at, v.lastSeen) });
    await this.write('visits', (o) => o.put(out));
  }

  async addByHand(input: string, at = Date.now()): Promise<Entry | undefined> {
    if (!bare(input)) return;
    const entry = record({ ...parse(input), ground: 'white', sure: true, chars: [], at }, this.book.visits, this.book.settings.mode, () => crypto.randomUUID());
    this.put(entry.visit);
    await this.write('visits', (o) => o.put(entry.visit));
    return entry;
  }

  async removeVisits(ids: string[]) {
    const gone = new Set(ids);
    this.set({ visits: this.book.visits.filter((v) => !gone.has(v.id)) });
    await this.write('visits', (o) => ids.forEach((id) => o.delete(id)));
  }

  async restore(visits: Visit[]) {
    visits.forEach((v) => this.put(v));
    await this.write('visits', (o) => visits.forEach((v) => o.put(v)));
  }

  async addToList(input: string, list: ListName, name: string) {
    const { text } = parse(input);
    const plate = bare(text);
    if (!plate) return;
    const entry: Listed = { plate, text, list, name: name.trim(), addedAt: Date.now() };
    this.set({ list: [entry, ...this.book.list.filter((l) => l.plate !== plate)] });
    await this.write('list', (o) => o.put(entry));
  }

  async removeFromList(plate: string) {
    this.set({ list: this.book.list.filter((l) => l.plate !== plate) });
    await this.write('list', (o) => o.delete(plate));
  }

  async configure(part: Partial<Settings>) {
    const settings = { ...this.book.settings, ...part };
    this.set({ settings });
    await this.write('settings', (o) => o.put(settings, 'settings'));
    if (part.keepDays !== undefined) await this.tidy();
  }
}

async function toJpeg(p: Picture): Promise<Blob> {
  const c = new OffscreenCanvas(p.width, p.height);
  c.getContext('2d')!.putImageData(new ImageData(p.data, p.width, p.height), 0, 0);
  return c.convertToBlob({ type: 'image/jpeg', quality: 0.82 });
}

export const store = new Store();
