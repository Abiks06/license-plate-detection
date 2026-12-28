import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { Store } from './store';
import { type Listed, type Seen, type Visit, SETTLE_MS, duration, expired, lookUp, record, toCsv } from './visits';

const MIN = 60_000;
let n = 0;
const id = () => `v${n++}`;
const seen = (text: string, at: number, sure = true): Seen => ({ text, kind: 'year', ground: 'white', sure, chars: [], at });

/** Runs sightings through the book in order. */
function keep(mode: 'both' | 'in' | 'out', ...all: Seen[]) {
  const visits: Visit[] = [];
  const events = all.map((s) => {
    const e = record(s, visits, mode, id);
    const i = visits.findIndex((v) => v.id === e.visit.id);
    if (i < 0) visits.push(e.visit);
    else visits[i] = e.visit;
    return e.event;
  });
  return { visits, events };
}

describe('record', () => {
  it('writes a vehicle in, then out, then in again', () => {
    const { visits, events } = keep('both', seen('GR 1-21', 0), seen('GR 1-21', 60 * MIN), seen('GR 1-21', 90 * MIN));
    expect(events).toEqual(['in', 'out', 'in']);
    expect(visits).toHaveLength(2);
    expect(visits[0]).toMatchObject({ inAt: 0, outAt: 60 * MIN });
  });

  it('does not write a car out because it is waiting at the barrier', () => {
    const waiting = Array.from({ length: 10 }, (_, i) => seen('GR 1-21', i * MIN));
    expect(keep('both', ...waiting).events.slice(1).every((e) => e === 'still')).toBe(true);
  });

  it('does not write it back in moments after it left', () => {
    expect(keep('both', seen('GR 1-21', 0), seen('GR 1-21', 60 * MIN), seen('GR 1-21', 60 * MIN + SETTLE_MS / 2)).events).toEqual(['in', 'out', 'still']);
  });

  it('follows one-way gates', () => {
    expect(keep('in', seen('GR 1-21', 0), seen('GR 1-21', 60 * MIN)).events).toEqual(['in', 'still']);
    const out = keep('out', seen('GR 1-21', 0));
    expect(out.visits[0].inAt).toBeUndefined();
    expect(out.visits[0].outAt).toBe(0);
  });

  it('joins a doubtful reading to the same car, and takes the surer text', () => {
    const { visits, events } = keep('both', seen('GD 3966-21', 0, false), seen('GO 3966-21', MIN));
    expect(events).toEqual(['in', 'still']);
    expect(visits[0]).toMatchObject({ text: 'GO 3966-21', sure: true });
  });

  it('keeps two certain look-alike plates apart', () => {
    expect(keep('both', seen('GR 3966-21', 0), seen('GR 8966-21', MIN)).visits).toHaveLength(2);
  });
});

const listed = (plate: string, list: 'expected' | 'blocked'): Listed => ({ plate, text: plate, list, name: 'Ama, "Block C"', addedAt: 0 });

it('says when a list match is only a look-alike', () => {
  const list = [listed('GO396621', 'blocked')];
  expect(lookUp('GO 3966-21', list)?.exact).toBe(true);
  expect(lookUp('GD 3966-21', list)?.exact).toBe(false);
  expect(lookUp('AS 2272-18', list)).toBeUndefined();
});

it('forgets old visits but never a car still inside', () => {
  const { visits } = keep('both', seen('GR 1-21', 0), seen('GR 2-21', 0), seen('GR 2-21', 60 * MIN));
  expect(expired(visits, 30, 40 * 86_400_000).map((v) => v.text)).toEqual(['GR 2-21']);
  expect(expired(visits, 0, 1e15)).toEqual([]);
});

it('exports a CSV that quotes names and cannot smuggle formulas', () => {
  const v = keep('both', seen('GR 1-21', 1e12)).visits;
  const csv = toCsv(v, [{ ...listed('GR121', 'expected'), name: '=HYPERLINK("x")' }]);
  expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
  expect(toCsv(v, [listed('GR121', 'expected')])).toContain('"Ama, ""Block C"""');
});

it('says how long in plain words', () => {
  expect([20_000, 5 * MIN, 125 * MIN, 27 * 60 * MIN].map(duration)).toEqual(['under a minute', '5 min', '2 h 5 min', '1 d 3 h']);
});

describe('Store', () => {
  it('remembers between visits to the page', async () => {
    const a = new Store();
    await a.load();
    await a.addByHand('gr 3966 21');
    await a.addToList('as 2272 18', 'blocked', 'Unpaid');
    await a.configure({ keepDays: 7 });
    const b = new Store();
    await b.load();
    expect(b.book.visits[0].text).toBe('GR 3966-21');
    expect(b.book.list[0]).toMatchObject({ plate: 'AS227218', list: 'blocked' });
    expect(b.book.settings.keepDays).toBe(7);
  });

  it('corrects, checks out, deletes and brings back', async () => {
    const s = new Store();
    await s.load();
    await s.removeVisits(s.book.visits.map((v) => v.id));
    const { visit } = (await s.addByHand('GR 8966-21'))!;
    await s.correct(visit.id, 'gr3966-21');
    await s.checkOut(visit.id);
    expect(s.book.visits[0]).toMatchObject({ text: 'GR 3966-21', sure: true });
    const gone = s.book.visits;
    await s.removeVisits([visit.id]);
    expect(s.book.visits).toEqual([]);
    await s.restore(gone);
    expect(s.book.visits).toHaveLength(1);
  });
});
