// Audio facade: everything the client needs. `sound.ts` re-exports from here so the
// existing call sites (`sfx.x()`, `isMuted/setMuted`) keep compiling unchanged.

import { Ambience } from './ambience';
import { audioDebug, cutSfx, isMuted, setMuted as engineSetMuted } from './engine';
import { MusicBed } from './music';
import * as synth from './synth';
import { setLowHp } from './tension';

export const sfx = {
  // UI + battle moments
  click: synth.click,
  notify: synth.notify,
  battleStart: synth.battleStart,
  turnTick: synth.turnTick,
  sendOut: synth.sendOut,
  megaArm: synth.megaArm,
  mega: synth.mega,
  // menu sounds
  nav: synth.nav,
  saved: synth.saved,
  // move hits (type-flavored)
  moveHit: synth.moveHit,
  chip: synth.chip,
  // legacy keys kept for compatibility (no remaining call sites, but the API is stable)
  hit: () => synth.moveHit('Normal', 'physical', 1, false),
  superHit: () => synth.moveHit('Normal', 'physical', 2, false),
  weakHit: () => synth.moveHit('Normal', 'physical', 0.5, false),
  // state changes
  heal: synth.heal,
  status: synth.status,
  faint: synth.faint,
  boost: synth.boost,
  drop: synth.drop,
  // endings
  win: synth.win,
  lose: synth.lose,
};

export const ambience = new Ambience();
export const music = new MusicBed();
export { setLowHp, isMuted };
export { audioDebug };
export { cutSfx };

let battleMusicWanted = false;

/** The scene turns the battle music bed on at battle start, off when the battle is left. */
export function setBattleMusic(on: boolean) {
  battleMusicWanted = on;
  if (on) music.start();
  else music.stop();
}

/** Mute gates EVERYTHING (SFX, ambience, music, heartbeat). Unmute re-applies loops. */
export function setMuted(m: boolean) {
  engineSetMuted(m);
  if (!m) {
    ambience.reapply();
    if (battleMusicWanted) music.start();
  }
}

/** Everything battle-scoped stops: called when a battle is left or fully ends. */
export function stopBattleLoops() {
  cutSfx();
  ambience.stopAll();
  setLowHp(false);
  setBattleMusic(false);
}

let uiSoundsInstalled = false;

/**
 * Menu feedback for the whole app (lobby, teams, editor, login): one delegated listener plays
 * the soft click tick for any button, editor slot or section header — including ones rendered
 * later — without touching every call site. Checkbox toggles tick too. Elements that play
 * their own sound opt out with `data-sfx="off"`. Registered once, capture-phase so re-renders
 * never lose it.
 */
export function installUiSounds() {
  if (uiSoundsInstalled) return;
  uiSoundsInstalled = true;
  document.addEventListener('click', (e) => {
    const t = e.target as HTMLElement | null;
    const el = t?.closest?.('button, .slot, .sec-head');
    if (!el || el.closest('[data-sfx="off"]')) return;
    sfx.click();
  }, true);
  document.addEventListener('change', (e) => {
    const t = e.target as HTMLElement | null;
    if (t?.matches?.('input[type="checkbox"]')) sfx.click();
  }, true);
}
