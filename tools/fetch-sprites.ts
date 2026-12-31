// Downloads the official Pokémon battle sprites for the 151 Kanto species from the
// PokeAPI sprites project (https://github.com/PokeAPI/sprites) and writes them over the
// placeholder PNGs, keeping the game's file names (<id>-front.png / <id>-back.png, 96x96).
// Then it rewrites ART.md.
//
// The sprites are Nintendo/Game Freak/Creatures artwork, fetched from PokeAPI's mirror.
// Only for this private, non-commercial game.
//
// Usage: npm run fetch-sprites   (re-run any time to refresh)
import fs from 'node:fs';
import path from 'node:path';
import { CREATURE_LIST } from '../shared/src/index';
import { ITEM_ICON_SECTION } from './item-icons-lib';
import { writeSpriteHashes } from './write-sprite-hashes';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'client/public/assets/creatures');
const BASE = 'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon';

/** PNG IHDR width/height (big-endian at bytes 16..24). */
function pngSize(buf: Buffer): [number, number] {
  return [buf.readUInt32BE(16), buf.readUInt32BE(20)];
}

let written = 0;
const failures: string[] = [];
for (let i = 0; i < CREATURE_LIST.length; i++) {
  const sp = CREATURE_LIST[i]!;
  const dex = i + 1; // CREATURE_LIST is in Kanto dex order
  for (const view of ['front', 'back'] as const) {
    const url = view === 'front' ? `${BASE}/${dex}.png` : `${BASE}/back/${dex}.png`;
    const file = path.join(OUT, `${sp.id}-${view}.png`);
    const res = await fetch(url);
    if (!res.ok) {
      failures.push(`${sp.id} (${url}): HTTP ${res.status}`);
      continue;
    }
    const buf = Buffer.from(await res.arrayBuffer());
    const [w, h] = pngSize(buf);
    if (w !== 96 || h !== 96) {
      failures.push(`${sp.id} (${url}): unexpected size ${w}x${h}`);
      continue;
    }
    fs.writeFileSync(file, buf);
    written++;
  }
}

writeSpriteHashes(OUT, CREATURE_LIST);

// Mega/Primal formes (PokeAPI sprite ids are the forme's own national-dex-like ids > 10000).
import { MEGAS } from '../shared/src/index';
import { createRequire } from 'node:module';
void createRequire;
const FORM_ID: Record<string, number> = {
  'venusaur-mega': 10033, 'charizard-mega-x': 10034, 'charizard-mega-y': 10035, 'blastoise-mega': 10036,
  'alakazam-mega': 10037, 'gengar-mega': 10038, 'kangaskhan-mega': 10039, 'pinsir-mega': 10040,
  'gyarados-mega': 10041, 'aerodactyl-mega': 10042, 'mewtwo-mega-x': 10043, 'mewtwo-mega-y': 10044,
  'ampharos-mega': 10045, 'scizor-mega': 10046, 'heracross-mega': 10047, 'houndoom-mega': 10048,
  'tyranitar-mega': 10049, 'blaziken-mega': 10050, 'gardevoir-mega': 10051, 'mawile-mega': 10052,
  'aggron-mega': 10053, 'medicham-mega': 10054, 'manectric-mega': 10055, 'banette-mega': 10056,
  'absol-mega': 10057, 'garchomp-mega': 10058, 'lucario-mega': 10059, 'abomasnow-mega': 10060,
  'latias-mega': 10062, 'latios-mega': 10063, 'swampert-mega': 10064, 'sceptile-mega': 10065,
  'sableye-mega': 10066, 'altaria-mega': 10067, 'gallade-mega': 10068, 'audino-mega': 10069,
  'sharpedo-mega': 10070, 'slowbro-mega': 10071, 'steelix-mega': 10072, 'pidgeot-mega': 10073,
  'glalie-mega': 10074, 'diancie-mega': 10075, 'metagross-mega': 10076, 'kyogre-primal': 10077,
  'groudon-primal': 10078, 'rayquaza-mega': 10079, 'camerupt-mega': 10087, 'lopunny-mega': 10088,
  'salamence-mega': 10089, 'beedrill-mega': 10090,
  'zacian-crowned': 10188, 'zamazenta-crowned': 10189,
};
for (const [megaId, formId] of Object.entries(FORM_ID)) {
  for (const view of ['front', 'back'] as const) {
    const url = view === 'front' ? `${BASE}/${formId}.png` : `${BASE}/back/${formId}.png`;
    const file = path.join(OUT, `${megaId}-${view}.png`);
    const res = await fetch(url);
    if (!res.ok) {
      failures.push(`${megaId} (${url}): HTTP ${res.status}`);
      continue;
    }
    fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
    written++;
  }
}

