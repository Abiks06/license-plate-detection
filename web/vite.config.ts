import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { type Plugin, defineConfig } from 'vite';

// The headers production sends, so dev and preview catch anything they would block.
// Cross-origin isolation is what lets the reading engine use several CPU threads.
type Header = { key: string; value: string };
const vercel = JSON.parse(readFileSync(new URL('./vercel.json', import.meta.url), 'utf8')) as { headers: { headers: Header[] }[] };
const headers = Object.fromEntries(vercel.headers[0].headers.map((h) => [h.key, h.value]));
const { 'Content-Security-Policy': _, ...devHeaders } = headers; // hot reload needs inline scripts

/** Fills the service worker's list of files to keep for offline use. */
function offline(): Plugin {
  return {
    name: 'offline',
    apply: 'build',
    closeBundle() {
      const dist = new URL('./dist/', import.meta.url);
      const list = (dir: string) => readdirSync(new URL(dir, dist)).map((f) => `/${dir}${f}`);
      // The GPU runtime and photos are cached when first used; everything else is needed to open the gate offline.
      const files = ['/', '/manifest.webmanifest', '/icon.svg', ...list('assets/').filter((f) => !f.includes('asyncify')), ...list('model/')];
      const html = readFileSync(new URL('index.html', dist));
      const version = createHash('sha256').update(html).update(files.join()).update(readFileSync(new URL('model/models.json', dist))).digest('hex').slice(0, 12);
      const sw = new URL('sw.js', dist);
      writeFileSync(sw, readFileSync(sw, 'utf8').replace("'__VERSION__'", JSON.stringify(version)).replace("['__FILES__']", JSON.stringify(files)));
    },
  };
}

export default defineConfig({
  plugins: [react(), offline()],
  server: { headers: devHeaders },
  preview: { headers },
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['onnxruntime-web'] }, // it loads its own wasm by URL
  build: { target: 'es2022', assetsInlineLimit: 0 },
});
