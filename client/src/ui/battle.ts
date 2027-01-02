import type { Game } from 'phaser';
import { FULL_DEX, isAdmin, SHOP_CATALOG, describeRules, natureLabel, natureShort, type BattleEvent, type BattlePayload, type BattleView, type DamageTrace, type ShopInventoryEntry, type ShopItem, type SideChoice, type SlotChoice, type SideId, type TypeName } from '@arena/shared';
import { api } from '../net/api';
import StartGame, { battleScene } from '../game/main';
import type { BattleScene } from '../game/scenes/BattleScene';
import { sfx } from '../sound';
import { shopIcon, spriteImg, TYPE_COLORS } from '../sprites';
import type { App } from './app';
import { TARGET_LABEL } from './editor';
import { confirmBox, h, mount } from './h';

const animSpeed = () => Math.max(0.5, Math.min(10, Number(localStorage.getItem('arena.speed')) || 1));

/** Admin damage-detail rows: how each hit's damage was computed. Client-side gate mirrors the
 *  server's (the server remains the authoritative gate — it strips traces from non-admin
 *  streams, so a non-admin never receives any trace data at all). */
const fmtMult = (m: number): string => {
  const s = (Math.round(m * 1000) / 1000).toString();
  return s;
};

function traceRows(trace: DamageTrace): HTMLElement {
  return h('div', { class: 'trace-steps' }, trace.steps.map((s) => h('div', { class: 'trace-step' },
    h('span', { class: 'trace-label' }, s.label),
    h('span', { class: 'trace-nums' }, `${s.from} → ${s.to}${s.multiplier !== undefined ? ` (×${fmtMult(s.multiplier)})` : ''}${s.detail ? ` — ${s.detail}` : ''}`))));
}

function traceEntry(turn: number, trace: DamageTrace): HTMLElement {
  return h('details', { class: 'trace-entry' },
    h('summary', null,
      h('b', null, trace.move ? (FULL_DEX.moves[trace.move]?.name ?? trace.move) : 'Hit'),
      h('span', { class: 'small muted' }, ` ${turn >= 0 ? `· turn ${turn} ` : ''}· ${trace.attacker} → ${trace.defender} · `),
      h('b', null, `${trace.total} dmg`)),
    traceRows(trace));
}

// One Phaser game is created lazily and reused across battles (its parent div moves between screens).
let game: Game | null = null;
const canvasHost = h('div', { id: 'battle-canvas' });
// The host leaves the page between battles, and Phaser can then keep a stale 0x0 size (a blank battlefield).
// Re-measure whenever the host's own size changes, including when it comes back.
new ResizeObserver(() => {
  if (!game || !canvasHost.clientWidth) return;
  game.scale.getParentBounds();
  game.scale.refresh();
}).observe(canvasHost);

/** Battle screen: Phaser field + DOM controls. Sends only choices; the server decides everything. */
export class BattleController {
  el: HTMLElement;
  private scene: BattleScene | null = null;
  private latest: BattlePayload | null = null;
  private queue: Promise<void> = Promise.resolve();
  private animating = 0;
  private controls = h('div', { class: 'controls', id: 'controls' });
  private header = h('div', { class: 'row' });
  private banner = h('div');
  private log = h('div', { class: 'log', id: 'battle-log' });
  private timer = h('span', { class: 'timer', id: 'timer' });
  private tick: number;
  private picks: SlotChoice[] = [];
  /** The player armed the Mega Evolve toggle for the slot being chosen (sent along with the move pick). */
  private megaArmed = false;
  /** Consumables stocked for this battle (from the run's inventory; the server refreshes them). */
  private items: ShopInventoryEntry[] = [];
  /** The item being used this turn (then its target, then its move slot for Ethers). */
  private itemFor: ShopInventoryEntry | null = null;
  private itemTarget: number | null = null;
  /** The Items picker is open (a controller field: paintControls re-renders must keep it). */
  private showItems = false;
  private result: { winner: SideId | null; reason: string } | null = null;
  /** Set while a gauntlet state waits behind this battle's outcome: once the queued animations
   *  drain, an overlay (Victory!/Defeat + Continue) replaces the result controls; the callback
   *  applies the stashed state. */
  private holdContinue: (() => void) | null = null;
  /** Document-level keydown listener while the Continue overlay is up (Enter/Space confirm). */
  private continueKeys: ((e: KeyboardEvent) => void) | null = null;
  private oppDeadline: number | null = null;
  /** An AI (LLM) opponent is currently thinking about its move (UI cue only). */
  private oppThinking = false;
  /** Admin-only damage-detail panel (hidden information; never rendered for other users). */
  private adminPanel: HTMLElement | null = null;
  private traceLog: HTMLElement | null = null;
  private sentTurn: string | null = null;
  /** True once the controller left the screen: queued animations must not touch the scene anymore. */
  private destroyed = false;

