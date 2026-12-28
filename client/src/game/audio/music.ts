// Optional light music bed: a quiet, loopable four-chord synth progression, battle-only.
// A lookahead scheduler (400ms tick, ~1.5s ahead) lays down pad chords; everything else
// (envelopes, releases) lives in the audio graph. Opt out with localStorage arena.music=0.

import { audioDebug, context, voiceAt, type Voice } from './engine';

const STEP = 2.5;    // seconds per chord
const LOOKAHEAD = 1.5;

/** Chords as frequency lists, kept low and open so they read as a bed, not a melody. */
const CHORDS: number[][] = [
  [110, 164.8, 220, 261.6],  // A2 E3 A3 C4 (Am)
  [87.3, 130.8, 174.6, 220], // F2 C3 F3 A3 (F)
  [130.8, 196.0, 261.6, 329.6], // C3 G3 C4 E4 (C)
  [98.0, 146.8, 196.0, 246.9],  // G2 D3 G3 B3 (G)
];

export class MusicBed {
  private timer: number | null = null;
  private nextAt = 0;
  private idx = 0;
  playing = false;

  start() {
    if (this.playing || localStorage.getItem('arena.music') === '0') return;
    const a = context();
    if (!a) return; // muted; the scene calls start() again after unmute
    this.playing = true;
    audioDebug.log('music:on');
    this.nextAt = a.currentTime + 0.3;
    this.timer = window.setInterval(() => this.tick(), 400);
    this.tick();
  }

  stop() {
    if (!this.playing) return;
    this.playing = false;
    audioDebug.log('music:off');
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = null;
  }

  private tick() {
    const a = context();
    if (!a) return this.stop();
    while (this.nextAt < a.currentTime + LOOKAHEAD) {
      this.chord(CHORDS[this.idx % CHORDS.length], this.nextAt, STEP);
      this.idx++;
      this.nextAt += STEP;
    }
  }

  /** One pad chord: a soft triangle per note through a shared lowpass, slow release. */
  private chord(freqs: number[], t0: number, dur: number) {
    const at = voiceAt('music');
    if (!at) return;
    const v: Voice = at.v;
    const lp = v.filter('lowpass', 720, 0.6);
    const g = v.gain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(0.02, t0 + 0.9);
    g.gain.setValueAtTime(0.02, t0 + dur - 0.5);
    g.gain.linearRampToValueAtTime(0.0001, t0 + dur + 0.1);
    lp.connect(g).connect(v.out);
    const oscs: OscillatorNode[] = [];
    for (const f of freqs) {
      // One triangle per note, a couple of cents off pitch for warmth (keeps nodes lean).
      const o = v.osc('triangle', f * Math.pow(2, (Math.random() * 6 - 3) / 1200), t0);
      o.connect(lp);
      oscs.push(o);
    }
    v.stopPiece(oscs, t0 + dur - 0.02); // release tail is near-silence by then; keeps chords from stacking
  }
}
