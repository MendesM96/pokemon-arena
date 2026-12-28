// Runtime-synthesized sound effects — no audio files, the game ships zero audio assets.
// The real engine lives in `game/audio/`; this file keeps the historical import path
// (`../../sound`, `../sound`) and API (`sfx.<name>()`, `isMuted/setMuted`) stable.

export { sfx, ambience, music, setBattleMusic, setLowHp, isMuted, setMuted, stopBattleLoops, cutSfx, installUiSounds } from './game/audio/index';