  constructor(private app: App, public id: string) {
    // Admin affordance: the damage-detail log. Non-admins get NOTHING (no element at all).
    if (isAdmin(app.username)) {
      this.traceLog = h('div', { class: 'trace-log', id: 'trace-log' });
      this.adminPanel = h('details', { class: 'trace-panel', id: 'admin-trace' },
        h('summary', { class: 'muted small' }, 'Damage detail (admin)'), this.traceLog);
    }
    this.el = h('div', { class: 'battle' }, this.header, this.banner, canvasHost, this.controls, this.adminPanel, h('details', null, h('summary', { class: 'muted small' }, 'Battle log'), this.log));
    this.tick = window.setInterval(() => this.paintTimer(), 250);
  }

  /** Renders the traces carried by a payload's events (admin panel only). */
  private paintTraces(events: BattleEvent[]) {
    if (!this.adminPanel || !this.traceLog) return;
    let added = false;
    for (const e of events) {
      if (e.t !== 'damage' || !e.trace) continue;
      // Inline entries have no per-event turn (the payload's turn already advanced); the
      // server backfill at battle start provides the real turn numbers.
      this.traceLog.appendChild(traceEntry(-1, e.trace));
      added = true;
    }
    if (added) this.traceLog.scrollTop = this.traceLog.scrollHeight;
  }

  destroy() {
    this.destroyed = true;
    this.clearContinue();
    window.clearInterval(this.tick);
    this.scene?.clearField(); // no particles left simulating behind the lobby
  }

  private async ensureScene(): Promise<BattleScene> {
    if (!game) game = StartGame(canvasHost);
    else requestAnimationFrame(() => game!.scale.refresh());
    if (!this.scene) {
      this.scene = await battleScene(game);
      this.scene.speed = animSpeed();
      if (location.search.includes('debug')) {
        (window as unknown as { __arenaScene?: BattleScene }).__arenaScene = this.scene; // test hook
        // e2e debug hook: the probe's in-page battle driver ranks moves with the same
        // engine math the tests use (calcDamage/calcStats); gameplay code never reads it.
        (window as unknown as { __arenaShared?: typeof import('@arena/shared') }).__arenaShared
          = await import('@arena/shared');
      }
      this.scene.onLog = (line, isTurn) => {
        this.log.appendChild(h('div', { class: isTurn ? 'turn' : '' }, line));
        this.log.scrollTop = this.log.scrollHeight;
      };
    }
    return this.scene;
  }

  // ------------------------------------------------------------------ server messages

  onStart(p: BattlePayload & { resumed?: boolean }) {
    this.latest = p;
    this.items = p.items ?? [];
    this.result = null;
    this.oppDeadline = p.opponentReconnectDeadline;
    // Admin: backfill the panel from the server's trace log (covers a resumed battle too).
    if (this.traceLog) {
      this.traceLog.replaceChildren();
      api.adminDamage(this.id).then((r) => {
        if (this.destroyed || !this.traceLog) return;
        for (const t of r.traces) this.traceLog.appendChild(traceEntry(t.turn, t.trace));
      }).catch(() => { /* admin-only endpoint; no backfill is fine */ });
    }
    this.paintHeader();
    this.paintBanner();
    this.enqueue(async () => {
      const scene = await this.ensureScene();
      await scene.ensureTextures(p.view, p.events);
      // Both leads appear right away; no ball-throwing / send-out animation at the start.
      if (p.events.length) scene.showStart(p);
      else scene.show(p);
    });
  }

