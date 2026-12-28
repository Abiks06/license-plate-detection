// The picture that keeps empty screens company: a Ghanaian taxi, yellow wings and all, waiting at the gate.
// Colours come from the stylesheet, so the same drawing works by day and by night.

/** The taxi from the front, on a 240 by 200 field. `covered` paints its plate over, as Hide plates does. */
function Taxi({ plate, covered }: { plate: string; covered?: boolean }) {
  return (
    <g className="taxi">
      <ellipse className="t-shadow" cx="120" cy="187" rx="112" ry="9" />
      <rect className="t-tyre" x="22" y="140" width="34" height="46" rx="9" />
      <rect className="t-tyre" x="184" y="140" width="34" height="46" rx="9" />
      {/* roof sign, cabin, windscreen */}
      <rect className="t-wing" x="92" y="6" width="56" height="20" rx="6" />
      <text className="t-sign" x="120" y="21" textAnchor="middle">TAXI</text>
      <path className="t-body" d="M66 26h108c9 0 16 5 19 13l19 50H28l19-50c3-8 10-13 19-13z" />
      <path className="t-glass" d="M71 37h98c6 0 10 3 12 8l15 41H44l15-41c2-5 6-8 12-8z" />
      <path className="t-shine" d="M84 37h26L88 86H62zM121 37h9l-22 49h-9z" />
      <path className="t-wiper" d="M70 84l44-15M126 84l44-15" />
      <rect className="t-wing" x="9" y="68" width="25" height="17" rx="7" />
      <rect className="t-wing" x="206" y="68" width="25" height="17" rx="7" />
      {/* bonnet, wings, lights, a grille that smiles */}
      <path className="t-body" d="M38 84h164c18 0 28 12 28 30v34c0 9-6 15-15 15H25c-9 0-15-6-15-15v-34c0-18 10-30 28-30z" />
      <path className="t-wing" d="M38 84h22c-6 10-8 22-8 36v43H25c-9 0-15-6-15-15v-34c0-18 10-30 28-30zM202 84h-22c6 10 8 22 8 36v43h27c9 0 15-6 15-15v-34c0-18-10-30-28-30z" />
      <path className="t-line" d="M74 98c28-5 64-5 92 0" />
      <circle className="t-rim" cx="37" cy="117" r="16" />
      <circle className="t-lamp" cx="37" cy="117" r="11" />
      <circle className="t-rim" cx="203" cy="117" r="16" />
      <circle className="t-lamp" cx="203" cy="117" r="11" />
      <path className="t-glass" d="M80 109c26 6 54 6 80 0 2 9-3 17-12 18-18 2-38 2-56 0-9-1-14-9-12-18z" />
      <path className="t-bumper" d="M14 150h212c5 0 8 3 8 8v5c0 6-4 10-10 10H16c-6 0-10-4-10-10v-5c0-5 3-8 8-8z" />
      <rect className={covered ? 't-cover' : 't-plate'} x="70" y="136" width="100" height="27" rx="5" />
      {!covered && <text className="t-number" x="120" y="156.500" textAnchor="middle">{plate}</text>}
    </g>
  );
}

/** Trees and a compound wall far behind, in the colour of the sky. */
function Compound() {
  return (
    <g>
      <g className="s-far">
        <path d="M-10 330V262c14-30 52-34 70-8 22-20 58-10 62 20 24 0 34 22 28 56zM560 330c-10-40 10-62 36-60 6-34 54-42 72-10 24-16 58-4 62 24v46z" />
        <path d="M206 330c4-52 2-92-6-130l8-2c10 40 12 82 10 132z" />
        <path d="M202 200c-20-22-44-20-60 2 22-6 40-4 58 6-22 0-36 12-40 34 14-16 28-24 44-26 2 14 10 24 24 30-6-12-8-22-8-32 14 2 24 10 32 24 4-22-6-36-28-40 16-8 32-8 48 0-12-20-34-24-54-6 2-18 12-30 28-36-24-4-40 10-44 34-6-20-20-30-42-30 18 8 30 20 42 40z" />
      </g>
      <path className="s-wall" d="M-10 312h740v60H-10z" />
      <path className="s-cap" d="M-10 304h740v12H-10z" />
    </g>
  );
}

type SceneProps = { plate?: string; covered?: boolean; label?: string };

/** The whole scene: sky, compound, road, gate house, and the taxi at the barrier. */
export function Scene({ plate = 'AKWAABA', covered, label }: SceneProps) {
  return (
    <svg className="scene" viewBox="0 0 720 480" preserveAspectRatio="xMidYMax slice" role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <rect className="s-sky" width="720" height="480" />
      <circle className="s-glow" cx="504" cy="170" r="58" />
      <circle className="s-sun" cx="504" cy="170" r="38" />
      <path className="s-cloud" d="M92 128c0-18 26-24 34-8 12-22 48-18 50 8 18-2 26 20 8 24H96c-18 0-20-22-4-24zM352 78c0-14 20-18 26-6 10-16 36-12 38 6 14-2 20 16 6 18h-66c-14 0-16-16-4-18z" />
      <Compound />
      <path className="s-ground" d="M-10 364h740v126H-10z" />
      <path className="s-road" d="M170 364h380l130 126H40z" />
      <path className="s-mark" d="M352 372h16l3 22h-22zM346 452h28l4 32h-36z" />
      {/* gate house */}
      <path className="s-roof" d="M560 210h142c5 0 8 5 6 9l-8 17H562l-8-17c-2-4 1-9 6-9z" />
      <path className="s-house" d="M570 236h122v158H570z" />
      <path className="s-window" d="M590 256h82v52h-82z" />
      <path className="s-sill" d="M582 308h98v9h-98z" />
      <g transform="translate(208 164) scale(1.25)"><Taxi plate={plate} covered={covered} /></g>
    </svg>
  );
}

/** Just the taxi, for smaller places. */
export function TaxiMark({ plate = 'AKWAABA', covered }: { plate?: string; covered?: boolean }) {
  return (
    <svg className="taxi-mark" viewBox="0 0 240 200" aria-hidden>
      <Taxi plate={plate} covered={covered} />
    </svg>
  );
}
