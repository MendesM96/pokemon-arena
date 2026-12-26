// Original sound effects synthesized at runtime (no audio files).
let ctx: AudioContext | null = null;
let muted = localStorage.getItem('arena.muted') === '1';

export function isMuted() {
  return muted;
}
export function setMuted(m: boolean) {
  muted = m;
  localStorage.setItem('arena.muted', m ? '1' : '0');
}

function ac(): AudioContext | null {
  if (muted) return null;
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

function tone(freq: number, dur: number, type: OscillatorType = 'square', vol = 0.06, slideTo?: number) {
  const a = ac();
  if (!a) return;
  const o = a.createOscillator();
  const g = a.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, a.currentTime);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, a.currentTime + dur);
  g.gain.setValueAtTime(vol, a.currentTime);
  g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + dur);
  o.connect(g).connect(a.destination);
  o.start();
  o.stop(a.currentTime + dur);
}

function noise(dur: number, vol = 0.08) {
  const a = ac();
  if (!a) return;
  const buf = a.createBuffer(1, Math.floor(a.sampleRate * dur), a.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
  const s = a.createBufferSource();
  const g = a.createGain();
  g.gain.value = vol;
  s.buffer = buf;
  s.connect(g).connect(a.destination);
  s.start();
}

export const sfx = {
  click: () => tone(660, 0.05, 'square', 0.03),
  hit: () => noise(0.15),
  superHit: () => (noise(0.2, 0.1), tone(220, 0.2, 'sawtooth', 0.04, 110)),
  weakHit: () => noise(0.08, 0.05),
  heal: () => tone(440, 0.25, 'sine', 0.06, 880),
  status: () => tone(300, 0.2, 'triangle', 0.06, 200),
  faint: () => tone(500, 0.6, 'triangle', 0.07, 80),
  boost: () => tone(520, 0.15, 'square', 0.03, 780),
  drop: () => tone(520, 0.15, 'square', 0.03, 330),
  win: () => [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => tone(f, 0.18, 'square', 0.05), i * 130)),
  lose: () => [392, 330, 262].forEach((f, i) => setTimeout(() => tone(f, 0.25, 'triangle', 0.05), i * 180)),
  notify: () => (tone(880, 0.08, 'sine', 0.06), setTimeout(() => tone(1175, 0.12, 'sine', 0.06), 90)),
};
