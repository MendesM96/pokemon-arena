// The SFX catalog: every sound is a small synth recipe built on the engine.
// Discipline: each recipe declares its own peak gains (nothing relies on raw volume),
// and a touch of random detune/offset per play so repeated hits never sound identical.

import type { MoveCategory, TypeName } from '@arena/shared';
import { audioDebug, envGain, expSweep, hasGesture, oneShot, throttled, tooBusy, type Voice } from './engine';

/** Standard one-shot wrapper: throttle by name, log for the e2e proof driver, build. */
const MOMENTAL = new Set(['battleStart', 'mega', 'faint', 'win', 'lose', 'sendOut']);
function shot(name: string, dur: number, throttleMs: number, build: (t0: number, v: Voice) => void) {
  if (throttled(name, throttleMs)) return;
  if (!MOMENTAL.has(name) && tooBusy()) return; // load valve: minor sounds yield their nodes
  audioDebug.log(name);
  oneShot('sfx', dur, build);
}

// ------------------------------------------------------------------ shared building blocks

/** Pitch-dropping sine "thump" — the backbone of physical impacts. */
function thump(v: Voice, t0: number, f0: number, f1: number, dur: number, peak: number, type: OscillatorType = 'sine') {
  const g = v.gain();
  envGain(g, t0, peak, 0.004, dur);
  const o = v.osc(type, f0, t0);
  expSweep(o.frequency, f0, f1, t0, dur);
  o.connect(g).connect(v.out);
}

/** Filtered noise burst with its own envelope. Pink (warm) noise for low content. */
function nz(
  v: Voice, t0: number, dur: number, peak: number,
  filter: { type: BiquadFilterType; from: number; to?: number; q?: number },
  attack = 0.004,
) {
  const g = v.gain();
  envGain(g, t0, peak, attack, dur);
  const f = v.filter(filter.type, filter.from, filter.q ?? 1);
  if (filter.to) expSweep(f.frequency, filter.from, filter.to, t0, dur);
  const pink = filter.type === 'lowpass' || filter.from < 700;
  const s = v.burst(pink, dur, t0);
  s.connect(f).connect(g).connect(v.out);
}

/** A tuned "bell": sine with fast decay + optional faint octave partial. */
function bell(v: Voice, t0: number, freq: number, dur: number, peak: number, octave = true) {
  const g = v.gain();
  envGain(g, t0, peak, 0.005, dur);
  const o = v.osc('sine', freq, t0);
  o.connect(g);
  const pieces: OscillatorNode[] = [o];
  if (octave) {
    const g2 = v.gain(1);
    envGain(g2, t0, peak * 0.25, 0.005, dur * 0.6);
    const o2 = v.osc('sine', freq * 2.01, t0);
    o2.connect(g2);
    g2.connect(v.out);
    pieces.push(o2);
  }
  g.connect(v.out);
  v.stopPiece(pieces, t0 + dur + 0.05);
}

/** Tremolo stage: a gain node whose level wobbles at `rate`. Insert into a chain. */
function trem(v: Voice, t0: number, rate: number, depth: number, base: number): GainNode {
  const g = v.gain(base);
  const lfo = v.osc('sine', rate, t0);
  const d = v.gain(depth);
  lfo.connect(d).connect(g.gain);
  return g;
}

// ------------------------------------------------------------------ UI + battle moments

export function click() {
  shot('click', 0.08, 40, (t0, v) => {
    // Soft "tick": a short sine with a pinch of bright noise. Much gentler than the old square.
    const g = v.gain();
    envGain(g, t0, 0.05, 0.002, 0.04);
    v.osc('sine', 1250 + Math.random() * 120, t0).connect(g).connect(v.out);
    const n = v.gain();
    envGain(n, t0, 0.012, 0.001, 0.02);
    v.burst(false, 0.02, t0).connect(v.filter('highpass', 3000)).connect(n);
    n.connect(v.out);
  });
}

