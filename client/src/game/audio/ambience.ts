// Weather & terrain ambience: soft looping layers built entirely from noise buffers,
// filters and slow LFOs — no per-frame JS, no timers. Layers cross-fade on change.

import type { TerrainName, WeatherName } from '@arena/shared';
import { audioDebug, context, loopVoice, onUnlocked, type Voice } from './engine';

const FADE = 1.6; // seconds, gentle enough to sit under SFX

/** Ramps a fresh loop (out gain starts at 0) up to `level`. */
function fadeIn(v: Voice, level: number) {
  const t = v.a.currentTime;
  v.out.gain.setValueAtTime(0, t);
  v.out.gain.linearRampToValueAtTime(level, t + FADE);
}

/** Fades a running loop out and schedules its stop. */
function fadeOut(v: Voice) {
  const a = v.a;
  const out = v.out;
  out.gain.cancelScheduledValues(a.currentTime);
  out.gain.setValueAtTime(out.gain.value, a.currentTime);
  out.gain.linearRampToValueAtTime(0, a.currentTime + FADE);
  v.stopAt(a.currentTime + FADE + 0.1);
}

// ------------------------------------------------------------------ layer recipes

function rainLayer(v: Voice) {
  const a = v.a;
  const t = a.currentTime;
  // Steady rain body: pink noise through a slowly wandering bandpass.
  const bp = v.filter('bandpass', 900, 0.4);
  v.noise(true, t, true).connect(bp).connect(v.out);
  v.osc('sine', 0.13, t).connect(v.gain(300)).connect(bp.frequency);
  // Fine patter on top: bright hiss, quiet.
  const hp = v.filter('highpass', 3200);
  v.noise(false, t, true).connect(hp).connect(v.out);
}

function heatwaveLayer(v: Voice) {
  const a = v.a;
  const t = a.currentTime;
  // Heat-haze air: warm low noise + a faint shimmering interval.
  const lp = v.filter('lowpass', 480);
  v.noise(true, t, true).connect(lp).connect(v.out);
  const tr = v.gain(1);
  v.osc('sine', 0.25, t).connect(v.gain(0.5)).connect(tr.gain);
  for (const f of [900, 907]) {
    const g = v.gain(0.5);
    v.osc('sine', f, t).connect(g).connect(tr);
  }
  tr.connect(v.gain(0.2)).connect(v.out);
}

function duststormLayer(v: Voice) {
  const a = v.a;
  const t = a.currentTime;
  // Wind gusts: bandpass whose center wanders slowly.
  const bp = v.filter('bandpass', 550, 0.8);
  v.noise(true, t, true).connect(bp).connect(v.out);
  v.osc('sine', 0.11, t).connect(v.gain(260)).connect(bp.frequency);
}

function frostfallLayer(v: Voice) {
  const a = v.a;
  const t = a.currentTime;
  // Snow: a bright hiss veil over a very low hush.
  const hp = v.filter('highpass', 5000);
  v.noise(false, t, true).connect(hp).connect(v.out);
  const lp = v.filter('lowpass', 220);
  v.noise(true, t, true).connect(lp).connect(v.out);
}

function deepnightLayer(v: Voice) {
  const a = v.a;
  const t = a.currentTime;
  // Crickets (a high tone chopped fast) over a very low hush.
  const chirp = v.gain(0.06);
  v.osc('square', 11, t).connect(v.gain(0.06)).connect(chirp.gain);
  v.osc('sine', 4300, t).connect(chirp).connect(v.out);
  const lp = v.filter('lowpass', 180);
  v.noise(true, t, true).connect(lp).connect(v.out);
}

function fogLayer(v: Voice) {
  const a = v.a;
  const t = a.currentTime;
  // A slow, hollow moan with a faint wandering wind.
  const tr = v.gain(0.5);
  v.osc('sine', 0.08, t).connect(v.gain(0.4)).connect(tr.gain);
  for (const f of [147, 156]) v.osc('sine', f, t).connect(v.gain(0.3)).connect(tr);
  tr.connect(v.out);
  const bp = v.filter('bandpass', 420, 2);
  v.noise(true, t, true).connect(bp).connect(v.out);
  v.osc('sine', 0.07, t).connect(v.gain(180)).connect(bp.frequency);
}

const WEATHER_LAYERS: Record<WeatherName, (v: Voice) => void> = {
  deepnight: deepnightLayer,
  fog: fogLayer,
  downpour: rainLayer,
  heatwave: heatwaveLayer,
  duststorm: duststormLayer,
  frostfall: frostfallLayer,
};

