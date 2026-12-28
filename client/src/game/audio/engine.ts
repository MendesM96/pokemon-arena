// Runtime-synthesized audio engine: master bus + limiter, node lifecycle tracking,
// shared noise buffers, throttling and a debug hook for the e2e proof driver.
// Zero audio assets: everything is oscillators and noise buffers at runtime.

type BusName = 'sfx' | 'ambience' | 'music' | 'tension';

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let limiter: DynamicsCompressorNode | null = null;
let analyser: AnalyserNode | null = null;
const buses: Record<BusName, GainNode | null> = { sfx: null, ambience: null, music: null, tension: null };
let muted = localStorage.getItem('arena.muted') === '1';
let suspendTimer: number | null = null;

// ---------------------------------------------------------------- debug instrumentation

export const audioDebug = {
  enabled: /debug/.test(location.search) || localStorage.getItem('arena.audioDebug') === '1',
  /** Every triggered sound, e.g. `moveHit:Fire/special` or `ambience:downpour on`. */
  events: [] as string[],
  /** Peak RMS seen at the limiter output (0..1); sampled only while debug is on. */
  rmsPeak: 0,
  log(event: string) {
    if (!this.enabled) return;
    this.events.push(event);
    if (this.events.length > 800) this.events.splice(0, this.events.length - 800);
  },
};

// Live WebAudio source nodes (oscillators + buffer sources) and the running max.
let liveNodes = 0;
let maxLiveNodes = 0;
let maxAt = 0; // event-log index at the peak, so tests can see what stacked
const bump = () => {
  liveNodes++;
  if (liveNodes > maxLiveNodes) {
    maxLiveNodes = liveNodes;
    maxAt = audioDebug.events.length;
  }
};

if (audioDebug.enabled) {
  const w = window as unknown as {
    __arenaAudio?: {
      events: string[];
      live: () => number;
      max: () => number;
      rmsPeak: () => number;
      maxContext: () => string[];
    };
  };
  w.__arenaAudio = {
    events: audioDebug.events,
    live: () => liveNodes,
    max: () => maxLiveNodes,
    rmsPeak: () => audioDebug.rmsPeak,
    maxContext: () => audioDebug.events.slice(Math.max(0, maxAt - 12), maxAt + 1),
  };
  // RMS sampling for the clipping sanity check (debug builds only).
  setInterval(() => {
    if (!analyser || !ctx || ctx.state !== 'running') return;
    const buf = new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(buf);
    let sum = 0;
    for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
    const rms = Math.sqrt(sum / buf.length);
    if (rms > audioDebug.rmsPeak) audioDebug.rmsPeak = rms;
  }, 150);
}

// ---------------------------------------------------------------- context & master chain

export function isMuted() {
  return muted;
}

export function setMuted(m: boolean) {
  muted = m;
  localStorage.setItem('arena.muted', m ? '1' : '0');
  audioDebug.log(`mute:${m ? 'on' : 'off'}`);
  if (!ctx) return;
  if (m) {
    master!.gain.cancelScheduledValues(ctx.currentTime);
    master!.gain.setValueAtTime(master!.gain.value, ctx.currentTime);
    master!.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.25);
    if (suspendTimer) window.clearTimeout(suspendTimer);
    // Let fades finish, then free the audio hardware.
    suspendTimer = window.setTimeout(() => void ctx?.suspend(), 500);
  } else {
    if (suspendTimer) window.clearTimeout(suspendTimer);
    suspendTimer = null;
    master!.gain.cancelScheduledValues(ctx.currentTime);
    master!.gain.setValueAtTime(0, ctx.currentTime);
    master!.gain.linearRampToValueAtTime(1, ctx.currentTime + 0.15);
    if (ctx.state === 'suspended') void ctx.resume().then(() => { for (const cb of unlockCbs) cb(); });
  }
}

type UnlockCb = () => void;
const unlockCbs: UnlockCb[] = [];
/** Registered by loops that could not start because the context was still locked. */
export function onUnlocked(cb: UnlockCb) {
  unlockCbs.push(cb);
}

/** True once the user has interacted (passive UI sounds stay silent before that). */
let gestured = false;
export function hasGesture() {
  return gestured;
}