  onUpdate(p: BattlePayload) {
    const hadEvents = p.events.length > 0;
    this.latest = p;
    this.items = p.items ?? []; // the server refreshes the stocked items every turn
    if (hadEvents) this.oppThinking = false; // a resolved turn ends any thinking cue
    if (!hadEvents) {
      if (!this.animating) this.paintControls();
      return;
    }
    this.picks = [];
    this.megaArmed = false;
    this.showItems = false;
    this.itemFor = null;
    this.itemTarget = null;
    // A resolved update means a fresh decision window: a turn can pause for a replacement choice
    // more than once (two U-turns in one turn), and each pause reuses the turn:phase key.
    this.sentTurn = null;
    this.enqueue(async () => {
      const scene = await this.ensureScene();
      // The battle id rides along: if the shared scene has moved to another battle by the time
      // this play runs (destroy mid-animation, a fast rematch), its events must not repaint it.
      await scene.play(p.events, p.view, this.id);
    });
    this.paintTraces(p.events);
  }

  onOpponentStatus(connected: boolean, deadline: number | null) {
    this.oppDeadline = connected ? null : deadline;
    this.paintBanner();
  }

  /** The AI opponent started/stopped thinking about its move. */
  onOpponentThinking(thinking: boolean) {
    this.oppThinking = thinking;
    if (!this.animating) this.paintControls();
  }

  /** The server rejected something (e.g. a stale choice): let the player choose again. */
  onError() {
    this.sentTurn = null;
    this.picks = [];
    this.megaArmed = false;
    this.showItems = false;
    this.itemFor = null;
    this.itemTarget = null;
    if (!this.animating) this.paintControls();
  }

  onEnd(winner: SideId | null, reason: string) {
    this.result = { winner, reason };
    this.enqueue(async () => {});
  }

  /** A gauntlet state is waiting behind this battle's outcome (the app stashed it): when the
   *  queued animations drain, the Continue overlay takes the screen instead of the usual
   *  result controls. Calling this re-paints immediately when nothing is animating. */
  holdForContinue(onContinue: () => void) {
    this.holdContinue = onContinue;
    if (!this.animating) this.paintControls();
  }

  private clearContinue() {
    this.holdContinue = null;
    if (this.continueKeys) {
      document.removeEventListener('keydown', this.continueKeys);
      this.continueKeys = null;
    }
    document.getElementById('battle-continue')?.remove();
  }

  /** The outcome moment is done: a centered card over a dimmed backdrop — "Victory!" (orange)
   *  or "Defeat" (red) — with a single phone-first Continue button; Enter or Space also works. */
  private paintContinue() {
    if (!this.holdContinue || document.getElementById('battle-continue')) return;
    const won = !!this.result && this.result.winner !== null && this.result.winner === this.latest?.you;
    const overlay = h('div', { class: `continue-back ${won ? 'victory' : 'defeat'}`, id: 'battle-continue' },
      h('div', { class: 'continue-card' },
        h('h2', { class: `continue-title ${won ? 'win' : 'lose'}` }, won ? 'Victory!' : 'Defeat'),
        h('button', {
          id: 'btn-battle-continue',
          onclick: () => { sfx.click(); this.doContinue(); },
        }, 'Continue')));
    this.el.appendChild(overlay);
    this.continueKeys = (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      sfx.click();
      this.doContinue();
    };
    document.addEventListener('keydown', this.continueKeys);
    (overlay.querySelector('#btn-battle-continue') as HTMLElement | null)?.focus();
  }

  private doContinue() {
    const apply = this.holdContinue;
    this.clearContinue();
    apply?.();
  }