function electricLayer(v: Voice) {
  const a = v.a;
  const t = a.currentTime;
  // Subtle electrical hum: two low saws through a soft lowpass.
  const lp = v.filter('lowpass', 320);
  lp.connect(v.out);
  for (const [f, lvl] of [[100, 0.6], [150, 0.3]] as const) {
    const g = v.gain(lvl);
    v.osc('sawtooth', f, t).connect(g).connect(lp);
  }
}

function grassyLayer(v: Voice) {
  const a = v.a;
  const t = a.currentTime;
  // Leaves in a light breeze.
  const bp = v.filter('bandpass', 340, 1);
  v.noise(true, t, true).connect(bp).connect(v.out);
  v.osc('sine', 0.09, t).connect(v.gain(90)).connect(bp.frequency);
}

function mistyLayer(v: Voice) {
  const a = v.a;
  const t = a.currentTime;
  // Hollow fog pad: two close sines with a slow tremolo.
  const lp = v.filter('lowpass', 700);
  const tr = v.gain(1);
  v.osc('sine', 0.2, t).connect(v.gain(0.4)).connect(tr.gain);
  for (const f of [220, 331]) {
    const g = v.gain(0.5);
    v.osc('sine', f, t).connect(g).connect(tr);
  }
  tr.connect(lp).connect(v.out);
}

function psychicLayer(v: Voice) {
  const a = v.a;
  const t = a.currentTime;
  // Otherworldly ring: two barely-detuned high sines, slow tremolo.
  const tr = v.gain(1);
  v.osc('sine', 0.15, t).connect(v.gain(0.5)).connect(tr.gain);
  for (const f of [880, 884]) {
    const g = v.gain(0.5);
    v.osc('sine', f, t).connect(g).connect(tr);
  }
  tr.connect(v.out);
}

const TERRAIN_LAYERS: Record<TerrainName, (v: Voice) => void> = {
  electric: electricLayer,
  grassy: grassyLayer,
  misty: mistyLayer,
  psychic: psychicLayer,
};

// Master level per layer so every ambience sits low under SFX.
const LEVEL = { weather: 0.05, terrain: 0.035 };

// ------------------------------------------------------------------ the manager

type Key = 'weather' | 'terrain';

export class Ambience {
  private want: { weather: WeatherName | null; terrain: TerrainName | null } = { weather: null, terrain: null };
  private live: Partial<Record<Key, { v: Voice; name: string }>> = {};
  private lockedRetry = false;

  /** Called by the scene whenever weather/terrain state is known. */
  set(weather: WeatherName | null, terrain: TerrainName | null) {
    const changed = weather !== this.want.weather || terrain !== this.want.terrain;
    this.want = { weather, terrain };
    if (changed) this.apply();
  }

  stopAll() {
    this.set(null, null);
  }

  /** Re-evaluates the current wish (after an unmute, the context may now exist). */
  reapply() {
    this.apply();
  }

  private apply() {
    const a = context();
    if (!a) {
      // Muted (or no context): drop everything; the next `set` re-applies after unmute.
      for (const k of Object.keys(this.live) as Key[]) this.drop(k);
      return;
    }
    if (a.state !== 'running') {
      // Autoplay lock: remember the wish and retry when the first gesture unlocks audio.
      if (!this.lockedRetry) {
        this.lockedRetry = true;
        onUnlocked(() => {
          this.lockedRetry = false;
          this.apply();
        });
      }
      return;
    }
    this.applyKey('weather', this.want.weather, WEATHER_LAYERS, LEVEL.weather);
    this.applyKey('terrain', this.want.terrain, TERRAIN_LAYERS, LEVEL.terrain);
  }

  private applyKey(k: Key, wanted: string | null, layers: Record<string, (v: Voice) => void>, level: number) {
    if (!wanted) return this.drop(k);
    const has = this.live[k];
    if (has && has.name === wanted) return; // layer already running
    if (has) this.drop(k); // cross-fade: drop the old layer, start the new one
    const loop = loopVoice('ambience');
    if (!loop) return;
    layers[wanted](loop.v);
    fadeIn(loop.v, level);
    this.live[k] = { v: loop.v, name: wanted };
    audioDebug.log(`ambience:${wanted} on`);
  }

  private drop(k: Key) {
    const entry = this.live[k];
    if (!entry) return;
    delete this.live[k];
    fadeOut(entry.v);
    audioDebug.log(`ambience:${entry.name} off`);
  }
}
