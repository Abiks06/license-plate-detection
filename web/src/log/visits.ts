// The logbook's rules: when a sighting is a new arrival, a departure, or the same car still standing there.

import { bare, lookalikeDistance } from '../engine/grammar';
import type { Ground, PlateKind } from '../engine/types';

export type GateMode = 'both' | 'in' | 'out';
export type ListName = 'expected' | 'blocked';

export type Visit = {
  id: string;
  /** As printed: "GR 3966-21". */
  text: string;
  kind: PlateKind;
  ground: Ground;
  /** Missing when a vehicle was only ever seen leaving. */
  inAt?: number;
  outAt?: number;
  lastSeen: number;
  sure: boolean;
  /** Probability per character, for underlining doubt. Cleared once a person confirms the plate. */
  chars: number[];
  /** JPEG of the straightened plate. */
  picture?: Blob;
  demo?: boolean;
};

export type Listed = { plate: string; text: string; list: ListName; name: string; addedAt: number };

export type Seen = Pick<Visit, 'text' | 'kind' | 'ground' | 'sure' | 'chars' | 'picture' | 'demo'> & { at: number };

export type Entry = { visit: Visit; event: 'in' | 'out' | 'still' };

/** Below this, a second look at a plate is the same event, not the vehicle coming back. */
export const SETTLE_MS = 2 * 60_000;

/** Same plate, allowing one look-alike character when either reading was doubtful. */
export function samePlate(a: Pick<Visit, 'text' | 'sure'>, b: Pick<Visit, 'text' | 'sure'>): boolean {
  const d = lookalikeDistance(a.text, b.text);
  return d === 0 || (d === 1 && !(a.sure && b.sure));
}

/**
 * Decides what a sighting means given the visits so far. Returns the visit to save.
 * Times may arrive out of order only within a video, so `at` is trusted as is.
 */
export function record(seen: Seen, visits: Visit[], mode: GateMode, makeId: () => string): Entry {
  const mine = visits.filter((v) => !!v.demo === !!seen.demo && samePlate(v, seen)).sort((a, b) => b.lastSeen - a.lastSeen);
  const last = mine[0];
  const { at, ...rest } = seen;
  const better = (v: Visit): Visit => (seen.sure && !v.sure ? { ...v, ...rest, picture: seen.picture ?? v.picture } : v);

  if (last && at - last.lastSeen < SETTLE_MS) return { visit: { ...better(last), lastSeen: Math.max(at, last.lastSeen) }, event: 'still' };

  const open = mine.find((v) => v.inAt !== undefined && v.outAt === undefined);
  if (open && mode !== 'in') return { visit: { ...better(open), outAt: at, lastSeen: at }, event: 'out' };
  if (open) return { visit: { ...better(open), lastSeen: at }, event: 'still' };

  const visit: Visit = { ...rest, id: makeId(), lastSeen: at, ...(mode === 'out' ? { outAt: at } : { inAt: at }) };
  return { visit, event: mode === 'out' ? 'out' : 'in' };
}

export const onSite = (v: Visit) => v.inAt !== undefined && v.outAt === undefined;

/** The latest thing that happened, for sorting. */
export const eventTime = (v: Visit) => v.outAt ?? v.inAt ?? v.lastSeen;

/** Which list a plate is on. An exact match wins; one look-alike character still raises a possible match. */
export function lookUp(text: string, list: Listed[]): { entry: Listed; exact: boolean } | undefined {
  const plate = bare(text);
  const exact = list.find((l) => l.plate === plate);
  if (exact) return { entry: exact, exact: true };
  const near = list.find((l) => lookalikeDistance(l.plate, plate) === 1);
  return near && { entry: near, exact: false };
}

/** Visits older than the keeping period. A vehicle still inside is never dropped. */
export function expired(visits: Visit[], keepDays: number, now: number): Visit[] {
  if (!keepDays) return [];
  return visits.filter((v) => !onSite(v) && now - v.lastSeen > keepDays * 86_400_000);
}

export function duration(ms: number): string {
  const m = Math.round(ms / 60_000);
  if (m < 1) return 'under a minute';
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} h ${m % 60} min`;
  return `${Math.floor(h / 24)} d ${h % 24} h`;
}

const cell = (v: string) => {
  // A leading =, +, - or @ would run as a formula when the file is opened in Excel.
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
};

export function toCsv(visits: Visit[], list: Listed[]): string {
  const time = (t?: number) => {
    if (!t) return '';
    const d = new Date(t - new Date(t).getTimezoneOffset() * 60_000);
    return d.toISOString().slice(0, 19).replace('T', ' ');
  };
  const rows = [...visits]
    .sort((a, b) => eventTime(b) - eventTime(a))
    .map((v) => {
      const hit = lookUp(v.text, list);
      return [v.text, time(v.inAt), time(v.outAt), hit?.exact ? hit.entry.list : '', hit?.exact ? hit.entry.name : '', v.sure ? 'yes' : 'check'];
    });
  return [['Plate', 'In', 'Out', 'List', 'Name', 'Certain'], ...rows].map((r) => r.map(cell).join(',')).join('\r\n');
}