// Gendered sprites: the stat-forme species' female formes (PokeAPI forme ids > 10000) and the
// cosmetic female variants (PokeAPI's female/ folder, same dex number as the species).
// Sources are the official sprites (Nintendo / Game Freak / Creatures) via the PokeAPI sprites
// mirror, same as the rest; used in this private, non-commercial game only.
import { FEMALE_SPRITES, GENDER_FORME_IDS } from '../shared/src/data/genders';
import { GENDER_FORME_SPECIES } from '../shared/src/data/genders';
/** PokeAPI sprite id of each female forme (forme ids are > 10000, not dex numbers). */
const FEMALE_FORME_ID: Record<string, number> = {
  'meowstic-female': 10025,
  'indeedee-female': 10186,
  'basculegion-female': 10248,
  'oinkologne-female': 10254,
};
/** Cosmetic female variants use the species' own dex number in the female/ folder. */
const FEMALE_SPRITE_DEX: Record<string, number> = { 'frillish-female': 592, 'jellicent-female': 593, 'unfezant-female': 521, 'pyroar-female': 668 };
for (const id of GENDER_FORME_IDS) {
  const formId = FEMALE_FORME_ID[id];
  if (!formId) throw new Error(`female forme ${id} has no PokeAPI sprite id`);
  for (const view of ['front', 'back'] as const) {
    const url = view === 'front' ? `${BASE}/${formId}.png` : `${BASE}/back/${formId}.png`;
    const file = path.join(OUT, `${id}-${view}.png`);
    const res = await fetch(url);
    if (!res.ok) {
      failures.push(`${id} (${url}): HTTP ${res.status}`);
      continue;
    }
    fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
    written++;
  }
}
for (const [artId, dex] of Object.entries(FEMALE_SPRITE_DEX)) {
  if (!Object.values(FEMALE_SPRITES).includes(artId)) throw new Error(`female sprite ${artId} is not in FEMALE_SPRITES`);
  for (const view of ['front', 'back'] as const) {
    const url = view === 'front' ? `${BASE}/female/${dex}.png` : `${BASE}/back/female/${dex}.png`;
    const file = path.join(OUT, `${artId}-${view}.png`);
    const res = await fetch(url);
    if (!res.ok) {
      failures.push(`${artId} (${url}): HTTP ${res.status}`);
      continue;
    }
    fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
    written++;
  }
}

const rows = CREATURE_LIST.flatMap((sp) => (['front', 'back'] as const).map((view) => {
  const file = `client/public/assets/creatures/${sp.id}-${view}.png`;
  const dex = CREATURE_LIST.indexOf(sp) + 1;
  return { file, sp, view, dex };
}));

// The gender sprite files (stat-forme female formes + cosmetic female variants), listed
// together with the species files above.
const GENDER_ROWS = [...GENDER_FORME_IDS, ...new Set(Object.values(FEMALE_SPRITES))]
  .flatMap((id) => (['front', 'back'] as const).map((view) => `| \`client/public/assets/creatures/${id}-${view}.png\` | ${id} | ${view} | 96×96 |`));

fs.writeFileSync(path.join(ROOT, 'ART.md'), `# Art

## Pokémon sprites

The battle sprites are the **official Pokémon sprites** (Nintendo / Game Freak / Creatures), fetched from the
[PokeAPI sprites](https://github.com/PokeAPI/sprites) project with \`tools/fetch-sprites.ts\` (\`npm run fetch-sprites\`).
They are used in this private, non-commercial game only.

- Format: PNG, **96×96 pixels** — the default battle sprites (\`sprites/pokemon/<dex>.png\` for the front view
  and \`sprites/pokemon/back/<dex>.png\` for the back view), so no client changes were needed.
- Front sprites are shown for the opponent's creatures; back sprites for your own.
- Missing or broken images never break the game: the battle scene and the team builder fall back to a
  coloured placeholder with the creature's initial.
- Re-run \`npm run fetch-sprites\` to refresh them. Every sprite file name also carries a content-hash
  version (\`?v=…\`, generated into \`client/src/sprite-hashes.ts\`) so browsers pick up sprite changes
  without manual cache clearing. If you ever want the original generated placeholders back,
  run \`npm run sprites -- --force\` (chunky 32×32 pixel art scaled 3×, made by \`tools/make-sprites.ts\`) —
  note that it also rewrites this file and overwrites the downloaded sprites.

## Files (${rows.length})

| File | Creature (dex no.) | View | Size |
| --- | --- | --- | --- |
${rows.map((r) => `| \`${r.file}\` | ${r.sp.name} (#${r.dex}) | ${r.view} | 96×96 |`).join('\n')}

## Gender sprites (${GENDER_ROWS.length})

Female forme sprites for the stat-split species (Meowstic ♀ = PokeAPI forme 10025, Indeedee ♀ = 10186,
Basculegion ♀ = 10248, Oinkologne ♀ = 10254) and the cosmetic female variants (Frillish ♀, Jellicent ♀,
Unfezant ♀, Pyroar ♀ — PokeAPI's \`female/<dex>.png\` and \`back/female/<dex>.png\` for the species' dex
number). Same source and attribution as the list above: official artwork (Nintendo / Game Freak /
Creatures) via the PokeAPI sprites mirror, private non-commercial use. Cosmetic-gender species without a
female asset on the mirror show the normal sprite (none of the four listed ones are affected).

| File | Creature | View | Size |
| --- | --- | --- | --- |
${GENDER_ROWS.join('\n')}

Other assets: creature sprites only. Item icons are generated by \`tools/make-item-icons.ts\`.

${ITEM_ICON_SECTION}

UI, type badges and backgrounds are drawn in code;
sound effects are synthesized at runtime with the Web Audio API (\`client/src/sound.ts\`).
`);

console.log(`fetch-sprites: wrote ${written} official sprite(s); ART.md lists ${rows.length} + ${GENDER_ROWS.length} files`);
if (failures.length) {
  console.error('failures:\n' + failures.join('\n'));
  process.exitCode = 1;
}