  private enqueue(fn: () => Promise<void>) {
    this.animating++;
    this.paintControls();
    this.queue = this.queue.then(() => (this.destroyed ? undefined : fn())).catch((e) => console.error(e)).finally(() => {
      this.animating--;
      if (!this.animating) this.paintControls();
    });
  }

  // ------------------------------------------------------------------ UI

  private paintHeader() {
    const p = this.latest!;
    mount(this.header,
      h('h2', { class: 'grow' }, `${p.names[p.you]} vs ${p.names[1 - p.you]}`, h('span', { class: 'muted small' }, ` · ${p.format === 'doubles' ? 'Doubles' : 'Singles'}`), (p.rules.blockLegendary || p.rules.blockMythical || !!p.rules.regions?.length || p.rules.customMechanics) ? h('span', { class: 'rulesbadge', id: 'rules-badge' }, ` · ${describeRules(p.rules)}`) : null),
      h('button', {
        class: 'ghost small', id: 'btn-speed', title: 'Animation speed',
        onclick: (e: Event) => {
          const next = animSpeed() >= 2 ? 1 : 2;
          localStorage.setItem('arena.speed', String(next));
          if (this.scene) this.scene.speed = next;
          (e.target as HTMLElement).textContent = `${next}x`;
        },
      }, `${animSpeed()}x`),
      h('button', {
        class: 'ghost small', id: 'btn-forfeit',
        onclick: async () => {
          if (this.result) return this.app.leaveBattle();
          if (await confirmBox('Forfeit this battle?', 'Forfeit')) this.app.socket?.send({ t: 'forfeit', battleId: this.id });
        },
      }, 'Forfeit'));
  }

  private paintBanner() {
    mount(this.banner, this.oppDeadline && !this.result
      ? h('div', { class: 'panel', style: 'border-color:var(--bad);padding:8px' }, 'Your opponent disconnected. They forfeit in ', h('b', { id: 'opp-countdown' }, ''), ' unless they come back.')
      : null);
  }

  private paintTimer() {
    const d = this.latest?.deadline;
    const left = d ? Math.max(0, Math.ceil((d - Date.now()) / 1000)) : null;
    this.timer.textContent = left === null ? '' : `${left}s`;
    this.timer.className = `timer${left !== null && left <= 10 ? ' low' : ''}`;
    const oc = document.getElementById('opp-countdown');
    if (oc && this.oppDeadline) oc.textContent = `${Math.max(0, Math.ceil((this.oppDeadline - Date.now()) / 1000))}s`;
  }

  private paintControls() {
    const p = this.latest;
    if (!p) return;
    // Let the last animations finish before revealing the result.
    if (this.animating) {
      mount(this.controls, h('div', { class: 'prompt muted' }, h('span', null, '...'), this.timer));
      return;
    }
    if (this.result) {
      // A gauntlet outcome is waiting behind this battle: the Continue overlay (painted over
      // the canvas, once the animations above have drained) replaces the result controls.
      if (this.holdContinue) return this.paintContinue();
      const { winner, reason } = this.result;
      const won = winner === p.you;
      mount(this.controls,
        h('div', { class: 'prompt' }, h('span', { id: 'result', class: won ? 'ok' : winner === null ? '' : 'err' },
          winner === null ? "It's a draw!" : won ? `You won!${reason === 'forfeit' ? ' (opponent forfeited)' : ''}` : `You lost${reason === 'forfeit' ? ' (forfeit)' : ''}.`)),
        h('button', { id: 'btn-back-lobby', onclick: () => this.app.leaveBattle() }, 'Back to lobby'));
      this.paintHeader();
      return;
    }
    const req = p.request;
    const turnKey = `${req.turn}:${req.phase}`;
    if (req.wait || p.chosen || this.sentTurn === turnKey) {
      const partner = req.slots.some((s, i) => s.needed && !this.owns(i));
      // Slots locked into a charge or recharge turn get no menu: say why nothing is being asked.
      const locked = req.slots.flatMap((s, i) => {
        if (!this.owns(i) || (!s.charging && !s.recharging)) return [];
        const name = p.view.sides[p.you].team.find((x) => x.teamIndex === s.teamIndex)?.name ?? 'Your creature';
        return [s.charging ? `${name} is unleashing ${s.charging}.` : `${name} must recharge.`];
      }).join(' ');
      const status = this.oppThinking ? 'Opponent is thinking…'
        : req.wait ? 'Waiting for your opponent...'
        : partner ? (p.chosen ? 'Choice sent — waiting for your partner & the other side...' : 'Waiting for your partner to choose...')
        : 'Choice sent. Waiting for your opponent...';
      const text = locked ? `${locked} ${status}` : status;
      mount(this.controls, h('div', { class: 'prompt muted', id: 'waiting' }, h('span', null, text), this.timer));
      return;
    }
    // Next slot that still needs a choice — only the slots THIS user owns.
    const slotIdx = req.slots.findIndex((s, i) => s.needed && !this.picks[i] && this.owns(i));
    // Everything this user owns is picked: submit right away (partner slots go out as
    // passes — their client submits their own pick; the side resolves when all seats are in).
    if (slotIdx < 0) return this.submit();
    this.paintSlot(slotIdx);
  }

