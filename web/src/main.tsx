import '@fontsource-variable/figtree/wght.css';
import '@fontsource-variable/gabarito/wght.css';
import '@fontsource/barlow-semi-condensed/600.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { engine } from './engine/client';
import { store } from './log/store';
import './styles.css';

engine.start();
void store.load();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  addEventListener('load', () => void navigator.serviceWorker.register('/sw.js').catch((e) => console.info('Offline use is unavailable:', e)));
}
