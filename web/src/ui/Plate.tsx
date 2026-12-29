import { Check, Pencil, X } from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { store } from '../log/store';
import type { Ground, PlateKind } from '../engine/types';

type Props = { text: string; ground: Ground; kind?: PlateKind; chars?: number[]; size?: 'small' | 'medium' | 'large' | 'huge' };

/** Characters below this are underlined as worth a second look. */
const DOUBT = 0.8;
export const hasDoubt = (chars?: number[]) => !!chars?.some((c) => c < DOUBT);

/** A reading, drawn as the plate it came from. */
export function Plate({ text, ground, kind, chars, size = 'medium' }: Props) {
  let i = 0;
  const marks = [...text].map((c) => ({ c, doubt: /[A-Z0-9]/.test(c) && (chars?.[i++] ?? 1) < DOUBT }));
  const doubtful = marks.some((m) => m.doubt);
  return (
    <span className={`plate ${size}`} data-ground={text.startsWith('DV') ? 'dv' : ground}>
      <span className="chars" aria-hidden>
        {marks.map((m, n) => (m.doubt ? <u key={n}>{m.c}</u> : m.c === ' ' ? <i key={n} /> : m.c))}
      </span>
      <span className="sr">{`${text}${doubtful ? ', some characters uncertain' : ''}`}</span>
      {kind !== 'other' && (
        <svg className="flag" viewBox="0 0 12 22" aria-hidden>
          <path fill="#ce1126" d="M0 0h12v3.4H0z" />
          <path fill="#fcd116" d="M0 3.4h12v3.4H0z" />
          <path fill="#006b3f" d="M0 6.8h12v3.4H0z" />
          <circle cx="6" cy="5.1" r="1.3" />
          <text x="6" y="20" textAnchor="middle" fontSize="8" fontWeight="700" fill="currentColor">GH</text>
        </svg>
      )}
    </span>
  );
}

/** An empty plate, for places where a reading will go. */
export function BlankPlate({ covered }: { covered?: boolean }) {
  return <span className="plate-blank" data-covered={covered || undefined} aria-hidden><i /><i /><i /></span>;
}

/** A plate in the log that can be corrected in place. */
export function EditablePlate({ id, ...plate }: Props & { id: string }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(plate.text);
  const input = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);

  useEffect(() => {
    if (editing) input.current?.select();
    else if (wasEditing.current) button.current?.focus();
    wasEditing.current = editing;
  }, [editing]);

  if (!editing) {
    return (
      <span className="editable">
        <Plate {...plate} />
        <button ref={button} className="icon" aria-label={`Correct ${plate.text}`} title="Correct this plate" onClick={() => { setValue(plate.text); setEditing(true); }}>
          <Pencil aria-hidden size={16} />
        </button>
      </span>
    );
  }
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!/[a-z0-9]/i.test(value)) return input.current?.focus();
    void store.correct(id, value);
    setEditing(false);
  };
  return (
    <form className="editable" onSubmit={submit}>
      <input
        ref={input}
        className="plate-input"
        aria-label="Plate number"
        value={value}
        maxLength={14}
        autoCapitalize="characters"
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => setValue(e.target.value.toUpperCase())}
        onKeyDown={(e) => e.key === 'Escape' && setEditing(false)}
      />
      <button className="icon" aria-label="Save"><Check aria-hidden size={18} /></button>
      <button type="button" className="icon" aria-label="Cancel" onClick={() => setEditing(false)}><X aria-hidden size={18} /></button>
    </form>
  );
}
