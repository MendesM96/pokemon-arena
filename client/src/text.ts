import { FULL_DEX, DEX, WEATHER_NAMES, type BattleEvent, type BoostStat, type Pos, type SideId } from '@arena/shared';

const STAT_NAMES: Record<BoostStat, string> = {
  atk: 'Attack', def: 'Defense', spa: 'Sp. Atk', spd: 'Sp. Def', spe: 'Speed', accuracy: 'accuracy', evasion: 'evasiveness',
};
const STATUS_TEXT = { burn: 'was burned', poison: 'was poisoned', paralysis: 'is paralyzed', sleep: 'fell asleep', freeze: 'was frozen solid' };
const WEATHER_START: Record<string, string> = {
  heatwave: 'A scorching Heatwave began!', downpour: 'A heavy Downpour began!', duststorm: 'A Duststorm kicked up!', frostfall: 'Frostfall began to drift down!',
  deepnight: 'Deep Night fell over the arena!', fog: 'A thick Fog rolled in!',
};

export interface NameCtx {
  you: SideId;
  names: [string, string];
  /** Creature name at a position (as currently shown). */
  nameAt: (pos: Pos) => string;
}

export function who(ctx: NameCtx, pos: Pos) {
  const n = ctx.nameAt(pos);
  return pos.side === ctx.you ? `Your ${n}` : `${ctx.names[pos.side]}'s ${n}`;
}