  /** True when this user controls the slot at index `i` of their side's request. */
  private owns(i: number): boolean {
    const p = this.latest;
    if (!p || !p.mine) return true; // plain battles: every slot of the side is yours
    return p.mine.includes(p.request.slots[i].slot);
  }

  private paintSlot(slotIdx: number) {
    const p = this.latest!;
    const req = p.request;
    const slot = req.slots[slotIdx];
    const mine = p.view.sides[p.you];
    const c = mine.team.find((x) => x.teamIndex === slot.teamIndex);
    const takenSwitches = new Set(this.picks.filter((x): x is Extract<SlotChoice, { type: 'switch' }> => x?.type === 'switch').map((x) => x.to));
    const bench = req.switchTargets.filter((t) => !takenSwitches.has(t)).map((t) => mine.team.find((x) => x.teamIndex === t)!);
    const back = this.picks.some(Boolean)
      ? h('button', { class: 'ghost small', onclick: () => { this.picks = []; this.megaArmed = false; this.paintControls(); } }, 'Back')
      : null;

    const benchGrid = (title: string) => h('div', null,
      h('div', { class: 'muted small', style: 'margin:6px 0' }, title),
      h('div', { class: 'benchgrid' }, bench.map((b) => h('button', {
        class: 'benchbtn', id: `switch-${b.species}`,
        onclick: () => this.pick(slotIdx, { type: 'switch', to: b.teamIndex }),
      }, spriteImg(b.species, 'front', 'sprite', b.gender), h('span', null, h('b', null, b.name), h('br'), h('span', { class: 'small' }, `${b.hp}/${b.maxHp}${b.status ? ' · ' + b.status : ''}`))))));

    if (slot.forceSwitch) {
      mount(this.controls,
        h('div', { class: 'prompt' }, h('span', null, `Choose a creature to send in${req.slots.length > 1 ? ` (position ${slotIdx + 1})` : ''}`), h('span', { class: 'row' }, back, this.timer)),
        benchGrid('Your team'));
      return;
    }

    let showBench = false;
    const moveGrid = slot.struggle
      ? h('div', { class: 'movegrid' }, h('button', { class: 'movebtn', style: `background:${TYPE_COLORS.Normal}`, id: 'move-struggle', onclick: () => this.pick(slotIdx, { type: 'move', move: 0 }) }, 'Struggle', h('span', { class: 'meta' }, 'No PP left')))
      : h('div', { class: `movegrid${this.megaArmed ? ' armed' : ''}` }, slot.moves.map((m) => {
          const md = FULL_DEX.moves[m.id];
          return h('button', {
            class: 'movebtn', id: `move-${m.id}`, disabled: m.disabled,
            style: `background:${TYPE_COLORS[m.type as TypeName]}`,
            title: md.description,
            onclick: () => this.chooseMove(slotIdx, m.index),
          }, h('span', null, m.name), h('span', { class: 'meta' }, `${m.type} · ${m.pp}/${m.maxPp} PP${md.power ? ` · ${md.power}` : ''} · ${TARGET_LABEL[md.target]}${md.relay && c?.relay ? ' · RELAY +50%' : ''}`));
        }));
    const benchHost = h('div');
    const itemHost = h('div');

    /** Battle validity mirror of the engine's checks, so useless item picks are disabled.
     *  Confusion (a volatile, from the view's confusedTurns) counts as a status a
     *  cure-any item (Full Heal, Full Restore) may target. */
    const itemValidTarget = (item: ShopItem, c: BattleView['sides'][number]['team'][number]): boolean => {
      const confused = (c.confusedTurns ?? 0) > 0;
      switch (item.kind) {
        case 'hp': return !c.fainted && (c.hp < c.maxHp || (item.cures !== undefined && (c.status !== null || (item.cures === null && confused))));
        case 'pp': return !c.fainted && c.moves.some((m) => (m.pp ?? 0) < FULL_DEX.moves[m.id].pp);
        case 'status': return !c.fainted && ((c.status !== null && (!item.cures || item.cures === c.status)) || (item.cures === null && confused));
        case 'revive': return c.fainted;
      }
    };

    // The consumable picker: item → target (→ move slot, for Ethers). Using an item is the
    // turn's action — the request it sends is `{ type: 'item' }` instead of a move.
    const itemPanel = () => {
      if (!this.itemFor) {
        return h('div', null,
          h('div', { class: 'muted small', style: 'margin:6px 0' }, 'Use which item? (it takes this turn)'),
          h('div', { class: 'benchgrid' }, this.items.map((e) => {
            const item = SHOP_CATALOG[e.item];
            return h('button', { class: 'benchbtn itembtn', onclick: () => { this.itemFor = e; this.itemTarget = null; this.paintControls(); } },
              shopIcon(e.item, 'itemicon'),
              h('span', null, h('b', null, item.name), h('br'), h('span', { class: 'small muted' }, item.effect)));
          })));
      }
      const item = SHOP_CATALOG[this.itemFor.item];
      if (this.itemTarget === null) {
        const targets = mine.team.map((c) => h('button', {
          class: 'benchbtn', id: `itemtarget-${c.teamIndex}`, disabled: !itemValidTarget(item, c),
          title: itemValidTarget(item, c) ? item.effect : 'No effect on this creature',
          onclick: () => {
            if (item.kind === 'pp' && item.scope === 'one') { this.itemTarget = c.teamIndex; this.paintControls(); return; }
            this.pick(slotIdx, { type: 'item', item: this.itemFor!.item, target: c.teamIndex });
          },
        }, spriteImg(c.species, 'front', 'sprite', c.gender),
        h('span', null, h('b', null, c.name), h('br'), h('span', { class: 'small' }, `${c.hp}/${c.maxHp}${c.status ? ' · ' + c.status : ''}${c.fainted ? ' · fainted' : ''}`))));
        return h('div', null,
          h('div', { class: 'muted small', style: 'margin:6px 0' }, `${item.name}: use on which creature?`),
          h('div', { class: 'benchgrid' }, targets));
      }
      const target = mine.team.find((x) => x.teamIndex === this.itemTarget)!;
      const moves = target.moves.map((m, j) => h('button', {
        class: 'movebtn', id: `itemmove-${j}`, disabled: (m.pp ?? 0) >= FULL_DEX.moves[m.id].pp,
        onclick: () => this.pick(slotIdx, { type: 'item', item: this.itemFor!.item, target: this.itemTarget!, move: j }),
      }, h('span', null, FULL_DEX.moves[m.id].name), h('span', { class: 'meta' }, `${m.pp}/${FULL_DEX.moves[m.id].pp} PP`)));
      return h('div', null,
        h('div', { class: 'muted small', style: 'margin:6px 0' }, `${item.name} on ${target.name}: refill which move?`),
        h('div', { class: 'movegrid' }, moves));
    };

    const megaBtn = this.megaButton(slotIdx);
    // Team-battle rooms: show who controls each slot of the side (the partner's is view-only).
    const ownersStrip = p.owners && p.owners.length > 1
      ? h('div', { class: 'muted small', id: 'slot-owners' },
          p.owners.map((o, i) => `${i === 0 ? 'Left' : 'Right'} slot: ${p.mine?.includes(i) ? 'you' : `${o ?? '?'} (view-only — controlled by ${o ?? '?'})`}`).join(' · '))
      : null;
    const switchBtn = h('button', {
      class: 'ghost', id: 'btn-switch',
      disabled: !bench.length || slot.trapped,
      title: slot.trapped ? 'This creature is trapped and cannot switch out' : '',
      onclick: () => {
        showBench = !showBench;
        if (showBench) { this.showItems = false; this.itemFor = null; }
        mount(itemHost, null);
        mount(benchHost, showBench ? benchGrid('Switch to:') : null);
      },
    }, slot.trapped ? 'Trapped!' : `Switch (${bench.length})`);
    const itemsBtn = h('button', {
      class: 'ghost', id: 'btn-items',
      // Blocked when nothing is stocked (consumables come from the run's between-battle mart).
      disabled: !this.items.length || slot.forceSwitch,
      title: !this.items.length ? 'No consumables stocked — the shop opens between battles' : 'Use a stocked consumable (it takes this turn)',
      onclick: () => {
        this.showItems = !this.showItems;
        if (this.showItems) { this.itemFor = null; this.itemTarget = null; }
        mount(benchHost, null);
        mount(itemHost, this.showItems ? itemPanel() : null);
      },
    }, `Items (${this.items.length})`);
    mount(this.controls,
      ownersStrip,
      h('div', { class: 'prompt' }, h('span', { id: 'prompt' }, `What will ${c?.name ?? 'your creature'} do?${req.slots.length > 1 ? (slotIdx === 0 ? ' (left)' : ' (right)') : ''}`),
        c?.nature ? h('span', { class: 'badge naturebadge', id: 'nature-tag', title: `Nature: ${natureLabel(c.nature)} — one stat is raised 10%, one lowered 10% at Lv50` }, natureShort(c.nature)) : null,
        h('span', { class: 'row' }, back, this.timer)),
      this.showItems ? itemPanel() : moveGrid,
      h('div', { class: 'row', style: 'margin-top:8px' }, megaBtn, switchBtn, itemsBtn),
      h('div', null, benchHost, itemHost));
  }

