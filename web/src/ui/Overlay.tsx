import type { Quad, Reading } from '../engine/types';

export type Mark = { key: string | number; quad: Quad; reading: Reading; settled?: boolean };

/** Outlines plates along their true corners. Shares the picture's coordinate system, so it needs no measuring. */
export function Overlay({ width, height, marks, fill }: { width: number; height: number; marks: Mark[]; fill?: boolean }) {
  const unit = Math.max(width, height) / 85;
  return (
    <svg className="overlay" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio={fill ? 'xMidYMid slice' : undefined} aria-hidden>
      {marks.map(({ key, quad, reading, settled }) => {
        const top = Math.min(...quad.map((p) => p.y)), bottom = Math.max(...quad.map((p) => p.y));
        const middle = quad.reduce((s, p) => s + p.x, 0) / 4;
        const w = (reading.text.length * 1.75 + 2) * unit, h = 4.4 * unit;
        const above = top - h - unit > 0;
        const y = above ? top - h - unit : Math.min(height - h, bottom + unit);
        const x = Math.min(width - w, Math.max(0, middle - w / 2));
        return (
          <g key={key} className={settled ? 'mark settled' : 'mark'}>
            <polygon points={quad.map((p) => `${p.x},${p.y}`).join(' ')} strokeWidth={unit * 0.36} />
            {reading.text && (
              <>
                <rect x={x} y={y} width={w} height={h} rx={unit * 0.55} />
                <text x={x + w / 2} y={y + h * 0.73} fontSize={unit * 3.2} textAnchor="middle">{reading.text}</text>
              </>
            )}
          </g>
        );
      })}
    </svg>
  );
}
