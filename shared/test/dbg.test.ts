import { describe, it } from 'vitest';
import { DEX } from '../src/data';
import { applyTurn, createBattle } from '../src/engine';
import type { SlotChoice, TeamSet } from '../src/types';

const M = (move: number, target?: number): SlotChoice => ({ type: 'move', move, target });
const fixed = { forceCrit: false, forceRoll: 100, forceHit: true, forceSecondary: undefined as boolean | undefined };

describe('dbg', () => {
  it('x', () => {
    const ground = 'earthquake';
    const ms = [ground, 'ice-shard', 'rock-slide', 'take-down'];
    const mk = (ability: string): TeamSet => ({
      name: 'x',
      members: [
        { species: 'mamoswine', moves: ms, item: '', ability },
        { species: 'pikachu', moves: DEX.species['pikachu']!.learnset.slice(0, 4), item: 'leftovers', ability: '' },
        { species: 'snorlax', moves: DEX.species['snorlax']!.learnset.slice(0, 4), item: 'choice-band', ability: '' },
        { species: 'machamp', moves: DEX.species['machamp']!.learnset.slice(0, 4), item: 'choice-specs', ability: '' },
        { species: 'alakazam', moves: DEX.species['alakazam']!.learnset.slice(0, 4), item: 'choice-scarf', ability: '' },
        { species: 'gengar', moves: DEX.species['gengar']!.learnset.slice(0, 4), item: 'life-orb', ability: '' },
      ],
    });
    const foe: TeamSet = mk('immunity');
    const s = createBattle(DEX, 'singles', [mk('sand-force'), foe], ['A', 'B'], 7).state;
    s.weather = { type: 'duststorm', turns: 5 };
    const s2 = createBattle(DEX, 'singles', [mk('thick-fat'), foe], ['A', 'B'], 7).state;
    s2.weather = { type: 'duststorm', turns: 5 };
    const r = applyTurn(s, DEX, [[M(0)], [M(0)]], fixed);
    const r2 = applyTurn(s2, DEX, [[M(0)], [M(0)]], fixed);
    console.log('sand events:', JSON.stringify(r.events.filter((e) => e.t === 'damage')));
    console.log('plain events:', JSON.stringify(r2.events.filter((e) => e.t === 'damage')));
    console.log('ability:', r.state.sides[0].team[0]!.ability);
  });
});
