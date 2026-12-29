import { Ban, CircleCheck, Download, LogOut, Plus, Trash2 } from 'lucide-react';
import { type FormEvent, useMemo, useState } from 'react';
import { describe, matches } from '../engine/grammar';
import { store } from '../log/store';
import { type GateMode, type Visit, duration, eventTime, lookUp, onSite, toCsv } from '../log/visits';
import { clock, dayName, save, useBlobUrl, useBook, useNow } from './hooks';
import { BlankPlate, EditablePlate } from './Plate';
import { toast } from './Toast';

type Filter = 'all' | 'inside' | 'check';
const PAGE = 100;

export function LogPage() {
  const { visits, list, settings, loaded } = useBook();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [limit, setLimit] = useState(PAGE);
  const [typed, setTyped] = useState('');
  const now = useNow();

  const mine = useMemo(() => visits.filter((v) => !v.demo).sort((a, b) => eventTime(b) - eventTime(a)), [visits]);
  const shown = mine.filter(
    (v) =>
      (filter === 'all' || (filter === 'inside' ? onSite(v) : !v.sure)) &&
      (matches(v.text, query) || (query.trim().length > 1 && lookUp(v.text, list)?.entry.name.toLowerCase().includes(query.trim().toLowerCase()))),
  );
  const days = Map.groupBy(shown.slice(0, limit), (v) => dayName(eventTime(v), now));

  const addByHand = async (e: FormEvent) => {
    e.preventDefault();
    const entry = await store.addByHand(typed);
    if (!entry) return;
    setTyped('');
    toast({ text: `${entry.visit.text} written ${entry.event === 'out' ? 'out' : entry.event === 'in' ? 'in' : 'already, a moment ago'}.` });
  };
  const remove = (gone: Visit[], text: string) => {
    void store.removeVisits(gone.map((v) => v.id));
    toast({ text, action: { label: 'Undo', run: () => void store.restore(gone) } });
  };

  return (
    <div className="page">
      <header className="page-head">
        <h1>Log</h1>
        {mine.length > 0 && <p>{`${mine.length} ${mine.length === 1 ? 'visit' : 'visits'}, ${mine.filter(onSite).length} on site now`}</p>}
        {mine.length > 0 && <button disabled={!shown.length} onClick={() => save(new Blob(['\ufeff', toCsv(shown, list)], { type: 'text/csv' }), `gatebook-${new Date().toISOString().slice(0, 10)}.csv`)}>
          <Download aria-hidden size={18} />Export for Excel
        </button>}
      </header>

      <div className="tools">
        <input type="search" aria-label="Search plates and names" placeholder="Search a plate or name" value={query} onChange={(e) => { setQuery(e.target.value); setLimit(PAGE); }} />
        <div className="segments" role="group" aria-label="Show">
          {([['all', 'All'], ['inside', 'On site'], ['check', 'To check']] as const).map(([f, label]) => (
            <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>{label}</button>
          ))}
        </div>
        <form onSubmit={(e) => void addByHand(e)}>
          <input aria-label="Plate to write by hand" placeholder="Write one by hand" value={typed} maxLength={14} autoCapitalize="characters" autoComplete="off" spellCheck={false} onChange={(e) => setTyped(e.target.value.toUpperCase())} />
          <button disabled={!/[A-Z0-9]/.test(typed)}><Plus aria-hidden size={18} />Write</button>
        </form>
      </div>

      {!loaded ? null : !mine.length ? (
        <div className="blank"><BlankPlate /><h2>Nothing written yet.</h2><p><a href="#gate">Start the camera at the gate</a>, or write a plate by hand above. Each vehicle gets a line here.</p></div>
      ) : !shown.length ? (
        <div className="blank"><h2>No visit matches</h2><p>Look-alike characters such as 0 and D are already allowed for, so try fewer characters.</p></div>
      ) : (
        [...days].map(([day, rows]) => (
          <section key={day} className="day">
            <h2>{day}</h2>
            <table>
              <thead><tr><th scope="col">Plate</th><th scope="col">In</th><th scope="col">Out</th><th scope="col">Stayed</th><th scope="col">Note</th><th scope="col"><span className="sr">Actions</span></th></tr></thead>
              <tbody>{rows.map((v) => <Row key={v.id} visit={v} now={now} onRemove={() => remove([v], `${v.text} deleted.`)} />)}</tbody>
            </table>
          </section>
        ))
      )}
      {shown.length > limit && <button onClick={() => setLimit(limit + PAGE)}>Show older visits</button>}

      <section className="settings" aria-labelledby="settings">
        <h2 id="settings">How this log is kept</h2>
        <div>
          <label>
            This gate is
            <select value={settings.mode} onChange={(e) => void store.configure({ mode: e.target.value as GateMode })}>
              <option value="both">both ways: first sight is in, the next is out</option>
              <option value="in">entrance only</option>
              <option value="out">exit only</option>
            </select>
          </label>
          <label>
            Delete visits after
            <select value={settings.keepDays} onChange={(e) => void store.configure({ keepDays: Number(e.target.value) })}>
              {[7, 30, 90, 365].map((d) => <option key={d} value={d}>{d === 365 ? 'a year' : `${d} days`}</option>)}
              <option value={0}>never</option>
            </select>
          </label>
          <p>A number plate can identify a person, so Ghana’s Data Protection Act may apply to this log. Keep visits only as long as you need them. The log lives in this browser and nowhere else.</p>
          {mine.length > 0 && <button className="danger" onClick={() => remove(mine, `${mine.length} visits deleted.`)}><Trash2 aria-hidden size={18} />Delete the whole log</button>}
        </div>
      </section>
    </div>
  );
}

function Row({ visit: v, now, onRemove }: { visit: Visit; now: number; onRemove(): void }) {
  const { list } = useBook();
  const photo = useBlobUrl(v.picture);
  const hit = lookUp(v.text, list);
  const says = describe(v.text, v.kind);
  return (
    <tr>
      <td className="cell-plate">
        <EditablePlate id={v.id} text={v.text} ground={v.ground} kind={v.kind} chars={v.chars} />
        {photo && <img src={photo} alt={`Photo of the plate read as ${v.text}`} />}
      </td>
      <td data-label="In">{v.inAt === undefined ? 'Not seen' : <time dateTime={new Date(v.inAt).toISOString()}>{clock(v.inAt)}</time>}</td>
      <td data-label="Out">{v.outAt === undefined ? 'On site' : <time dateTime={new Date(v.outAt).toISOString()}>{clock(v.outAt)}</time>}</td>
      <td data-label="Stayed">{v.inAt === undefined ? '' : duration((v.outAt ?? now) - v.inAt)}</td>
      <td className="cell-note">
        {hit?.exact ? (
          <span className="flagged" data-list={hit.entry.list}>{hit.entry.list === 'blocked' ? <Ban aria-hidden size={16} /> : <CircleCheck aria-hidden size={16} />}{hit.entry.name || (hit.entry.list === 'blocked' ? 'Blocked' : 'Expected')}</span>
        ) : !v.sure ? (
          <span className="unsure">Check the plate</span>
        ) : (
          [says.place, says.year].filter(Boolean).join(', ')
        )}
      </td>
      <td className="cell-actions">
        {onSite(v) && <button className="icon" aria-label={`Write ${v.text} out now`} title="Write out now" onClick={() => void store.checkOut(v.id)}><LogOut aria-hidden size={18} /></button>}
        <button className="icon" aria-label={`Delete ${v.text}`} title="Delete" onClick={onRemove}><Trash2 aria-hidden size={18} /></button>
      </td>
    </tr>
  );
}
