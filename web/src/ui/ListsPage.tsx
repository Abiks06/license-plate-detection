import { Ban, CircleCheck, X } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { store } from '../log/store';
import type { ListName } from '../log/visits';
import { useBook } from './hooks';
import { Plate } from './Plate';
import { toast } from './Toast';

export function ListsPage() {
  return (
    <div className="page">
      <header className="page-head">
        <h1>Lists</h1>
        <p>When a listed vehicle reaches the gate, the sign under the camera changes colour and says so.</p>
      </header>
      <div className="lists">
        <List name="expected" title="Expected" blurb="Residents, staff and visitors you know are coming." hint="Name or house, e.g. Block C" />
        <List name="blocked" title="Blocked" blurb="Vehicles to stop. The gate sounds an alarm if sound is on." hint="Reason, e.g. unpaid clamp fee" />
      </div>
    </div>
  );
}

function List({ name, title, blurb, hint }: { name: ListName; title: string; blurb: string; hint: string }) {
  const { list } = useBook();
  const [plate, setPlate] = useState('');
  const [note, setNote] = useState('');
  const mine = list.filter((l) => l.list === name).sort((a, b) => b.addedAt - a.addedAt);
  const Icon = name === 'blocked' ? Ban : CircleCheck;

  const add = (e: FormEvent) => {
    e.preventDefault();
    if (!/[A-Z0-9]/.test(plate)) return;
    void store.addToList(plate, name, note);
    setPlate('');
    setNote('');
    e.currentTarget.querySelector('input')?.focus();
  };

  return (
    <section className="list" data-list={name}>
      <h2><Icon aria-hidden />{title}</h2>
      <p>{blurb}</p>
      <form onSubmit={add}>
        <label>Plate<input className="plate-input" value={plate} required maxLength={14} placeholder="GR 1234-24" autoCapitalize="characters" autoComplete="off" spellCheck={false} onChange={(e) => setPlate(e.target.value.toUpperCase())} /></label>
        <label>Note<input value={note} maxLength={60} placeholder={hint} onChange={(e) => setNote(e.target.value)} /></label>
        <button className="primary">Add</button>
      </form>
      {mine.length ? (
        <ul>
          {mine.map((l) => (
            <li key={l.plate}>
              <Plate text={l.text} ground="white" size="small" />
              <span>{l.name}</span>
              <button className="icon" aria-label={`Remove ${l.text}`} title="Remove" onClick={() => {
                void store.removeFromList(l.plate);
                toast({ text: `${l.text} removed.`, action: { label: 'Undo', run: () => void store.addToList(l.text, l.list, l.name) } });
              }}><X aria-hidden size={18} /></button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="empty">No plates yet.</p>
      )}
    </section>
  );
}