  /** Doubles: a single-target move asks what to aim at — either foe, or the user's own ally
   *  (official rule: any adjacent creature; e.g. Soak / Simple Beam on the partner). */
  private chooseMove(slotIdx: number, move: number) {
    const p = this.latest!;
    const m = p.request.slots[slotIdx].moves[move];
    const foeSide = p.view.sides[1 - p.you];
    const foes = foeSide.active
      .map((idx, slot) => ({ slot, c: idx === null ? undefined : foeSide.team.find((x) => x.teamIndex === idx) }))
      .filter((f) => f.c && !f.c.fainted);
    // The partner on this slot's own side (view-only control; the slot still belongs to the side).
    const mySide = p.view.sides[p.you];
    const mySlot = p.request.slots[slotIdx].slot;
    const ally = mySlot === 1 ? mySide.active[0] : mySide.active[1];
    const allyC = ally === null ? undefined : mySide.team.find((x) => x.teamIndex === ally);
    if (p.format !== 'doubles' || m.target !== 'opponent' || (foes.length < 2 && !allyC)) {
      this.pick(slotIdx, { type: 'move', move, target: foes[0]?.slot });
      return;
    }
    sfx.click();
    const md = FULL_DEX.moves[m.id];
    const button = (target: number | 'ally', c: (typeof foes)[number]['c'], label: string) => h('button', {
      class: 'benchbtn targetbtn', id: `target-${target}`,
      onclick: () => this.pick(slotIdx, { type: 'move', move, target }),
    }, spriteImg(c!.species, 'front', 'sprite', c!.gender),
    h('span', null, h('b', null, c!.name), h('br'), h('span', { class: 'small' }, `${label} · ${Math.round((100 * c!.hp) / c!.maxHp)}% HP`)));
    const group = (side: 'foes' | 'ally', title: string, buttons: HTMLElement[]) =>
      h('div', { class: `tgt-group tgt-${side}`, role: 'group', 'aria-label': title },
        h('div', { class: 'tgt-title' }, title),
        h('div', { class: 'benchgrid' }, buttons));
    mount(this.controls,
      h('div', { class: 'prompt' }, h('span', { id: 'prompt' }, `${md.name}: choose a target`), h('span', { class: 'row' },
        h('button', { class: 'ghost small', onclick: () => this.paintControls() }, 'Back'), this.timer)),
      // Opponents always on top, the partner always at the bottom — on every screen width.
      h('div', { class: 'tgt-pick' },
        foes.length ? group('foes', 'Opponents', foes.map((f) => button(f.slot, f.c, f.slot === 0 ? 'Left' : 'Right'))) : null,
        allyC ? group('ally', 'Your ally', [button('ally', allyC, 'Partner')]) : null));
  }

