// Regenerates e2e/kanto-species.json (Gen I species ids) from the shared generation table.
// Usage: npx tsx tools/gen-kanto-species.ts
import fs from 'node:fs';
import { CREATURE_LIST, GENERATIONS } from '../shared/src/data/index';

const kanto = GENERATIONS[0]!;
const ids = CREATURE_LIST.slice(kanto.first, kanto.last + 1).map((s) => s.id);
fs.writeFileSync('e2e/kanto-species.json', JSON.stringify(ids));
console.log(`wrote e2e/kanto-species.json with ${ids.length} ids`);
