let audio: AudioContext | undefined;

/** Browsers allow sound only after a click; call this from one. */
export function wakeSound() {
  audio ??= new AudioContext();
  if (audio.state === 'suspended') void audio.resume();
}

function note(frequency: number, at: number, length: number, volume: number) {
  if (!audio) return;
  const [osc, gain] = [audio.createOscillator(), audio.createGain()];
  osc.frequency.value = frequency;
  gain.gain.setValueAtTime(0, at);
  gain.gain.linearRampToValueAtTime(volume, at + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
  osc.connect(gain).connect(audio.destination);
  osc.start(at);
  osc.stop(at + length);
}

/** One soft note for a written entry; three insistent ones for a blocked plate. */
export function chime(kind: 'entry' | 'blocked') {
  if (audio?.state !== 'running') return;
  const t = audio.currentTime;
  if (kind === 'entry') note(660, t, 0.18, 0.12);
  else [0, 0.22, 0.44].forEach((d) => note(880, t + d, 0.18, 0.35));
}
