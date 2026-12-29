// The trainer assets behind the challenge band: every opponent's `image` must point at a real
// file in client/public/assets/trainers (Showdown portrait or code-drawn Type Master emblem).
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CHALLENGES } from '@arena/shared';

const TRAINERS = path.resolve(import.meta.dirname, '../../client/public/assets/trainers');

describe('challenge trainer assets', () => {
  it('every opponent has a portrait or emblem file on disk', () => {
    const files = new Set(fs.readdirSync(TRAINERS));
    expect(files.size).toBeGreaterThan(80);
    for (const ch of CHALLENGES) {
      for (const opp of ch.opponents) {
        expect(opp.image, `${ch.id}/${opp.name}`).toMatch(/^\/assets\/trainers\/.+\.png$/);
        const file = opp.image!.split('/').pop()!;
        expect(files.has(file), `missing asset ${file} (${ch.id}/${opp.name})`).toBe(true);
      }
    }
  });
});
