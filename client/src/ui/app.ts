import { NO_RULES, isAiLevel, parseRules, type AiLevel, type Format, type GauntletView, type OnlineUser, type SavedTeam, type ServerMessage, type TeamRules } from '@arena/shared';
import { api, ApiError, session } from '../net/api';
import { Socket } from '../net/socket';
import { installUiSounds, isMuted, setMuted, sfx } from '../sound';
import { BattleController } from './battle';
import { renderEditor } from './editor';
import { renderGauntlet } from './gauntlet';
import { h, mount, toast } from './h';
import { renderLobby } from './lobby';
import { renderLogin } from './login';
import { renderTeams } from './teams';

export type Screen = 'login' | 'lobby' | 'teams' | 'editor' | 'battle' | 'gauntlet';

/** Top-level client state and navigation. */
export class App {
  socket: Socket | null = null;
  username: string | null = null;
  teams: SavedTeam[] = [];
  /** The lobby switches: which creature classes to block in the NEXT battle you request. */
  rules: TeamRules = NO_RULES;
  online: OnlineUser[] = [];
  queued: { format: Format; rules: TeamRules } | null = null;
  outgoing: { to: string; format: Format; rules: TeamRules } | null = null;
  incoming: { from: string; format: Format; rules: TeamRules }[] = [];
  format: Format = (localStorage.getItem('arena.format') as Format) || 'singles';
  /**
   * Custom-mechanics CONTENT visibility (client-side only, like the mute toggle): when on,
   * custom items appear in the editor's item picker (with a CUSTOM badge) and custom content
   * is labelled as not belonging to the real games. It never affects battles — a battle's
   * custom mechanics come from the lobby checkbox in the rules, not from this setting.
   */
  custom: boolean = localStorage.getItem('arena.custom') === '1';
  botLevel: 'normal' | 'hard' = localStorage.getItem('arena.bot') === 'normal' ? 'normal' : 'hard';
  /** Which LLM brain the "AI challenge" uses. */
  brain: 'glm' | 'qwen' = localStorage.getItem('arena.brain') === 'qwen' ? 'qwen' : 'glm';
  /** Difficulty of the "AI challenge". */
  aiLevel: AiLevel = ((v) => (isAiLevel(v) ? v : 'rookie'))(localStorage.getItem('arena.ailevel'));
  selectedTeam: string | null = localStorage.getItem('arena.team');
  /** Coin balance, refreshed from the server (topbar + gauntlet shop). */
  wallet: number | null = null;
  battle: BattleController | null = null;
  /** The active gauntlet run (own team only), or null. */
  gauntlet: GauntletView | null = null;
  /** Which member the between-battles shop targets (index into the run's team). */
  gauntletPick: number | null = null;
  /** The finished run's outcome, kept until the player leaves the result screen. */
  gauntletOver: { won: boolean; reason: string } | null = null;
  screen: Screen = 'login';
  private refreshLobby: (() => void) | null = null;
  /** Set by the visible screen (the editor) to re-render when the custom-content toggle flips. */
  refreshCustom: (() => void) | null = null;

  constructor(public root: HTMLElement) {}

  start() {
    installUiSounds(); // menu clicks/ticks for every screen (lobby, teams, editor...)
    const mute = document.getElementById('mute')!;
    const paintMute = () => (mute.textContent = isMuted() ? '🔇' : '🔊');
    paintMute();
    mute.addEventListener('click', () => {
      setMuted(!isMuted());
      paintMute();
      sfx.click();
    });
    // Custom-mechanics content toggle (persisted like the mute toggle): shows/hides custom
    // items in the editor and their preview. Server battles are never affected by it.
    // The visible screens re-render through refreshCustom (set by renderEditor when mounted);
    // a mid-edit toggle repaints the editor's detail panel without ever touching the draft.
    const customBtn = document.getElementById('custom-toggle')!;
    const paintCustom = () => {
      customBtn.textContent = '🧩';
      customBtn.classList.toggle('on', this.custom);
      customBtn.title = this.custom
        ? 'Custom-mechanics content: ON — custom items are visible in the editor (they do not belong to the real Pokémon games). Battles change only via the lobby checkbox.'
        : 'Custom-mechanics content: OFF — custom items are hidden everywhere. Battles change only via the lobby checkbox.';
    };
    paintCustom();
    customBtn.addEventListener('click', () => {
      this.setCustom(!this.custom);
      paintCustom();
      sfx.click();
      this.refreshCustom?.();
    });
    document.getElementById('logout')!.addEventListener('click', () => this.logout());
    if (session.token) void this.enter();
    else this.show('login');
  }

