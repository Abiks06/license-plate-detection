import type { Ground, Picture } from './types';

/** The plate's background colour, which in Ghana says what the vehicle is for. */
export function groundOf({ width, height, data }: Picture): Ground {
  // Characters are thin and dark; the background is what most of the plate's pixels agree on.
  const votes: Record<Ground, number> = { white: 0, yellow: 0, red: 0, blue: 0, green: 0 };
  let counted = 0;
  for (let y = Math.round(height * 0.12); y < height * 0.88; y += 2) {
    for (let x = Math.round(width * 0.05); x < width * 0.85; x += 2) {
      const p = (y * width + x) * 4;
      const [r, g, b] = [data[p], data[p + 1], data[p + 2]];
      const max = Math.max(r, g, b), min = Math.min(r, g, b);
      if (max < 50) continue;
      counted++;
      const s = (max - min) / max;
      if (s < 0.38) {
        votes.white++;
        continue;
      }
      const d = max - min;
      const hue = 60 * (max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4);
      if (hue >= 24 && hue < 72) votes.yellow++;
      else if (hue < 16 || hue >= 340) votes.red++;
      else if (hue >= 195 && hue < 260) votes.blue++;
      else if (hue >= 90 && hue < 170) votes.green++;
    }
  }
  const [ground, n] = (Object.entries(votes) as [Ground, number][]).reduce((a, b) => (b[1] > a[1] ? b : a));
  return n > counted * 0.45 ? ground : 'white';
}

export const GROUND_MEANS: Record<Ground, string> = {
  white: 'Private',
  yellow: 'Commercial',
  red: 'Diplomatic',
  blue: 'Motorcycle',
  green: 'Government',
};