function ensureCtx(): AudioContext | null {
  if (muted) return null;
  if (!ctx) {
    try {
      ctx = new AudioContext();
    } catch {
      return null;
    }
    master = ctx.createGain();
    master.gain.value = 1;
    // Soft limiter: repeated full-volume hits used to clip straight into the destination.
    limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -8;
    limiter.knee.value = 6;
    limiter.ratio.value = 12;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.18;
    analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    master.connect(limiter).connect(analyser).connect(ctx.destination);
    for (const b of Object.keys(buses) as BusName[]) {
      const g = ctx.createGain();
      g.connect(master);
      buses[b] = g;
    }
  }
  if (ctx.state === 'suspended') {
    void ctx.resume().then(() => { for (const cb of unlockCbs) cb(); });
  }
  return ctx;
}

// Mobile autoplay policy: the first user gesture anywhere unlocks audio (and marks the
// session as interacted so passive menu sounds may play). Registered at module load so
// the very first pointerdown counts — before any sound has ever been requested.
const unlock = () => {
  gestured = true;
  if (!ctx || ctx.state !== 'suspended') return;
  void ctx.resume().then(() => { for (const cb of unlockCbs) cb(); });
};
document.addEventListener('pointerdown', unlock, true);
document.addEventListener('keydown', unlock, true);

// ---------------------------------------------------------------- shared noise buffers

let whiteBuf: AudioBuffer | null = null;
let pinkBuf: AudioBuffer | null = null;

function noiseBuffer(a: AudioContext, pink: boolean): AudioBuffer {
  if (pink && pinkBuf) return pinkBuf;
  if (!pink && whiteBuf) return whiteBuf;
  const len = a.sampleRate * 2;
  const buf = a.createBuffer(1, len, a.sampleRate);
  const d = buf.getChannelData(0);
  if (pink) {
    // Voss-McCartney-ish pink noise: warmer, sits better under SFX.
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.969 * b2 + w * 0.153852;
      b3 = 0.8665 * b3 + w * 0.3104856;
      b4 = 0.55 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.016898;
      d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
      b6 = w * 0.115926;
    }
    pinkBuf = buf;
  } else {
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    whiteBuf = buf;
  }
  return buf;
}

// ---------------------------------------------------------------- one-shot voices

/** Throttle map so duplicate triggers within a few ms collapse into one sound. */
const lastPlay = new Map<string, number>();

/**
 * Under heavy load (a jingle ringing while hits and hearts stack up), skip low-priority
 * one-shots so the node budget stays sane. Momentary sounds (stings, hits, faints, endings)
 * are always admitted.
 */
export function tooBusy(): boolean {
  return liveNodes >= 26;
}

export function throttled(key: string, ms = 30): boolean {
  const now = performance.now();
  const last = lastPlay.get(key);
  if (last !== undefined && now - last < ms) return true;
  lastPlay.set(key, now);
  return false;
}

/**
 * A managed cluster of WebAudio nodes for one sound. Every source is stopped at `end()`
 * and the whole cluster disconnects when the first source ends: no leaked oscillators.
 */
export class Voice {
  private nodes: AudioNode[] = [];
  private sources: (OscillatorNode | AudioBufferSourceNode)[] = [];
  private pending = 0;
  private stopped = false;
  /** Called when the whole voice has cleaned up (lets registries drop it). */
  onEnd?: () => void;

  constructor(public a: AudioContext, public out: GainNode) {}

  osc(type: OscillatorType, freq: number, t0: number): OscillatorNode {
    const o = this.a.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(Math.max(1, freq), t0);
    o.start(t0);
    this.track(o);
    return o;
  }

  /** Looping noise source starting at a random offset so repeats never sound identical. */
  noise(pink: boolean, t0: number, loop = false): AudioBufferSourceNode {
    const s = this.a.createBufferSource();
    s.buffer = noiseBuffer(this.a, pink);
    const off = Math.random() * (s.buffer.duration - 0.2);
    if (loop) {
      s.loop = true;
      s.loopStart = off;
      s.loopEnd = s.buffer.duration;
    }
    s.start(t0, off);
    this.track(s);
    return s;
  }

  /** One-shot noise burst (finite playback, random offset for variation). */
  burst(pink: boolean, dur: number, t0: number): AudioBufferSourceNode {
    const s = this.a.createBufferSource();
    s.buffer = noiseBuffer(this.a, pink);
    const off = Math.random() * (s.buffer.duration - dur - 0.05);
    s.start(t0, off, dur + 0.02);
    this.track(s);
    return s;
  }

  filter(type: BiquadFilterType, freq: number, q = 1): BiquadFilterNode {
    const f = this.a.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    return f;
  }

