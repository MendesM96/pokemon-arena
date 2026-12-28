// Dev server for the bot proof: the real app with a memory store that also writes every finished
// match (both rosters, the turn-by-turn choices) to disk. The client only ever sees revealed creatures.
// Usage: PORT=2577 npx tsx e2e/bot-brain-server.ts [outDir]
import fs from 'node:fs';
import crypto from 'node:crypto';
import { createAppServer } from '../server/src/app';
import { MemoryStore } from '../server/src/store/memory';
import { BOT_USER_ID } from '../server/src/hub';
import { DEX } from '../shared/src/data';

const out = process.argv[2] ?? 'e2e/shots-bot';
fs.mkdirSync(out, { recursive: true });

class RecordingStore extends MemoryStore {
  private n = 0;
  override async saveMatch(match: Parameters<MemoryStore['saveMatch']>[0]) {
    await super.saveMatch(match);
    const side = match.players.findIndex((p) => p.userId === BOT_USER_ID);
    const turns = this.turns.filter((t) => t.matchId === match.id);
    const record = {
      bot: match.players[side].username,
      botWon: match.winner === side,
      turns: match.turns,
      roster: match.teams[side].members,
      botChoices: turns.map((t) => ({ turn: t.turn, phase: t.phase, choice: t.choices[side] })),
      botStatusMoves: turns.flatMap((t) => t.events.flatMap((e) => (e.t === 'move' && e.pos.side === side && DEX.moves[e.move]?.category === 'status' ? [{ turn: t.turn, move: e.name }] : []))),
    };
    fs.writeFileSync(`${out}/match-${++this.n}.json`, `${JSON.stringify(record, null, 1)}\n`);
  }
}

createAppServer({ store: new RecordingStore(), secret: crypto.randomBytes(32).toString('hex') })
  .server.listen(Number(process.env.PORT ?? 2577), '127.0.0.1', () => console.log('[bot-brain proof server] listening'));