  /** Called after login / on page load with a stored token. */
  async enter() {
    try {
      const me = await api.me();
      this.username = me.username;
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        session.clear();
        return this.show('login');
      }
      toast(e instanceof Error ? e.message : 'Cannot reach the server', true);
      this.username = session.username;
    }
    document.getElementById('user')!.textContent = this.username ?? '';
    document.getElementById('logout')!.hidden = false;
    // Saved choice wins; otherwise the server's default.
    let defaults: TeamRules = NO_RULES;
    try {
      defaults = (await api.config()).rules;
    } catch {
      /* keep NO_RULES */
    }
    const saved = localStorage.getItem('arena.rules');
    this.rules = saved ? parseRules(JSON.parse(saved), defaults) : defaults;
    await this.loadTeams();
    this.refreshWallet();
    this.connect();
    if (this.screen === 'login') this.show('lobby');
  }

  async loadTeams() {
    try {
      this.teams = await api.teams();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not load teams', true);
    }
    if (this.selectedTeam && !this.teams.some((t) => t.id === this.selectedTeam)) this.selectedTeam = null;
    this.selectedTeam ??= this.teams[0]?.id ?? null;
  }

  connect() {
    this.socket?.close();
    const s = new Socket(session.token!);
    this.socket = s;
    const dot = document.getElementById('conn')!;
    s.onStatus((on) => {
      dot.className = on ? 'on' : 'off';
      dot.title = on ? 'Connected' : 'Reconnecting...';
    });
    s.on((m) => this.onMessage(m));
    s.connect();
  }

  logout() {
    this.socket?.close();
    this.socket = null;
    this.battle?.destroy();
    this.battle = null;
    this.gauntlet = null;
    this.gauntletOver = null;
    session.clear();
    this.username = null;
    this.teams = [];
    this.wallet = null;
    const money = document.getElementById('money');
    if (money) { money.hidden = true; money.textContent = ''; }
    document.getElementById('user')!.textContent = '';
    document.getElementById('logout')!.hidden = true;
    document.getElementById('conn')!.className = '';
    this.show('login');
  }

  show(screen: Screen, arg?: unknown) {
    this.screen = screen;
    this.refreshLobby = null;
    this.refreshCustom = null;
    sfx.nav(); // tiny screen-change glide (silent before the first user gesture)
    window.scrollTo(0, 0);
    switch (screen) {
      case 'login':
        return mount(this.root, renderLogin(this));
      case 'lobby': {
        const { el, refresh } = renderLobby(this);
        this.refreshLobby = refresh;
        return mount(this.root, el);
      }
      case 'teams':
        return mount(this.root, renderTeams(this));
      case 'editor':
        return mount(this.root, renderEditor(this, arg as SavedTeam | undefined));
      case 'gauntlet':
        return mount(this.root, renderGauntlet(this));
      case 'battle':
        if (this.battle) mount(this.root, this.battle.el);
        return;
    }
  }

  setRules(r: TeamRules) {
    this.rules = r;
    localStorage.setItem('arena.rules', JSON.stringify(r));
  }

  setCustom(on: boolean) {
    this.custom = on;
    localStorage.setItem('arena.custom', on ? '1' : '0');
  }

  setFormat(f: Format) {
    this.format = f;
    localStorage.setItem('arena.format', f);
  }

  setTeam(id: string | null) {
    this.selectedTeam = id;
    if (id) localStorage.setItem('arena.team', id);
  }

  /** Shows the balance in the topbar and keeps it for the gauntlet shop. */
  setWallet(balance: number) {
    this.wallet = balance;
    const el = document.getElementById('money');
    if (el) {
      el.textContent = `$${balance.toLocaleString('en-US')}`;
      el.hidden = false;
    }
  }

  /** Fire-and-forget refresh (used where the server just paid out). */
  refreshWallet() {
    api.wallet().then((r) => this.setWallet(r.balance)).catch(() => { /* keep the last value */ });
  }

  private lobbyChanged() {
    this.refreshLobby?.();
  }

  private onMessage(m: ServerMessage) {
    switch (m.t) {
      case 'authError':
        toast(m.message, true);
        return this.logout();
      case 'online':
        this.online = m.users;
        return this.lobbyChanged();
      case 'queued':
        this.queued = { format: m.format, rules: m.rules };
        return this.lobbyChanged();
      case 'unqueued':
        this.queued = null;
        return this.lobbyChanged();
      case 'challengeReceived':
        if (!this.incoming.some((c) => c.from === m.from)) this.incoming.push({ from: m.from, format: m.format, rules: m.rules });
        sfx.notify();
        toast(`${m.from} challenges you to ${m.format === 'doubles' ? 'Doubles' : 'Singles'}!`);
        return this.lobbyChanged();
      case 'challengeSent':
        this.outgoing = { to: m.to, format: m.format, rules: m.rules };
        this.queued = null;
        return this.lobbyChanged();
      case 'challengeClosed':
        if (this.outgoing?.to.toLowerCase() === m.with.toLowerCase()) {
          this.outgoing = null;
          if (m.reason === 'declined') toast(`${m.with} declined your challenge.`);
          if (m.reason === 'offline') toast(`${m.with} went offline.`);
          if (m.reason === 'busy') toast(`${m.with} started another battle.`);
        }
        this.incoming = this.incoming.filter((c) => c.from.toLowerCase() !== m.with.toLowerCase());
        return this.lobbyChanged();
      case 'battle': {
        this.queued = null;
        this.outgoing = null;
        this.incoming = [];
        if (!this.battle || this.battle.id !== m.battleId) {
          this.battle?.destroy();
          this.battle = new BattleController(this, m.battleId);
          if (!m.resumed) sfx.notify();
        }
        this.show('battle');
        this.battle.onStart(m);
        return;
      }
      case 'challengeState': {
        this.gauntlet = m.gauntlet;
        this.gauntletOver = null;
        // A brand-new run resets the shop's member selection.
        if (m.gauntlet.index === 0 && m.gauntlet.battlesWon === 0) this.gauntletPick = null;
        // The shop carries the live wallet balance; keep the topbar in sync.
        if (m.gauntlet.shop) this.setWallet(m.gauntlet.shop.wallet);
        // Between battles (or at the start of a run) the run screen takes over.
        if (!m.gauntlet.battleId) {
          this.battle?.destroy();
          this.battle = null;
          this.show('gauntlet');
        }
        return;
      }
      case 'challengeOver': {
        this.gauntlet = m.gauntlet;
        this.gauntletOver = { won: m.won, reason: m.reason };
        this.refreshWallet(); // the run's payouts (battle wins + completion bonus) just landed
        this.battle?.destroy();
        this.battle = null;
        this.show('gauntlet');
        return;
      }
      case 'battleUpdate':
        if (this.battle?.id === m.battleId) this.battle.onUpdate(m);
        return;
      case 'opponentStatus':
        if (this.battle?.id === m.battleId) this.battle.onOpponentStatus(m.connected, m.reconnectDeadline);
        return;
      case 'opponentThinking':
        if (this.battle?.id === m.battleId) this.battle.onOpponentThinking(m.thinking);
        return;
      case 'battleEnd':
        if (this.battle?.id === m.battleId) this.battle.onEnd(m.winner, m.reason);
        return;
      case 'error':
        toast(m.message, true);
        if (this.screen === 'battle') this.battle?.onError();
        return;
      case 'authed':
      case 'pong':
        return;
    }
  }

  leaveBattle() {
    this.battle?.destroy();
    this.battle = null;
    this.show('lobby');
  }
}

export function backButton(app: App, label = '← Lobby') {
  return h('button', { class: 'ghost small', onclick: () => app.show('lobby') }, label);
}