export function notify() {
  shot('notify', 0.5, 200, (t0, v) => {
    // Two-note ding-dong.
    const horn = (t: number, f: number, peak: number) => {
      const g = v.gain();
      envGain(g, t, peak, 0.01, 0.3);
      v.osc('sine', f, t).connect(g);
      g.connect(v.out);
    };
    horn(t0, 880, 0.055);
    horn(t0 + 0.1, 1174.7, 0.06);
  });
}

/** Battle start: a short two-chord arena horn over an air swell. */
export function battleStart() {
  shot('battleStart', 1.4, 500, (t0, v) => {
    nz(v, t0, 1.0, 0.03, { type: 'bandpass', from: 350, to: 900, q: 0.6 }, 0.4);
    // Horn stab: detuned saw pairs through a lowpass. A major → D major.
    const stab = (t: number, freqs: number[], decay: number, peak: number) => {
      const f = v.filter('lowpass', 900, 0.7);
      const g = v.gain();
      envGain(g, t, peak, 0.03, decay);
      f.connect(g).connect(v.out);
      const oscs: OscillatorNode[] = [];
      for (const fq of freqs) {
        // One saw per note, a few cents off pitch (keeps the transient lean).
        const og = v.gain(peak / freqs.length);
        oscs.push(v.osc('sawtooth', fq * Math.pow(2, (Math.random() * 8 - 4) / 1200), t));
        oscs[oscs.length - 1].connect(og).connect(f);
      }
      // The stab ends with its envelope: don't hold the oscillators for the whole sting.
      v.stopPiece(oscs, t + decay + 0.12);
    };
    stab(t0 + 0.05, [220, 277.2, 329.6], 0.3, 0.07);
    stab(t0 + 0.45, [293.7, 370, 440], 0.6, 0.075);
  });
}

/** Turn start: a breath-quiet tick so battle rhythm is felt, not heard. */
export function turnTick() {
  shot('turnTick', 0.06, 300, (t0, v) => {
    const g = v.gain();
    envGain(g, t0, 0.012, 0.001, 0.035);
    v.osc('sine', 1900, t0).connect(g).connect(v.out);
  });
}

/** Creature sent v.out (switch-in): ball-pop + whoosh. */
export function sendOut() {
  shot('sendOut', 0.45, 120, (t0, v) => {
    thump(v, t0, 320, 90, 0.1, 0.09);
    nz(v, t0 + 0.03, 0.25, 0.05, { type: 'bandpass', from: 500, to: 2400, q: 1.2 }, 0.03);
  });
}

/** Screen change (lobby ↔ teams ↔ editor ↔ battle): a tiny up-glide, only after a gesture. */
export function nav() {
  if (!hasGesture()) return; // never synthesize on initial page load
  shot('nav', 0.15, 120, (t0, v) => {
    const g = v.gain();
    envGain(g, t0, 0.03, 0.008, 0.1);
    const o = v.osc('sine', 340, t0);
    expSweep(o.frequency, 340, 560, t0, 0.12);
    o.connect(g).connect(v.out);
  });
}

/** A small success confirmation: ascending two-note, for saves and creations. */
export function saved() {
  shot('saved', 0.4, 200, (t0, v) => {
    const note = (t: number, f: number, peak: number) => {
      const g = v.gain();
      envGain(g, t, peak, 0.01, 0.22);
      v.osc('sine', f, t).connect(g);
      g.connect(v.out);
    };
    note(t0, 659.3, 0.05);
    note(t0 + 0.09, 987.8, 0.055);
  });
}

/** Mega arm toggle in the DOM controls: a small charging chirp. */
export function megaArm() {
  shot('megaArm', 0.3, 80, (t0, v) => {
    const g = v.gain();
    envGain(g, t0, 0.045, 0.01, 0.24);
    const o = v.osc('triangle', 420, t0);
    expSweep(o.frequency, 420, 980, t0, 0.26);
    o.connect(g).connect(v.out);
  });
}

