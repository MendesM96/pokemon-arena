// Strength report: rookie vs rival teams against the hand-built player team, by type numbers and by
// heuristic-bot-vs-heuristic-bot battles (no LLM). Usage: npx tsx e2e/ai-levels-eval.ts [games]
import { applyTurn, Bot, buildBotTeam, createBattle, DEX, type TeamSet } from '../shared/src/index';
import { buildCounterTeam, matchupReport } from '../server/src/counterpick';
import { HAND_BUILT } from '../server/test/fixtures';

const games = Number(process.argv[2] ?? 200);
/** The fixed e2e team, and strong computer-built teams standing in for a good player. */
const players: [string, TeamSet][] = [
  ['hand-built', HAND_BUILT],
  ...[1001, 2002, 3003].map((s): [string, TeamSet] => [`strong #${s}`, buildBotTeam(DEX, s, 'P', 'hard')]),
];
const builders: Record<string, (player: TeamSet, seed: number) => TeamSet> = {
  'rookie/trainer': (_, s) => buildBotTeam(DEX, s, 'AI', 'hard'),
  rival: (p, s) => buildCounterTeam(DEX, p, s),
};
for (const [who, player] of players) {
  for (const [label, build] of Object.entries(builders)) {
    let wins = 0, left = 0, weak = 0, pairs = 0, eff = 0;
    for (let seed = 1; seed <= games; seed++) {
      const ai = build(player, seed);
      const r = matchupReport(DEX, player, ai);
      weak += r.weakCount; pairs += r.superEffectivePairs; eff += r.playerMeanEffectiveness;
      let state = createBattle(DEX, 'singles', [player, ai], ['player', 'ai'], seed).state;
      const bots = [new Bot(DEX, seed ^ 1, 'hard'), new Bot(DEX, seed ^ 2, 'hard')];
      for (let i = 0; i < 300 && state.phase !== 'ended'; i++) state = applyTurn(state, DEX, [bots[0].choose(state, 0), bots[1].choose(state, 1)]).state;
      if (state.winner === 1) wins++;
      left += state.sides[1].team.filter((c) => !c.fainted).length;
    }
    const n = (x: number, d = 1) => (x / games).toFixed(d);
    console.log(`${who.padEnd(13)} vs ${label.padEnd(15)} AI wins ${n(100 * wins, 0)}% (${games} games), AI survivors ${n(left)}/6 | player mons hit SE ${n(weak, 2)}/6, SE pairs ${n(pairs)}/36, player move effectiveness ${n(eff, 2)}x`);
  }
}
