import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

// The client runs battles in one long-lived page: the Phaser scene and the DOM battle screen
// are reused across battles, so ANY state scoped to the previous battle must reset when a new
// battle starts (or the old one is re-shown). These checks pin the two reset boundaries:
//   - the admin damage-trace panel starts EMPTY on every battle start (clear, then backfill
//     from that battle's own id — never the previous battle's traces);
//   - the shared scene drops a late/orphaned play() from the previous battle instead of letting
//     its closing sync repaint the new battle's field with the old creatures/HP/damage floats.
// Source-level (the client tests run in a node env — see vitest.config.ts), like pwa.test.ts.

const CLIENT = path.resolve(import.meta.dirname, '..');
const battle = fs.readFileSync(path.join(CLIENT, 'src/ui/battle.ts'), 'utf8');
const scene = fs.readFileSync(path.join(CLIENT, 'src/game/scenes/BattleScene.ts'), 'utf8');
const app = fs.readFileSync(path.join(CLIENT, 'src/ui/app.ts'), 'utf8');

describe('battle state resets when a battle starts or changes', () => {
  it('the trace panel is cleared on every battle start, then backfilled from THAT battle only', () => {
    // onStart: wipe the panel before the (async) backfill...
    expect(battle).toContain('this.traceLog.replaceChildren()');
    // ...and the backfill is keyed by the controller's own battle id, not a cached one.
    expect(battle).toContain('api.adminDamage(this.id)');
    // The backfill append is guarded against a controller that already left the screen.
    expect(battle).toContain('if (this.destroyed || !this.traceLog) return;');
  });

  it('battle messages are routed by battle id (a new battle never feeds the old controller)', () => {
    expect(app).toContain('if (!this.battle || this.battle.id !== m.battleId)');
    expect(app).toContain('if (this.battle?.id === m.battleId) this.battle.onUpdate(m)');
  });

  it('the shared scene stamps which battle the field belongs to on every (re)render', () => {
    // show/showStart route through show(): the field now belongs to THIS battle.
    expect(scene).toContain('this.fieldTag = p.battleId');
  });

  it('clearing the field invalidates everything still animating from the previous battle', () => {
    expect(scene).toContain('this.fieldGen++');
  });

  it('a play() from a previous battle is dropped instead of repainting the current field', () => {
    // The generation/tag are captured at entry and re-checked after every event...
    expect(scene).toMatch(/async play\(events: BattleEvent\[\], finalView: BattleView, tag = this\.fieldTag\) \{\s*\n\s*const gen = this\.fieldGen;/);
    expect(scene).toContain('if (gen !== this.fieldGen || tag !== this.fieldTag) return;');
    // ...and the closing sync (which would repaint the old creatures/HP/damage) is skipped too.
    expect(scene).toMatch(/if \(gen !== this\.fieldGen \|\| tag !== this\.fieldTag\) return;\s*\n\s*this\.sync\(finalView\);/);
  });

  it('the controller hands its own battle id to every play, so late events are identifiable', () => {
    expect(battle).toContain('await scene.play(p.events, p.view, this.id)');
  });
});