/** Mega Evolve moment: riser + big impact + sparkle. */
export function mega() {
  shot('mega', 1.7, 500, (t0, v) => {
    // Riser: noise sweeping up + a rising saw.
    nz(v, t0, 0.75, 0.06, { type: 'highpass', from: 300, to: 5000 }, 0.35);
    const g = v.gain();
    envGain(g, t0, 0.05, 0.4, 0.35);
    const o = v.osc('sawtooth', 110, t0);
    expSweep(o.frequency, 110, 880, t0, 0.75);
    o.connect(v.filter('lowpass', 1400)).connect(g).connect(v.out);
    // Impact at the top of the riser.
    const t1 = t0 + 0.78;
    thump(v, t1, 200, 48, 0.35, 0.16);
    nz(v, t1, 0.3, 0.09, { type: 'bandpass', from: 2500, q: 0.8 });
    // Sparkle: a quick bell run (plain sines — keep the node count low).
    [1046, 1318, 1568].forEach((f, i) => bell(v, t1 + 0.04 + i * 0.06, f, 0.5, 0.04, false));
  });
}

// ------------------------------------------------------------------ move hits

/** Base impact by move category; `damp` scales it down for resisted hits. */
function impact(v: Voice, t0: number, category: MoveCategory, damp: number) {
  if (category === 'physical') {
    thump(v, t0, 165 + Math.random() * 25, 52, 0.2, 0.15 * damp);
    nz(v, t0, 0.09, 0.09 * damp, { type: 'bandpass', from: 700 + Math.random() * 300, q: 1 });
  } else if (category === 'special') {
    const g = v.gain();
    envGain(g, t0, 0.08 * damp, 0.006, 0.22);
    const o = v.osc('sawtooth', 700 - Math.random() * 60, t0);
    expSweep(o.frequency, 700, 190, t0, 0.24);
    o.connect(v.filter('lowpass', 950)).connect(g).connect(v.out);
    nz(v, t0, 0.16, 0.05 * damp, { type: 'highpass', from: 1800 });
  } else {
    // A status move reaching its target: a soft whisp.
    const g = v.gain();
    envGain(g, t0, 0.05 * damp, 0.02, 0.2);
    const o = v.osc('triangle', 520, t0);
    expSweep(o.frequency, 520, 300, t0, 0.22);
    o.connect(g).connect(v.out);
  }
}

