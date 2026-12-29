import { BookOpenText, Camera, EyeOff, Info, ListChecks } from 'lucide-react';
import { useEffect, useState } from 'react';
import { onSite } from './log/visits';
import { AboutPage } from './ui/AboutPage';
import { GatePage } from './ui/GatePage';
import { ListsPage } from './ui/ListsPage';
import { LogPage } from './ui/LogPage';
import { RedactPage } from './ui/RedactPage';
import { ToastHost } from './ui/Toast';
import { useBook, useEngine } from './ui/hooks';

const PAGES = {
  gate: { label: 'Gate', icon: Camera, title: 'Gate' },
  log: { label: 'Log', icon: BookOpenText, title: 'Log' },
  lists: { label: 'Lists', icon: ListChecks, title: 'Lists' },
  redact: { label: 'Hide plates', icon: EyeOff, title: 'Hide plates' },
  about: { label: 'About', icon: Info, title: 'About' },
} as const;
type Page = keyof typeof PAGES;

const pageFromHash = (): Page => {
  const h = location.hash.slice(1);
  return h in PAGES ? (h as Page) : 'gate';
};

export function App() {
  const [page, setPage] = useState(pageFromHash);
  const engine = useEngine();
  const book = useBook();
  const inside = book.visits.filter((v) => onSite(v) && !v.demo).length;

  useEffect(() => {
    const go = () => {
      setPage(pageFromHash());
      scrollTo(0, 0);
    };
    addEventListener('hashchange', go);
    return () => removeEventListener('hashchange', go);
  }, []);
  useEffect(() => {
    document.title = page === 'gate' ? 'Gatebook: the vehicle logbook that writes itself' : `${PAGES[page].title} · Gatebook`;
  }, [page]);

  return (
    <>
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>
        Skip to content
      </a>
      <header className="top">
        <a className="mark" href="#gate" aria-label="Gatebook, go to the gate">
          <img src="/icon.svg" alt="" width="28" height="28" />
          Gatebook
        </a>
        <nav aria-label="Main">
          {(Object.keys(PAGES) as Page[]).map((p) => {
            const { label, icon: Icon } = PAGES[p];
            return (
              <a key={p} href={`#${p}`} aria-current={p === page ? 'page' : undefined}>
                <Icon aria-hidden size={20} />
                <span>{label}</span>
                {p === 'log' && inside > 0 && <b className="count" aria-label={`${inside} on site`}>{inside}</b>}
              </a>
            );
          })}
        </nav>
        <p className="engine" role="status" data-status={engine.status}>
          {engine.status === 'loading' && `Getting ready, ${Math.round(engine.progress * 100)}%`}
          {engine.status === 'ready' && 'Ready'}
          {engine.status === 'failed' && 'Reader unavailable'}
        </p>
      </header>
      {!book.saving && book.loaded && (
        <p className="notice" role="alert">
          This browser won’t let Gatebook save. The log will be lost when you close this tab. Leave private browsing, or free up storage, then reload.
        </p>
      )}
      <main id="main" tabIndex={-1}>
        {/* The gate stays mounted, so the camera keeps logging while you look something up. */}
        <div hidden={page !== 'gate'}>
          <GatePage shown={page === 'gate'} />
        </div>
        {page === 'log' && <LogPage />}
        {page === 'lists' && <ListsPage />}
        {page === 'redact' && <RedactPage />}
        {page === 'about' && <AboutPage />}
      </main>
      <ToastHost />
    </>
  );
}