  private pick(slotIdx: number, choice: SlotChoice) {
    sfx.click();
    // Mega Evolve rides on the move pick (the server re-validates it: stone, species, one per player per battle).
    const slot = this.latest?.request.slots[slotIdx];
    this.picks[slotIdx] = choice.type === 'move' && this.megaArmed && slot?.mega === 'available' ? { ...choice, mega: true } : choice;
    this.megaArmed = false;
    this.paintControls();
  }

  /** The Mega Evolve control: a toggle when available, a disabled note when spent or not applicable. */
  private megaButton(slotIdx: number): HTMLElement {
    const slot = this.latest!.request.slots[slotIdx];
    if (slot.mega === 'none') return h('span', { class: 'muted small', id: 'mega-state', title: 'This creature cannot Mega Evolve' }, 'Mega Evolution: n/a');
    if (slot.mega === 'used') return h('button', { class: 'ghost megabtn', id: 'btn-mega', disabled: true, title: 'Your one Mega Evolution this battle is spent' }, 'Mega Evolution used');
    // Doubles: one Mega per turn, so a second slot cannot arm it once the other slot picked it.
    const takenByOther = this.picks.some((x, i) => i !== slotIdx && x?.type === 'move' && x.mega);
    if (takenByOther) return h('button', { class: 'ghost megabtn', id: 'btn-mega', disabled: true, title: 'Only one Mega Evolution per turn' }, 'Mega Evolve');
    return h('button', {
      class: `megabtn${this.megaArmed ? ' on' : ''}`, id: 'btn-mega', 'aria-pressed': String(this.megaArmed),
      'data-sfx': 'off', // the arm toggle plays its own charging chirp — no layered tick
      title: 'Mega Evolve this creature before it moves (one per battle)',
      onclick: () => { sfx.megaArm(); this.megaArmed = !this.megaArmed; this.paintControls(); },
    }, this.megaArmed ? 'Mega Evolve: ON (pick a move)' : 'Mega Evolve');
  }

  private submit() {
    const p = this.latest!;
    // A partner-controlled slot is always a pass in this user's side array — the server
    // rejects anything else, and the partner's own client submits their pick.
    const choice: SideChoice = p.request.slots.map((s, i) => (s.needed ? (this.owns(i) ? this.picks[i] : { type: 'pass' }) : { type: 'pass' }));
    this.app.socket?.send({ t: 'choose', battleId: this.id, turn: p.request.turn, choice });
    this.sentTurn = `${p.request.turn}:${p.request.phase}`;
    this.picks = [];
    this.paintControls();
  }
}