/** Type-flavor layer played on top of the base impact. */
function flavor(v: Voice, t0: number, type: TypeName, damp: number) {
  switch (type) {
    case 'Fire': {
      // Filtered crackle + a low roar.
      nz(v, t0, 0.32, 0.075 * damp, { type: 'bandpass', from: 1600, q: 0.9 }, 0.02);
      const g = v.gain();
      envGain(g, t0, 0.06 * damp, 0.01, 0.3);
      const o = v.osc('sawtooth', 95, t0);
      expSweep(o.frequency, 95, 55, t0, 0.3);
      o.connect(v.filter('lowpass', 320)).connect(g).connect(v.out);
      break;
    }
    case 'Water': {
      // Bubbly: rising blips + a splashy lowpass sweep.
      [460, 620].forEach((f, i) => {
        const t = t0 + i * 0.04;
        const g = v.gain();
        envGain(g, t, 0.055 * damp, 0.004, 0.09);
        const o = v.osc('sine', f, t);
        expSweep(o.frequency, f, f * 2, t, 0.09);
        o.connect(g).connect(v.out);
      });
      nz(v, t0, 0.22, 0.05 * damp, { type: 'lowpass', from: 1200, to: 300 }, 0.02);
      break;
    }
    case 'Electric': {
      // Buzz: an AM'd square + a high zap.
      const g = v.gain();
      envGain(g, t0, 0.055 * damp, 0.004, 0.17);
      v.osc('square', 115, t0).connect(g);
      g.connect(trem(v, t0, 34, 0.45, 0.55)).connect(v.out);
      nz(v, t0, 0.06, 0.05 * damp, { type: 'highpass', from: 3400 });
      break;
    }
    case 'Grass': {
      // Soft swish: bandpass noise sweeping up.
      nz(v, t0, 0.26, 0.06 * damp, { type: 'bandpass', from: 900, to: 2600, q: 1.4 }, 0.03);
      break;
    }
    case 'Ice': {
      // Glassy shatter.
      nz(v, t0, 0.14, 0.045 * damp, { type: 'highpass', from: 2600 });
      [1860, 2350, 3140].forEach((f, i) => bell(v, t0 + i * 0.04, f, 0.3, 0.035 * damp));
      break;
    }
    case 'Fighting': {
      // Double punch.
      thump(v, t0, 150, 60, 0.12, 0.11 * damp);
      thump(v, t0 + 0.07, 130, 55, 0.14, 0.1 * damp);
      nz(v, t0, 0.05, 0.05 * damp, { type: 'bandpass', from: 900, q: 1 });
      break;
    }
    case 'Poison': {
      // Acid wobble.
      const g = v.gain();
      envGain(g, t0, 0.05 * damp, 0.01, 0.28);
      const o = v.osc('triangle', 310, t0);
      expSweep(o.frequency, 310, 140, t0, 0.28);
      o.connect(g).connect(trem(v, t0, 9, 0.4, 0.6)).connect(v.out);
      nz(v, t0, 0.15, 0.03 * damp, { type: 'bandpass', from: 500, to: 1100, q: 2 });
      break;
    }
    case 'Ground': {
      // Rumble.
      nz(v, t0, 0.38, 0.09 * damp, { type: 'lowpass', from: 160 }, 0.02);
      thump(v, t0, 110, 40, 0.3, 0.11 * damp);
      break;
    }
    case 'Flying': {
      // Airy whoosh up.
      nz(v, t0, 0.24, 0.055 * damp, { type: 'bandpass', from: 700, to: 3200, q: 2.5 }, 0.03);
      break;
    }
    case 'Psychic': {
      // Shimmer: two detuned glisses up.
      [660, 664].forEach((f, i) => {
        const g = v.gain();
        envGain(g, t0 + i * 0.02, 0.042 * damp, 0.03, 0.32);
        const o = v.osc('sine', f, t0);
        expSweep(o.frequency, f, f * 1.8, t0, 0.35);
        o.connect(g).connect(v.out);
      });
      break;
    }
    case 'Bug': {
      // Rattle: noise band tremoring fast.
      const g = v.gain();
      envGain(g, t0, 0.05 * damp, 0.004, 0.15);
      v.burst(false, 0.16, t0).connect(v.filter('bandpass', 1100, 2)).connect(g);
      g.connect(trem(v, t0, 48, 0.5, 0.5)).connect(v.out);
      break;
    }
    case 'Rock': {
      // Crunch + stone clack.
      nz(v, t0, 0.2, 0.08 * damp, { type: 'lowpass', from: 520 }, 0.005);
      thump(v, t0, 210, 80, 0.08, 0.07 * damp, 'square');
      break;
    }
    case 'Ghost': {
      // Thud + reverse swell (noise that swells IN).
      thump(v, t0, 130, 45, 0.22, 0.09 * damp);
      nz(v, t0, 0.35, 0.045 * damp, { type: 'bandpass', from: 400, to: 900, q: 3 }, 0.3);
      break;
    }
    case 'Dragon': {
      // Roar: detuned saws growling down.
      const g = v.gain();
      envGain(g, t0, 0.07 * damp, 0.01, 0.3);
      const f = v.filter('lowpass', 420, 1.2);
      f.connect(g).connect(v.out);
      for (const det of [1, 1.011]) {
        const o = v.osc('sawtooth', 130 * det, t0);
        expSweep(o.frequency, 130 * det, 62 * det, t0, 0.32);
        o.connect(f);
      }
      nz(v, t0, 0.2, 0.04 * damp, { type: 'bandpass', from: 300, q: 1.5 });
      break;
    }
    case 'Dark': {
      // Low thud + dark sweep down.
      thump(v, t0, 120, 42, 0.24, 0.1 * damp);
      const g = v.gain();
      envGain(g, t0, 0.045 * damp, 0.015, 0.3);
      const o = v.osc('sawtooth', 320, t0);
      expSweep(o.frequency, 320, 88, t0, 0.32);
      o.connect(v.filter('lowpass', 600)).connect(g).connect(v.out);
      break;
    }
    case 'Steel': {
      // Metallic clank: inharmonic partials.
      [830, 1245].forEach((f, i) => {
        const g = v.gain();
        envGain(g, t0 + i * 0.008, 0.05 * damp, 0.002, 0.16);
        v.osc('square', f, t0).connect(v.filter('bandpass', f, 6)).connect(g);
        g.connect(v.out);
      });
      nz(v, t0, 0.08, 0.05 * damp, { type: 'highpass', from: 2200 });
      break;
    }
    case 'Fairy': {
      // Sparkle bells, falling.
      [1568, 1318, 1046].forEach((f, i) => bell(v, t0 + i * 0.05, f, 0.4, 0.038 * damp));
      break;
    }
    case 'Normal':
    default:
      break; // plain impact only
  }
}

