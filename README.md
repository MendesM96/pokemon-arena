# Creature Arena

A private browser game for two players: build a team of 6 creatures and duel online in
**Singles** (1 vs 1 active) or **Doubles** (2 vs 2 active). Works with a mouse on a computer and with
touch on phones.

The roster is the **real Pokémon of Generations 1–5** (national dex 1–649: Kanto, Johto, Hoenn, Sinnoh
and Unova) with **real moves** (Tackle,
Flamethrower, Thunderbolt, Body Slam, Earthquake, …). Species stats, types and learnsets come from the
public [PokeAPI](https://pokeapi.co) dataset (https://github.com/PokeAPI/pokeapi, `data/v2/csv` —
`pokemon.csv`, `pokemon_species_names.csv`, `pokemon_types.csv`, `pokemon_stats.csv`, `moves.csv`,
`pokemon_moves.csv`, `move_flavor_text.csv`). Sounds are original to this repo; the
battle sprites are the **official Pokémon sprites** (Nintendo / Game Freak / Creatures) fetched from
[PokeAPI sprites](https://github.com/PokeAPI/sprites) with `npm run fetch-sprites` — fine for this private,
non-commercial game only. Movepools include every move the species learns in **any generation**
(level-up, TM and tutor moves from `pokemon_moves.csv`), so modern staples like Dragon Dance,
Outrage, Draco Meteor, Shadow Ball and Energy Ball are all available. Two-turn mechanics are
implemented for real: Solar Beam charges (and fires immediately in sunny weather), Hyper Beam forces
a recharge turn, and Fly / Dig / Sky Attack / Razor Wind / Skull Bash / Giga Impact-family charge or
recharge; switching out or being unable to move cancels a charge. Psyshock hits Defense, Body Press
attacks with Defense, and stat-ignore moves skip stages. Where a real move has a mechanic the engine
does not implement (flinch, confusion, variable power, trapping, badly-poisoned escalation, pivot
switch-outs), the closest existing effect is used and the move description says so. See the header
of `shared/src/data/moves.ts` and `tools/make-kanto-data.ts`.

- 1025 Pokémon (Gen 1–9: Kanto, Johto, Hoenn, Sinnoh, Unova, Kalos, Alola, Galar and Paldea),
  626 real moves, 168 real held items/berries (incl. 51 Mega Stones / Orbs / Rusted items),
  98 battle abilities, the standard 18-type chart, 4 weathers
- **Mega Evolution**: a creature holding its species' Mega Stone (or the Red/Blue Orb) transforms
  into its Mega/Primal forme on entry — new stats, types and ability — once per side per battle,
  keeping its current HP. Simplification vs the real games: it triggers on entry instead of a
  mid-battle button press
  (the engine's Heatwave / Downpour / Duststorm / Frostfall are started by Sunny Day / Rain Dance /
  Sandstorm / Hail; no Gen-1 Pokémon is Dark-typed, and no Gen-1 move protects — Protect and Detect
  were added)
- Accounts (username + bcrypt-hashed password), saved teams (create, name, edit, delete, random)
- Random match queue (Singles / Doubles) and direct challenges to online players
- **Play vs Bot** (solo, Normal or Hard): a computer opponent with its own random team. Hard picks strong, varied creatures and plays with damage estimates, knockout and priority awareness, healing, boosts, status, weather, protect, smart switching and Doubles focus-fire; Normal is a random roster that plays noisily. It only uses what a human could see.
- Server-authoritative battles: clients only send choices; the server never sends a player the
  opponent's unrevealed moves, items or bench
- 60 s turn timer (the server picks a legal default when it runs out), 90 s to reconnect after a disconnect
- ClickHouse stores users, teams, finished matches and the turn-by-turn log (every match can be replayed)

## Layout

| Folder | What |
| --- | --- |
| `shared/` | Pure TypeScript: types, game data (`src/data` — generated from PokeAPI by `tools/make-kanto-data.ts`), battle engine, team validation, per-player views, protocol. No Phaser, no Node APIs. |
| `server/` | Node.js + TypeScript: Express REST API (`/api`), WebSocket hub (`/ws`), matchmaking, battle sessions, stores (memory / ClickHouse). |
| `client/` | Phaser 4 + TypeScript + Vite (from the official `template-vite-ts`, Minimal). Phaser renders the battlefield; menus are plain HTML for easy text input and touch. |
| `tools/` | `make-kanto-data.ts` generates the roster data, `fetch-sprites.ts` downloads the official Pokémon sprites, `make-sprites.ts` can regenerate original placeholder sprites; all write `ART.md`. |
| `e2e/` | `play.mjs`: two browser windows (desktop mouse + phone touch) play a full match. |
| `deploy/` | ClickHouse setup SQL, systemd unit, cloudflared ingress snippet. |

## Ports (checked free on this box with `ss -ltnp`)

| Port | Use |
| --- | --- |
| `127.0.0.1:8045` | **Production**: one Node process serves the built client, `/api` and `/ws` |
| `127.0.0.1:2567` | Development server (`npm run dev:server`) |
| `127.0.0.1:5174` | Development client (Vite, proxies `/api` and `/ws` to 2567) |
| `127.0.0.1:8123` | ClickHouse HTTP (existing `clickhouse` Docker container) |

Everything listens on localhost only; the public entry point is Cloudflare (HTTPS + WSS).

## Setup

Requirements: Node.js 20+ (tested with 24) and npm.

```bash
npm ci
cp .env.example .env    # then fill in AUTH_SECRET and the ClickHouse password
```

`.env` is never committed. Settings:

| Variable | Meaning |
| --- | --- |
| `HOST`, `PORT` | Where the server listens (prod: `127.0.0.1`, `8045`) |
| `AUTH_SECRET` | 32+ random characters for signing login tokens (`openssl rand -hex 32`). Required when `NODE_ENV=production`. |
| `BLOCK_LEGENDARY`, `BLOCK_MYTHICAL` | Only the **default** of the two lobby switches (`true`/`false`, default `false`). Players change the switches themselves before each battle request; see *Battle rules switches* below. |
| `STORE` | `clickhouse` (persistent) or `memory` (dev; data lost on restart) |
| `CLICKHOUSE_URL`, `CLICKHOUSE_DB`, `CLICKHOUSE_USER`, `CLICKHOUSE_PASSWORD` | ClickHouse connection (the dedicated `arena` user) |

### ClickHouse (one time)

`deploy/clickhouse-init.sql` creates the `arena` database, its four tables and an `arena` user that can only
access `arena.*`. Run it as a ClickHouse admin with the password you put in `.env`:

```bash
PASS='<same value as CLICKHOUSE_PASSWORD in .env>'
sed "s/{{ARENA_PASSWORD}}/$PASS/" deploy/clickhouse-init.sql | docker exec -i clickhouse clickhouse-client --multiquery
```

(Already done on this server.) Tables:

- `users`, `teams`: `ReplacingMergeTree` (latest `version` wins; team deletes are tombstones with
  `is_deleted = 1`). The server always reads them with `FINAL`.
- `matches`, `match_turns`: append-only `MergeTree`. A match row has the seed and both teams; each turn row has
  both players' choices and the resulting events — enough to replay any battle with the engine.
- ClickHouse has no unique constraints: the server keeps usernames unique (case-insensitive) by serializing
  sign-ups and checking the name before inserting.

**Stale rows:** teams (and any match logs) saved before the roster/item swaps still reference the retired
original creature or item ids. They stay in ClickHouse untouched (no destructive SQL was run, the schema is
unchanged); such teams are simply no longer valid for new battles and are best deleted by their owner in the UI.

## Development

```bash
npm run dev:server        # http://127.0.0.1:2567 (in-memory store unless .env says otherwise)
npm run dev:client        # http://127.0.0.1:5174  <- open this
```

Use `STORE=memory npm run dev:server` to develop without touching ClickHouse.

## Regenerating the Kanto data

`shared/src/data/creatures.ts` and `shared/src/data/moves.ts` are generated. To rebuild them (e.g. after a
PokeAPI update): download the CSV files listed at the top into `$KANTO_CSV_DIR` (default `/tmp/opencode/kanto`)
and run `npm run kanto-data` (defined as `tsx tools/make-kanto-data.ts`). The script validates the result:
649 species, every move learnable, learnsets of at least 10 moves, weather/protect/priority/spread coverage.

## Tests

```bash
npm test                  # unit + integration tests (vitest)
npm run typecheck
npm run build             # client (vite) + server (esbuild bundle)
npm run e2e -- http://127.0.0.1:8045 singles   # two browser windows play a full match
npm run e2e -- http://127.0.0.1:8045 doubles   # (needs `npx playwright install chromium` once)
node e2e/bot.mjs http://127.0.0.1:8045 singles hard   # one window plays the bot
```

Test coverage: type chart (all 324 matchups, immunities, dual types), STAB, critical hits (odds, 1.5x, ignored
stages), damage formula, turn order (switches, priority, speed, random ties), spread damage, targeting and
retargeting, protect, PP/Struggle, statuses, weather, every held item, fainting/replacement/winning, seeded replay,
fuzzing with hundreds of random battles, data integrity, team validation, accounts, team API, matchmaking, hidden
information, timers and reconnects, a two-client WebSocket match, and ClickHouse (unique usernames, `FINAL`
reads, a full match stored and replayed exactly). ClickHouse tests use throwaway `test_*` tables and are skipped
when `.env` has no ClickHouse password.

The e2e script creates real accounts (`ann_*`, `bob_*`) on the server it targets.

## Deployment on this Ubuntu server

```bash
cd /home/mendes/github/games/pokemon-arena
git pull
npm ci
npm run build
npm run prod:start        # pm2 from the repo's node_modules, PM2_HOME=./.pm2
curl http://127.0.0.1:8045/api/health   # {"ok":true}
```

Day to day: `npm run prod:restart` (after `git pull && npm ci && npm run build`), `npm run prod:status`,
`npm run prod:logs`, `npm run prod:stop`.

Keep exactly **one** server process: live battles are held in memory. Restarting the server ends live battles
(finished matches and logs are safe in ClickHouse).

### Surviving reboots (systemd)

pm2 here is not registered with systemd, so it will not come back after a reboot. To make it permanent, use the
provided unit instead of pm2 (run as root):

```bash
npm run prod:stop && npm run prod:kill
cp deploy/creature-arena.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now creature-arena
journalctl -u creature-arena -f
```

### Cloudflare (HTTPS + WSS)

The game is served at `http://127.0.0.1:8045`; Cloudflare Tunnel provides HTTPS/WSS. Add this rule to the
`ingress:` list in `/etc/cloudflared/config.yml`, **above** the final catch-all rule
(also in `deploy/cloudflared-ingress.example.yml`):

```yaml
  - hostname: arena.mend3s.com
    service: http://127.0.0.1:8045
```

Then create the DNS record and restart the tunnel:

```bash
cloudflared tunnel route dns <TUNNEL_NAME_OR_ID> arena.mend3s.com
sudo systemctl restart cloudflared
```

No firewall change is needed: the server only listens on localhost and cloudflared connects outbound.
WebSockets pass through cloudflared automatically. The client connects to `wss://<host>/ws` on HTTPS pages.

## Playing

1. Open the site, create an account (each player makes their own).
2. **My teams** → **New team**: pick 6 different creatures, 4 moves each from its list, and 6 different held
   items. Or press **Random team**. Save.
3. In the lobby choose **Singles** or **Doubles** and a team, then **Random match** — or press **Challenge**
   next to an online player; they accept or decline.
4. Each turn pick a move (and a target in Doubles) or a switch for every active creature. You have 60 seconds.
   If your connection drops, reopen the page within 90 seconds to continue.

## Battle rules (summary)

- Level 50, max IVs, no EVs, neutral nature.
- **Abilities**: each creature can choose one of its real abilities (98 battle-relevant ones are
  implemented — weather setters and speed doublers, immunities like Levitate and Flash Fire,
  Intimidate, Sturdy, Huge Power, Technician, Adaptability, Speed Boost, Poison Heal, Magic Guard,
  Wonder Guard, Prankster, Moxie, ...). Hidden from the opponent until it first activates;
  unimplemented real abilities are simply not offered.
- Order: switches first, then move priority, then speed (paralysis halves speed; ties are random).
- Damage: `floor(floor((floor(2*L/5)+2) * Power * A / D) / 50) + 2`, then spread (0.75x in Doubles when a move
  hits more than one creature), weather, critical (1/24 base, 1.5x, ignores the attacker's lowered attack and the
  defender's raised defense), random 0.85–1.00, STAB 1.5x, type effectiveness, burn (halves physical), item.
  Accuracy, critical hits and type effectiveness are rolled per target. If a single target faints first, the
  move retargets the other opponent.
- Physical moves use Attack/Defense; special moves use Sp. Atk/Sp. Def.
- Accuracy/evasion and stat stages −6..+6, PP, Struggle when out of PP.
- Status: burn (1/16 per turn), poison (1/8 per turn), paralysis (25% to lose the turn), sleep (1–3 turns),
  freeze (20% thaw per turn; a Fire hit thaws). Type immunities apply (Fire can't be burned, etc.).
- Move targets: one opponent, all opponents, all adjacent (ally included), self, ally, whole field.
- Weathers (5 turns): Heatwave (Fire 1.5x, Water 0.5x, no freezing), Downpour (Water 1.5x, Fire 0.5x),
  Duststorm (1/16 chip to non Rock/Ground/Steel, Rock Sp. Def 1.5x), Frostfall (1/16 chip to non-Ice, Ice Def 1.5x).
- Held items (all real, **113**): constant/recurring (Leftovers, Black Sludge, Shell Bell, Big Root,
  Sticky Barb), choice items (Band / Specs / Scarf), amplifiers (Life Orb, Expert Belt, Muscle Band,
  Wise Glasses), crit & accuracy (Scope Lens, Razor Claw, Wide Lens, Bright Powder, Lax Incense),
  survival (Focus Sash once from full HP; Focus Band 10% any HP, repeatable; Air Balloon pops when
  hit; Safety Goggles), triggered boosts (Weakness Policy, Absorb Bulb, Cell Battery, Luminous Moss,
  Power Herb for instant charges), attacker punishment (Rocky Helmet, Jaboca/Rowap Berry), status
  cure berries (Cheri/Chesto/Pecha/Rawst/Aspear/Lum — cure the moment the status lands, single use),
  HP berries (Oran 10 HP, Berry Juice 20 HP, Sitrus ¼ at half; Figy/Wiki/Mago/Aguav/Iapapa ½ at
  one-third), Leppa Berry (PP), pinch-boost berries (Liechi/Ganlon/Salac/Petaya/Apicot below ¼),
  Custap Berry (priority below ¼), hit-response berries (16 resist berries, Kee/Maranga, Enigma,
  Jaboca/Rowap), orbs (Flame/Toxic — end-of-turn self status), stat protection (White Herb once,
  Clear Amulet, Covert Cloak), and the type boosters (18 classics + 16 plates + 4 incenses, 1.2x).
  Real items that need unimplemented mechanics are excluded (Eviolite, species-specific items like
  Light Ball/Soul Dew, flinch items like King's Rock, utility items).
- A player loses when all 6 creatures faint, or on forfeit. The battle engine uses a seeded RNG.

## Battle rules switches (legendary / mythical)

Before every battle request the lobby has two switches: **Block legendary** (the birds, beasts, golems, Swords of Justice, Reshiram, Zekrom, Kyurem, Tapus, Ultra Beasts…) and
**Block mythical** (Mew, Mewtwo, the box-art legends such as Lugia, Kyogre, Dialga, Xerneas, and event mythicals). The full lists are in `shared/src/data/rarity.ts`. They apply to Random match, Challenge and Play vs Bot, and are remembered in the browser.

- **Random match:** only players with the same format *and* the same switches are paired.
- **Challenge:** the rules travel with the challenge; the other player sees them and can only accept with a team that
  satisfies them (otherwise Accept is disabled and the reason is shown).
- **Play vs Bot:** the bot builds its team under the same rules.
- Teams are saved without any rule; a team is checked when a battle is requested. The lobby marks a team
  "(not allowed)" and disables the buttons if it breaks the current switches. The server re-checks everything.
- The active rules are shown in the battle header and recorded in the battle payload.

## Adding a creature

1. Add an entry to `shared/src/data/creatures.ts` (id, name, types, base stats, learnset of at least 10 move ids).
2. Add `client/public/assets/creatures/<id>-front.png` and `<id>-back.png` (96×96), or run `npm run fetch-sprites`
   (official sprites) / `npm run sprites` (original placeholders). Missing images never break the game.
3. `npm test && npm run build && npm run prod:restart`.

New moves and items are also single data entries (`shared/src/data/moves.ts`, `items.ts`). See `ART.md` for the art files.
