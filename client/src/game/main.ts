import { AUTO, Game, Scale, Types } from 'phaser';
import { BattleScene, H, W } from './scenes/BattleScene';

// Find out more information about the Game Config at:
// https://docs.phaser.io/api-documentation/typedef/types-core#gameconfig
const config: Types.Core.GameConfig = {
  type: AUTO,
  width: W,
  height: H,
  backgroundColor: '#111111',
  scale: { mode: Scale.FIT, autoCenter: Scale.CENTER_BOTH },
  scene: [BattleScene],
  input: { activePointers: 2 },
  banner: false,
};

const StartGame = (parent: HTMLElement) => new Game({ ...config, parent });

export default StartGame;

/** Resolves once the battle scene has loaded its textures. */
export async function battleScene(game: Game): Promise<BattleScene> {
  for (let i = 0; i < 200; i++) {
    const s = game.scene.getScene('Battle') as BattleScene | null;
    if (s) {
      await s.whenReady();
      return s;
    }
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('Battle scene did not start');
}