  gain(v = 1): GainNode {
    const g = this.a.createGain();
    g.gain.value = v;
    return g;
  }

  /** Registers an arbitrary node for cleanup (created outside the helpers). */
  keep(n: AudioNode): AudioNode {
    this.nodes.push(n);
    return n;
  }

  /** Adopts an externally-created, already-started source: it joins stopAt/cleanup/counting. */
  own(s: OscillatorNode | AudioBufferSourceNode): OscillatorNode | AudioBufferSourceNode {
    this.track(s);
    return s;
  }

  /** True when no source was created yet (lets callers skip pointless hard stops). */
  get empty() {
    return this.sources.length === 0;
  }

  private track(s: OscillatorNode | AudioBufferSourceNode) {
    this.sources.push(s);
    this.pending++;
    bump();
    s.addEventListener('ended', () => {
      liveNodes--;
      this.pending--;
      // Cleanup runs when the LAST source ends: staged sounds stop pieces at their own times.
      if (this.pending === 0 && !this.stopped) {
        this.stopped = true;
        for (const n of this.nodes) n.disconnect();
        this.out.disconnect();
        this.onEnd?.();
      }
    });
  }

  /** Stops every source at `t` (absolute context time, default now). */
  stopAt(t?: number) {
    const at = t ?? this.a.currentTime;
    for (const s of this.sources) {
      try {
        s.stop(at);
      } catch {
        /* already stopped */
      }
    }
  }

  /** Stops just these sources at `at` — for staged sounds whose parts end at different times. */
  stopPiece(list: (OscillatorNode | AudioBufferSourceNode)[], at: number) {
    for (const s of list) {
      try {
        s.stop(at);
      } catch {
        /* already stopped */
      }
    }
  }
}

// Active one-shot voices, so an abrupt moment (battle end) can cut everything ringing.
const activeOneShots = new Set<Voice>();

/** Runs a one-shot builder; returns null when audio is muted or unavailable. */
export function oneShot(bus: BusName, dur: number, build: (t0: number, v: Voice) => void): Voice | null {
  const a = ensureCtx();
  if (!a || muted) return null;
  const out = a.createGain();
  out.connect(buses[bus]!);
  const v = new Voice(a, out);
  v.onEnd = () => activeOneShots.delete(v);
  activeOneShots.add(v);
  build(a.currentTime, v);
  if (!v.empty) {
    // Hard stop a hair after the sound's nominal length; cleanup runs on first `ended`.
    v.stopAt(a.currentTime + dur + 0.08);
    return v;
  }
  activeOneShots.delete(v);
  out.disconnect();
  return null;
}

/** Hard-stops every ringing one-shot right now (battle over → the jingle plays clean). */
export function cutSfx() {
  for (const v of [...activeOneShots]) v.stopAt();
  activeOneShots.clear();
}

/** The raw context for loop managers (ambience, music); null while muted. */
export function context(): AudioContext | null {
  return ensureCtx();
}

/** Starts a managed loop voice: its `out` gain starts at 0 so callers cross-fade in. */
export function loopVoice(busName: BusName): { a: AudioContext; v: Voice } | null {
  const a = ensureCtx();
  if (!a || muted) return null;
  const out = a.createGain();
  out.gain.value = 0;
  out.connect(buses[busName]!);
  const v = new Voice(a, out);
  return { a, v };
}

/** A Voice scheduled at an absolute context time (music lookahead). */
export function voiceAt(busName: BusName): { a: AudioContext; v: Voice } | null {
  const a = ensureCtx();
  if (!a || muted) return null;
  const out = a.createGain();
  out.connect(buses[busName]!);
  const v = new Voice(a, out);
  return { a, v };
}

/** Fades the whole engine in/out for mute transitions handled by callers. */
export function bus(busName: BusName): GainNode | null {
  return buses[busName];
}

export function now(): number {
  return ctx?.currentTime ?? 0;
}

// --------------------------------------------------------------- envelope helpers

/** Attack/decay envelope on a gain param: linear attack, exponential-ish decay. */
export function envGain(g: GainNode, t0: number, peak: number, attack: number, decay: number) {
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.linearRampToValueAtTime(peak, t0 + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + attack + decay);
}

export function expSweep(p: AudioParam, from: number, to: number, t0: number, dur: number) {
  p.setValueAtTime(Math.max(1, from), t0);
  p.exponentialRampToValueAtTime(Math.max(1, to), t0 + dur);
}