/** Human-readable lines for one battle event (may be empty). */
export function describe(e: BattleEvent, ctx: NameCtx): string[] {
  switch (e.t) {
    case 'start':
      return [`${ctx.names[0]} vs ${ctx.names[1]} — ${e.format === 'doubles' ? 'Doubles' : 'Singles'}!`];
    case 'turn':
      return [];
    case 'switch':
      return [e.pos.side === ctx.you ? `Go, ${e.name}!` : `${ctx.names[e.pos.side]} sent out ${e.name}!`];
    case 'move':
      return [`${who(ctx, e.pos)} used ${e.name}!`];
    case 'cant':
      return [e.reason === 'sleep' ? `${who(ctx, e.pos)} is fast asleep.` : e.reason === 'freeze' ? `${who(ctx, e.pos)} is frozen solid!` : e.reason === 'recharge' ? `${who(ctx, e.pos)} must recharge!` : e.reason === 'truant' ? `${who(ctx, e.pos)} is loafing around!` : `${who(ctx, e.pos)} is paralyzed! It can't move!`];
    case 'charge': {
      const md = FULL_DEX.moves[e.move];
      return [md?.type === 'Ghost' ? `${who(ctx, e.pos)} vanished into the shadows!`
        : md?.chargeState === 'air' ? `${who(ctx, e.pos)} flew up high!`
        : md?.chargeState === 'ground' ? `${who(ctx, e.pos)} burrowed underground!`
        : md?.chargeState === 'water' ? `${who(ctx, e.pos)} hid underwater!`
        : `${who(ctx, e.pos)} is charging up!`];
    }
    case 'fail':
      return [e.reason === 'no target' ? 'But there was no target...' : e.reason === 'full HP' ? `${who(ctx, e.pos)}'s HP is already full!` : e.reason === 'immune' ? `It doesn't affect ${who(ctx, e.pos)}...` : 'But it failed!'];
    case 'miss':
      return [`${who(ctx, e.target)} avoided the attack!`];
    case 'protect':
      return [`${who(ctx, e.pos)} protected itself!`];
    case 'protected':
      return [`${who(ctx, e.target)} blocked the attack!`];
    case 'immune':
      return [e.reason === 'dodge' ? 'It dodged the attack!' : `It doesn't affect ${who(ctx, e.target)}...`];
    case 'damage': {
      const out: string[] = [];
      if (e.source === 'move') {
        if (e.crit) out.push('A critical hit!');
        if ((e.effectiveness ?? 1) > 1) out.push(`It's super effective on ${who(ctx, e.target)}!`);
        else if ((e.effectiveness ?? 1) < 1) out.push(`It's not very effective on ${who(ctx, e.target)}...`);
      } else if (e.source === 'recoil' || e.source === 'struggle') out.push(`${who(ctx, e.target)} is hit with recoil!`);
      else if (e.source === 'item') out.push(`${who(ctx, e.target)} was hurt by the defender's item!`);
      else if (e.source === 'confusion') out.push(`${who(ctx, e.target)} hurt itself in confusion!`);
      else if (e.source === 'hazard') out.push(`${who(ctx, e.target)} is hurt by the hazards!`);
      else if (e.source === 'leechSeed') out.push(`${who(ctx, e.target)}'s health is drained by Leech Seed!`);
      else if (e.source === 'counter') out.push(`${who(ctx, e.target)} received the counterattack!`);
      else if (e.source === 'burn') out.push(`${who(ctx, e.target)} is hurt by its burn!`);
      else if (e.source === 'poison') out.push(`${who(ctx, e.target)} is hurt by poison!`);
      else if (e.source === 'weather') out.push(`${who(ctx, e.target)} is buffeted by the weather!`);
      else if (e.source === 'trap') out.push(`${who(ctx, e.target)} is hurt by the trap!`);
      else if (e.source === 'nightmare') out.push(`${who(ctx, e.target)} is locked in a nightmare!`);
      else if (e.source === 'curse') out.push(`${who(ctx, e.target)} is afflicted by the curse!`);
      else if (e.source === 'debt') out.push(`${who(ctx, e.target)} lost HP to its debt!`);
      else if (e.source === 'futureSight') out.push(`${who(ctx, e.target)} took the delayed attack!`);
      else if (e.source === 'tether') out.push(`${who(ctx, e.target)} is hurt by the tether!`);
      else if (e.source === 'echo' || e.source === 'oath') {
        if ((e.effectiveness ?? 1) > 1) out.push(`It's super effective on ${who(ctx, e.target)}!`);
        else if ((e.effectiveness ?? 1) < 1) out.push(`It's not very effective on ${who(ctx, e.target)}...`);
      }
      return out;
    }
    case 'heal':
      return e.source === 'drain' ? [`${who(ctx, e.target)} drained some energy.`] : e.source === 'move' ? [`${who(ctx, e.target)} restored HP.`] : [];
    case 'status':
      return [e.status === 'poison' && e.toxic ? `${who(ctx, e.target)} was badly poisoned!` : `${who(ctx, e.target)} ${STATUS_TEXT[e.status]}!`];
    case 'cure':
      return [e.status === 'sleep' ? `${who(ctx, e.target)} woke up!` : `${who(ctx, e.target)} thawed out!`];
    case 'boost': {
      const s = STAT_NAMES[e.stat];
      if (e.amount === 0) return [`${who(ctx, e.target)}'s ${s} won't go any ${e.stage >= 6 ? 'higher' : 'lower'}!`];
      const a = Math.abs(e.amount);
      const how = e.amount > 0 ? (a === 1 ? 'rose' : a === 2 ? 'rose sharply' : 'rose drastically') : a === 1 ? 'fell' : a === 2 ? 'harshly fell' : 'severely fell';
      return [`${who(ctx, e.target)}'s ${s} ${how}!`];
    }
    case 'weather':
      return [e.reason === 'start' ? WEATHER_START[e.weather!] ?? `${WEATHER_NAMES[e.weather!]} began!` : 'The weather cleared.'];
    case 'item': {
      const n = DEX.items[e.item]?.name ?? e.name;
      if (e.effect === 'heal') return [`${who(ctx, e.pos)} restored a little HP with its ${n}.`];
      if (e.effect === 'survive') return [`${who(ctx, e.pos)} hung on using its ${n}!`];
      if (e.effect === 'pinchHeal') return [`${who(ctx, e.pos)} ate its ${n}!`];
      if (e.effect === 'cure') return [`${who(ctx, e.pos)}'s ${n} cured its troubles!`];
      if (e.effect === 'resist') return [`${who(ctx, e.pos)} weakened the hit with its ${n}!`];
      if (e.effect === 'pop') return [`${who(ctx, e.pos)}'s ${n} popped!`];
      if (e.effect === 'boost') return [`${who(ctx, e.pos)}'s ${n} activated!`];
      if (e.effect === 'custap') return [`${who(ctx, e.pos)} used its ${n} to move first!`];
      if (e.effect === 'herb') return [`${who(ctx, e.pos)}'s ${n} activated!`];
      return [`${who(ctx, e.pos)} is hurt by its ${n}!`];
    }
    case 'ability':
      return [`${who(ctx, e.pos)}'s ${e.name} activated!`];
    case 'useitem':
      return [`${who(ctx, e.pos)} used the ${e.name}!`];
    case 'mega':
      return [`${who(ctx, e.pos)} Mega Evolved into ${e.name}!`.replace('into Primal', 'into its Primal form!')];
    case 'flinch':
      return [`${who(ctx, e.pos)} flinched and couldn't move!`];
    case 'hazards':
      return e.hazard === 'stealthRock' ? ['Pointed stones float around the opposing team!']
        : e.hazard === 'spikes' ? ['Spikes were scattered on the opposing team!']
        : e.hazard === 'toxicSpikes' ? ['Poison spikes were scattered on the opposing team!']
        : ['A sticky web has been laid out on the opposing team!'];
    case 'seeded':
      return [`${who(ctx, e.pos)} was seeded!`];
    case 'trapped':
      return [`${who(ctx, e.pos)} was trapped for ${e.turns} turns!`];
    case 'taunted':
      return [`${who(ctx, e.pos)} can't use status moves anymore!`];
    case 'confused':
      return e.turns > 0 ? [`${who(ctx, e.pos)} became confused!`] : [`${who(ctx, e.pos)} snapped out of confusion!`];
    case 'encored':
      return [`${who(ctx, e.pos)} received an encore!`];
    case 'disabled':
      return [`${who(ctx, e.pos)}'s move was disabled!`];
    case 'tormented':
      return [`${who(ctx, e.pos)} was tormented!`];
    case 'perish':
      return e.count > 0 ? [`${who(ctx, e.pos)}'s perish count fell to ${e.count}.`] : [`${who(ctx, e.pos)} perished!`];
    case 'endured':
      return [`${who(ctx, e.pos)} endured the hit!`];
    case 'info':
      return [e.pos ? e.msg.replace(/\{p\}/g, who(ctx, e.pos)) : e.msg];
    case 'hits':
      return [`Hit ${e.count} times!`];
    case 'field':
      return fieldText(e.effect, e.on, e.side, ctx);
    case 'faint':
      return [`${who(ctx, e.pos)} fainted!`];
    case 'forfeit':
      return [e.side === ctx.you ? 'You forfeited.' : `${ctx.names[e.side]} forfeited.`];
    case 'end':
      return [e.winner === null ? "It's a draw!" : e.winner === ctx.you ? 'You won the battle!' : `${ctx.names[e.winner]} won the battle!`];
  }
}

const FIELD_NAMES: Record<string, string> = {
  reflect: 'Reflect', lightScreen: 'Light Screen', auroraVeil: 'Aurora Veil', safeguard: 'Safeguard', mist: 'Mist', luckyChant: 'Lucky Chant',
  tailwind: 'Tailwind', electricTerrain: 'Electric Terrain', grassyTerrain: 'Grassy Terrain', mistyTerrain: 'Misty Terrain', psychicTerrain: 'Psychic Terrain',
  trickRoom: 'Trick Room', gravity: 'Gravity', wonderRoom: 'Wonder Room', magicRoom: 'Magic Room', mudSport: 'Mud Sport', waterSport: 'Water Sport',
};

function fieldText(effect: string, on: boolean, side: SideId | undefined, ctx: NameCtx): string[] {
  const name = FIELD_NAMES[effect] ?? effect;
  if (side !== undefined) return on ? [] : [`${side === ctx.you ? 'Your' : "The opposing"} team's ${name} wore off!`];
  if (effect.endsWith('Terrain')) return [on ? `${name} spread across the battlefield!` : `${name} faded away.`];
  return [on ? `${name} took effect!` : `${name} wore off.`];
}
