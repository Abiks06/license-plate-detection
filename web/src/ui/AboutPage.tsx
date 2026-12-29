import { useEffect, useState } from 'react';
import { engine } from '../engine/client';
import type { Models } from '../engine/types';
import { useEngine } from './hooks';
import { Plate } from './Plate';

const pct = (v?: number) => (v === undefined ? '…' : `${(v * 100).toFixed(1)}%`);

export function AboutPage() {
  const state = useEngine();
  const [m, setM] = useState<Models | undefined>(engine.models);
  useEffect(() => {
    if (!m) void fetch('/model/models.json').then((r) => r.json()).then(setM).catch(() => undefined);
  }, [m]);
  const s = m?.scores ?? {};

  return (
    <article className="page about">
      <header className="page-head">
        <h1>About Gatebook</h1>
        <p>At many gates someone writes car numbers in an exercise book. Gatebook keeps that book with a camera. It finds each number plate, straightens it, reads it, and writes down when the vehicle came and went.</p>
      </header>

      <section>
        <h2>Your plates stay with you</h2>
        <div>
          <p>The camera picture is read on this device and then dropped. The log is saved in this browser only. There is no account and no server, and after the first visit it opens without a connection.</p>
        </div>
      </section>
      <section>
        <h2>How well it reads</h2>
        <div>
          <p>Measured on photos of Ghanaian plates that were never used for training. A plate counts only if every character is right, and one the detector misses counts as wrong.</p>
          <table className="scores">
            <thead><tr><th scope="col">Whole plate right</th><th scope="col">Gatebook</th><th scope="col">Previous version</th></tr></thead>
            <tbody>
              <tr><th scope="row">Test plates, start to finish</th><td>{pct(s.test)}</td><td>{pct(s.testBefore)}</td></tr>
              <tr><th scope="row">All 310 labelled plates, start to finish</th><td>{pct(s.all)}</td><td>{pct(s.allBefore)}</td></tr>
            </tbody>
          </table>
          <p>These are single photos. On live video Gatebook combines every frame of a passing car, which corrects many single-frame slips. Characters it isn’t sure of are underlined{s.certain ? `; readings it was certain of were right ${pct(s.certain)} of the time` : ''}. Very blurred, dirty or steeply angled plates can still be misread, so check before you act on a reading.</p>
        </div>
      </section>
      <section>
        <h2>The plates it knows</h2>
        <div>
          <ul className="formats">
            <li><Plate text="GR 3966-21" ground="white" size="huge" /><p>Since 2009: region, number, year of registration. Yellow plates are commercial vehicles.</p></li>
            <li><Plate text="GR 672 H" ground="white" size="huge" /><p>Before 2009: the last letter gives the year, from P for 1998 to Z for 2008.</p></li>
            <li><Plate text="DV 7662 J" ground="white" size="huge" /><p>DV plates, for vehicles that are not registered yet.</p></li>
            <li><Plate text="GR 2224-AD" ground="white" size="huge" /><p>The design the DVLA starts issuing on 1 February 2027. An office code, such as AD for Adenta, replaces the year. Gatebook learned it from drawings based on the published format, so it hasn’t been measured on real ones yet.</p></li>
          </ul>
          <p>Other countries’ plates are read as printed.</p>
        </div>
      </section>
      <section>
        <h2>Behind it</h2>
        <div>
          <p>Four small neural networks run in your browser. One finds plates, one finds each plate’s four corners, and two read the straightened plate independently, so each can catch the other’s mistakes. {state.status === 'ready' && (state.backend === 'webgpu' ? 'On this device the first one uses your graphics card.' : 'On this device they use the processor.')} The corner finder and the first reader were trained from scratch for this project, mostly on drawn Ghanaian plates. The second reader is <a href="https://github.com/ankandrew/fast-plate-ocr">fast-plate-ocr</a>, an open-source model for plates from many countries.</p>
          <p><a href="https://github.com/Abiks06/license-plate-detection">Source code, training and full results</a></p>
        </div>
      </section>
    </article>
  );
}
