// Low-HP tension: a gentle looped heartbeat under 25% HP, driven by the scene's state.
// The heartbeat is a single pre-rendered buffer loop (zero per-frame JS), faded in/out.

import { audioDebug, context, loopVoice, onUnlocked, type Voice } from './engine';

let voice: Voice | null = null;
let playing = false;
let lockedRetry = false;

/** Renders the two-thump heartbeat once: soft kick at 0.05s, softer echo at 0.45s. */
function renderHeartbeat(a: AudioContext): AudioBuffer {
  const sr = a.sampleRate;
  const len = Math.floor(sr * 1.9);
  const buf = a.createBuffer(1, len, sr);
  const d = buf.getChannelData(0);
  const thump = (at: number, freq: number, amp: number) => {
    const start = Math.floor(at * sr);
    const dur = Math.floor(sr * 0.3);
    for (let i = 0; i < dur && start + i < len; i++) {
      const t = i / sr;
      const env = Math.exp(-t * 22);
      d[start + i] += Math.sin(2 * Math.PI * freq * t) * env * amp;
    }
  };
  thump(0.05, 62, 0.5);
  thump(0.45, 56, 0.3);
  return buf;
}

let buf: AudioBuffer | null = null;

/** Scene-driven: called with the lowest HP fraction among my standing creatures. */
export function setLowHp(active: boolean) {
  if (active === playing) return;
  playing = active;
  audioDebug.log(`lowHp:${active ? 'on' : 'off'}`);
  if (!active) {
    if (voice) {
      const v = voice;
      voice = null;
      const t = v.a.currentTime;
      v.out.gain.cancelScheduledValues(t);
      v.out.gain.setValueAtTime(v.out.gain.value, t);
      v.out.gain.linearRampToValueAtTime(0, t + 0.8);
      v.stopAt(t + 0.9);
    }
    return;
  }
  const a = context();
  if (!a) return;
  if (a.state !== 'running') {
    if (!lockedRetry) {
      lockedRetry = true;
      onUnlocked(() => {
        lockedRetry = false;
        if (playing && !voice) {
          playing = false;
          setLowHp(true);
        }
      });
    }
    return;
  }
  buf ??= renderHeartbeat(a);
  const loop = loopVoice('tension');
  if (!loop) return;
  const s = loop.a.createBufferSource();
  s.buffer = buf;
  s.loop = true;
  s.connect(loop.v.out);
  s.start();
  loop.v.own(s);
  voice = loop.v;
  const t = loop.a.currentTime;
  loop.v.out.gain.setValueAtTime(0, t);
  loop.v.out.gain.linearRampToValueAtTime(0.05, t + 0.7);
}