/**
 * Type-flavored attack hit — plays where the old hit/superHit/weakHit trio lived.
 * `eff` is the damage-event effectiveness (>1 super, <1 resisted); `crit` adds a snap.
 */
export function moveHit(type: TypeName, category: MoveCategory, eff: number, crit: boolean) {
  const key = `hit:${type}${eff > 1 ? '+' : eff < 1 ? '-' : ''}`;
  if (throttled(key, 25)) return;
  audioDebug.log(`moveHit:${type}/${category}${eff > 1 ? ':super' : eff < 1 ? ':resist' : ''}${crit ? ':crit' : ''}`);
  oneShot('sfx', 0.9, (t0, v) => {
    // Resisted hits read duller: everything scaled down; super hits sparkle.
    const damp = eff < 1 ? 0.72 : 1;
    impact(v, t0, category, damp);
    flavor(v, t0, type, damp);
    if (eff > 1) {
      // Bright "super effective" sparkle on top, unmistakable but short.
      bell(v, t0 + 0.03, 1046 + Math.random() * 40, 0.35, 0.05, false);
    } else if (eff < 1) {
      // A dull "pff" so a resisted hit clearly reads as weaker.
      nz(v, t0 + 0.02, 0.1, 0.035, { type: 'lowpass', from: 400, to: 180 });
    }
    if (crit) {
      // Sharp snap.
      nz(v, t0 + 0.015, 0.045, 0.07, { type: 'highpass', from: 3800 });
    }
  });
}

/** Non-move damage (burn, poison, weather...): a quiet chip so pain is felt without drama. */
export function chip() {
  shot('chip', 0.15, 90, (t0, v) => {
    thump(v, t0, 130, 60, 0.1, 0.05);
  });
}

// ------------------------------------------------------------------ state changes

export function heal() {
  shot('heal', 0.7, 150, (t0, v) => {
    // Rising major triad + a soft shimmer (one oscillator per note: lean on nodes).
    [523.3, 659.3, 784].forEach((f, i) => {
      const t = t0 + i * 0.09;
      const g = v.gain();
      envGain(g, t, 0.055, 0.02, 0.32);
      v.osc('sine', f, t).connect(g);
      g.connect(v.out);
    });
    nz(v, t0 + 0.05, 0.4, 0.012, { type: 'highpass', from: 5000 }, 0.15);
  });
}

export function status() {
  shot('status', 0.45, 150, (t0, v) => {
    // Two detuned triangles wobbling down: "something is wrong".
    for (const det of [0, 14]) {
      const g = v.gain();
      envGain(g, t0, 0.04, 0.015, 0.36);
      const o = v.osc('triangle', 330 + det, t0);
      expSweep(o.frequency, 330 + det, 190 + det, t0, 0.38);
      o.connect(g).connect(v.out);
    }
  });
}

