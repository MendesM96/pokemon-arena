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

const rows = CREATURE_LIST.flatMap((sp) => (['front', 'back'] as const).map((view) => {
  const file = `client/public/assets/creatures/${sp.id}-${view}.png`;
  const dex = CREATURE_LIST.indexOf(sp) + 1;
  return { file, sp, view, dex };
}));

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

Other assets: no image files besides the creature sprites. UI, type badges and backgrounds are drawn in code;
sound effects are synthesized at runtime with the Web Audio API (\`client/src/sound.ts\`).
`);

console.log(`fetch-sprites: wrote ${written} official sprite(s); ART.md lists ${rows.length} files`);
if (failures.length) {
  console.error('failures:\n' + failures.join('\n'));
  process.exitCode = 1;
}