export function faint() {
  shot('faint', 1.0, 200, (t0, v) => {
    // Descending slide...
    const g = v.gain();
    envGain(g, t0, 0.07, 0.01, 0.62);
    const o = v.osc('triangle', 420, t0);
    expSweep(o.frequency, 420, 65, t0, 0.7);
    o.connect(g).connect(v.out);
    // ...into a noise wash fading with it, and a final low thump.
    nz(v, t0 + 0.15, 0.55, 0.035, { type: 'lowpass', from: 900, to: 150 }, 0.2);
    thump(v, t0 + 0.62, 90, 40, 0.25, 0.08);
  });
}

export function boost() {
  shot('boost', 0.4, 60, (t0, v) => {
    const g = v.gain();
    envGain(g, t0, 0.045, 0.01, 0.3);
    const o = v.osc('sawtooth', 320, t0);
    expSweep(o.frequency, 320, 940, t0, 0.32);
    o.connect(v.filter('lowpass', 1600)).connect(g).connect(v.out);
  });
}

export function drop() {
  shot('drop', 0.4, 60, (t0, v) => {
    const g = v.gain();
    envGain(g, t0, 0.045, 0.01, 0.3);
    const o = v.osc('sawtooth', 780, t0);
    expSweep(o.frequency, 780, 240, t0, 0.32);
    o.connect(v.filter('lowpass', 1200)).connect(g).connect(v.out);
  });
}

// ------------------------------------------------------------------ endings

/** Victory: an intentional I–IV–V–I fanfare with a cymbal-ish wash. */
export function win() {
  shot('win', 2.3, 800, (t0, v) => {
    nz(v, t0, 0.5, 0.03, { type: 'highpass', from: 5000 }, 0.01);
    const stab = (t: number, freqs: number[], decay: number, peak: number) => {
      const f = v.filter('lowpass', 2400, 0.7);
      const g = v.gain();
      envGain(g, t, peak, 0.012, decay);
      f.connect(g).connect(v.out);
      const oscs: OscillatorNode[] = [];
      for (const fq of freqs) {
        const og = v.gain(peak * 0.4);
        oscs.push(v.osc('square', fq, t));
        oscs[oscs.length - 1].connect(og).connect(f);
      }
      // Stabs are short: release their oscillators on time, not at the end of the jingle.
      v.stopPiece(oscs, t + decay + 0.12);
    };
    // C – F – G – C (high, held)
    stab(t0, [523.3, 659.3, 784], 0.16, 0.05);
    stab(t0 + 0.22, [523.3, 698.5, 880], 0.16, 0.05);
    stab(t0 + 0.44, [587.3, 784, 987.8], 0.16, 0.055);
    stab(t0 + 0.66, [1046.5, 784, 659.3], 1.1, 0.06);
    [1318.5, 1568, 2093].forEach((f, i) => bell(v, t0 + 0.72 + i * 0.09, f, 0.8, 0.03, false));
  });
}

/** Defeat: a slow descending minor phrase with a sighing slide. */
export function lose() {
  shot('lose', 2.7, 800, (t0, v) => {
    const pad = (t: number, freqs: number[], decay: number, peak: number) => {
      for (const fq of freqs) {
        const g = v.gain();
        envGain(g, t, peak, 0.05, decay);
        v.osc('triangle', fq, t).connect(v.filter('lowpass', 900)).connect(g);
        g.connect(v.out);
      }
    };
    pad(t0, [440, 523.3], 0.4, 0.04);       // A4 C5
    pad(t0 + 0.5, [392, 466.2], 0.4, 0.04); // G4 Bb4
    pad(t0 + 1.0, [329.6, 392], 0.7, 0.04); // E4 G4
    // Sighing slide down at the end.
    const g = v.gain();
    envGain(g, t0 + 1.6, 0.045, 0.03, 0.75);
    const o = v.osc('sine', 330, t0 + 1.6);
    expSweep(o.frequency, 330, 138, t0 + 1.6, 0.8);
    o.connect(g).connect(v.out);
  });
}
