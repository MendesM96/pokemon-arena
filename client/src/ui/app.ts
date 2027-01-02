import { NO_RULES, isAiLevel, parseRules, type AiLevel, type ChallengeCompletions, type CoopEntryView, type Format, type GauntletDifficulty, type GauntletView, type OnlineUser, type RoomView, type SavedTeam, type ServerMessage, type ShopCartEntry, type ShopInventoryEntry, type TeamRules, isAdmin } from '@arena/shared';
import { api, ApiError, session } from '../net/api';
import { Socket } from '../net/socket';
import { installUiSounds, isMuted, setMuted, sfx } from '../sound';
import { BattleController } from './battle';
import { renderEditor } from './editor';
import { renderGauntlet, renderGauntletPrep } from './gauntlet';
import { renderGuide } from './guide';
import { h, mount, toast } from './h';
import { initInstallButton } from '../pwa';
import { renderLobby } from './lobby';
import { renderLogin } from './login';
import { openSettings } from './settings';
import { openRedeploy } from './redeploy';
import { renderTeams } from './teams';

export type Screen = 'login' | 'lobby' | 'teams' | 'editor' | 'battle' | 'gauntlet' | 'prep' | 'guide';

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
  /** Open team-battle rooms (multi-user sides), broadcast by the server. */
  rooms: RoomView[] = [];
  /** Open co-op gauntlet entries (the co-op doubles challenges), broadcast like the rooms. */
  coopEntries: CoopEntryView[] = [];
  format: Format = (localStorage.getItem('arena.format') as Format) || 'singles';
  /**
   * Custom-mechanics CONTENT visibility (client-side only): when on — the DEFAULT — custom
   * items appear in the editor's item picker (with a CUSTOM badge) and custom content is
   * labelled as not belonging to the real games. It never affects battles — a battle's
   * custom mechanics come from the lobby checkbox in the rules, not from this setting.
   * Switched from the topbar ⚙ settings menu; persisted in localStorage ('0' = off).
   */
  custom: boolean = localStorage.getItem('arena.custom') !== '0';
  botLevel: 'normal' | 'hard' = localStorage.getItem('arena.bot') === 'normal' ? 'normal' : 'hard';
  /** Which LLM brain the "AI challenge" uses. */
  brain: 'glm' | 'qwen' = localStorage.getItem('arena.brain') === 'qwen' ? 'qwen' : 'glm';
  /** Difficulty of the "AI challenge". */
  aiLevel: AiLevel = ((v) => (isAiLevel(v) ? v : 'rookie'))(localStorage.getItem('arena.ailevel'));
  selectedTeam: string | null = localStorage.getItem('arena.team');
  battle: BattleController | null = null;
  /** The active gauntlet run (own team only), or null. */
  gauntlet: GauntletView | null = null;
  /** The pre-run shop space's pending challenge (Medium/Hard only; see the lobby start buttons). */
  prep: { challengeId: string; difficulty: GauntletDifficulty } | null = null;
  /** The shopping cart for the run's mart (client-side; the server only sees it at checkout).
   *  It can be filled before the run (prep) and between battles, then stocked as the battle
   *  inventory — items are used during battle as turn actions. */
  cart: ShopCartEntry[] = [];
  /** Index of the cart entry that was just added (drives its entry animation), or null. */
  cartFlash: number | null = null;
  /** Set while a checkout is in flight; the next challengeState confirms it and clears the cart. */
  checkoutSent = false;
  /** The mart cart's panel is collapsible (so the shelves get the focus); it starts FOLDED —
   *  open it when you want to review or stock what you picked. */
  cartOpen = false;
  /** The finished run's outcome, kept until the player leaves the result screen. */
  gauntletOver: { won: boolean; reason: string } | null = null;
  /** Which elite challenges this user completed at which difficulty (the lobby's medal badges).
   *  Loaded when the app enters and refreshed after a won run — server-recorded, read via REST. */
  completions: ChallengeCompletions = {};
  /**
   * A gauntlet state held back so the battle's ending can play out (faint animation, win/lose
   * jingle): the between-battles `challengeState` or the run-over `challengeOver` arrives while
   * the battle screen is still showing the outcome, so it is stashed here and applied only when
   * the player taps Continue on the outcome overlay. At most one is held (the last one wins;
   * a challengeOver supersedes a challengeState).
   */
  pendingGauntletState: Extract<ServerMessage, { t: 'challengeState' }> | null = null;
  pendingGauntletOver: Extract<ServerMessage, { t: 'challengeOver' }> | null = null;
  /** The run screen's Field bag (between battles): the stocked entry being used and, once
   *  picked, the target slot. Ether-style items then ask for the move. */
  bagItem: ShopInventoryEntry | null = null;
  bagTarget: number | null = null;
  screen: Screen = 'login';
  private refreshLobby: (() => void) | null = null;
  /** Set by the visible screen (the editor) to re-render when the custom-content toggle flips. */
  refreshCustom: (() => void) | null = null;

  constructor(public root: HTMLElement) {}

  start() {
    installUiSounds(); // menu clicks/ticks for every screen (lobby, teams, editor...)
    // Topbar menu: one ☰ button opens the dropdown that holds every topbar action
    // (Guide / Settings / Sound / Install / Log out). It closes on item activation,
    // outside tap and Esc; the panel floats, so opening it never scrolls the page.
    const topmenu = document.getElementById('topmenu')!;
    const menuList = document.getElementById('topmenu-list')!;
    const menuOpen = () => !menuList.hidden;
    const setMenu = (open: boolean) => {
      menuList.hidden = !open;
      topmenu.setAttribute('aria-expanded', String(open));
    };
    topmenu.addEventListener('click', () => setMenu(!menuOpen()));
    document.addEventListener('pointerdown', (e) => {
      const t = e.target as Node;
      if (menuOpen() && !topmenu.contains(t) && !menuList.contains(t)) setMenu(false);
    });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && menuOpen()) { setMenu(false); topmenu.focus(); }
    });
    menuList.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('button')) setMenu(false);
    });
    const mute = document.getElementById('mute')!;
    const muteIcon = document.getElementById('mute-icon')!;
    const muteLabel = document.getElementById('mute-label')!;
    const paintMute = () => {
      muteIcon.textContent = isMuted() ? '🔇' : '🔊';
      muteLabel.textContent = isMuted() ? 'Unmute' : 'Sound';
    };
    paintMute();
    mute.addEventListener('click', () => {
      setMuted(!isMuted());
      paintMute();
      sfx.click();
    });
    // Guide entry (topbar ☰ menu): the mechanics reference screen. Public data, works
    // from the login screen too.
    document.getElementById('menu-guide')!.addEventListener('click', () => {
      sfx.click();
      this.show('guide');
    });
    // Settings entry (topbar ☰ menu): opens the settings modal, where custom-mechanics
    // content (and future configuration) is switched on/off. The visible screens re-render
    // through refreshCustom (set by renderEditor when mounted); a mid-edit flip repaints the
    // editor's detail panel without ever touching the draft.
    document.getElementById('settings')!.addEventListener('click', () => {
      sfx.click();
      openSettings(this);
    });
    // Redeploy entry: shown to admins only (enter/logout). Cosmetic — the server gates it.
    document.getElementById('menu-redeploy')!.addEventListener('click', () => {
      sfx.click();
      openRedeploy();
    });
    // Install chip (topbar, only when the browser offers the install prompt): shows the
    // native Android/desktop install dialog and hides itself once installed.
    initInstallButton(document.getElementById('install')!);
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
    document.getElementById('menu-redeploy')!.hidden = !isAdmin(this.username);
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
    await this.refreshCompletions();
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
    s.onStatus((on, code) => {
      dot.className = on ? 'on' : 'off';
      dot.title = on ? 'Connected' : 'Reconnecting...';
      // A real drop between battles forfeits the run server-side (documented caveat): the
      // challengeOver notice is lost with the connection, so stop showing the stale run
      // screen here. An auth-replacement close (4000: another window took over, the run is
      // alive there) and the auth timeout are not drops — the session's own flows own them.
      if (!on && code !== 4000 && code !== 4001 && this.screen === 'gauntlet' && this.gauntlet
        && !this.gauntletOver && !this.gauntlet.battleId) {
        toast('The connection dropped — the run was abandoned.', true);
        this.clearGauntletUi();
        this.show('lobby');
      }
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
    this.pendingGauntletState = null;
    this.pendingGauntletOver = null;
    this.prep = null;
    this.cart = [];
    this.checkoutSent = false;
    this.cartOpen = false;
    this.bagItem = null;
    this.bagTarget = null;
    session.clear();
    this.username = null;
    this.teams = [];
    this.completions = {};
    document.getElementById('user')!.textContent = '';
    document.getElementById('logout')!.hidden = true;
    document.getElementById('menu-redeploy')!.hidden = true;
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
      case 'prep':
        return mount(this.root, renderGauntletPrep(this));
      case 'guide':
        return mount(this.root, renderGuide(this));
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

  /** Stocks the whole cart as the run's battle inventory (between-battle mart checkout). */
  checkoutCart() {
    if (!this.socket || !this.cart.length) return;
    this.checkoutSent = true; // the next challengeState confirms it and clears the cart
    this.socket.send({ t: 'challengeCheckout', items: this.cart });
  }

  /** Re-renders the visible run/prep screen in place: echoes (a reorder, a bag use, a
   *  checkout confirmation) only update what is shown — scrolling back to the top on every
   *  tap would be hostile. Navigation still goes through show(). */
  private repaint() {
    if (this.screen === 'gauntlet') mount(this.root, renderGauntlet(this));
    else if (this.screen === 'prep') mount(this.root, renderGauntletPrep(this));
  }

  /** Drops every trace of a run from the client state (the server said it is gone). */
  private clearGauntletUi() {
    this.gauntlet = null;
    this.gauntletOver = null;
    this.cart = [];
    this.checkoutSent = false;
    this.bagItem = null;
    this.bagTarget = null;
  }

  /** Re-fetches the user's completed challenges (the lobby's medal badges) and repaints the
   *  lobby if it is showing: a won run's badges light up without a manual reload. */
  async refreshCompletions() {
    try {
      this.completions = await api.completions();
    } catch {
      /* keep whatever we have — badges are cosmetic */
    }
    this.lobbyChanged();
  }

  private lobbyChanged() {
    this.refreshLobby?.();
  }

  /** Applies the held gauntlet state (Continue on the battle outcome overlay): the stashed
   *  between-battles screen or run-over screen takes over exactly as it would have instantly. */
  private applyPendingGauntlet() {
    const over = this.pendingGauntletOver;
    const state = this.pendingGauntletState;
    this.pendingGauntletOver = null;
    this.pendingGauntletState = null;
    if (over) this.applyChallengeOver(over);
    else if (state) this.applyChallengeState(state);
  }

  /** The between-battles (or run start) gauntlet state: update the run and, with no battle
   *  live, let the run screen take over (re-rendered in place when it is already showing). */
  private applyChallengeState(m: Extract<ServerMessage, { t: 'challengeState' }>) {
    this.gauntlet = m.gauntlet;
    this.gauntletOver = null;
    this.bagItem = null;
    this.bagTarget = null;
    // A confirmed checkout stocks the cart as the battle inventory: clear it and fold the
    // cart — the next shopping round starts closed again.
    if (this.checkoutSent) {
      this.cart = [];
      this.cartOpen = false;
      this.checkoutSent = false;
    }
    if (!m.gauntlet.battleId) {
      this.battle?.destroy();
      this.battle = null;
      if (this.screen === 'gauntlet') this.repaint();
      else this.show('gauntlet');
    }
  }

  /** The run is over: its outcome panel (with Retry on a loss) replaces the battle. */
  private applyChallengeOver(m: Extract<ServerMessage, { t: 'challengeOver' }>) {
    this.gauntlet = m.gauntlet;
    this.gauntletOver = { won: m.won, reason: m.reason };
    this.bagItem = null;
    this.bagTarget = null;
    this.cart = []; // the run is over: its cart and stocked items are gone with it
    this.battle?.destroy();
    this.battle = null;
    this.show('gauntlet');
    // The completion was recorded server-side the moment the run was won: refresh the badge
    // data now so the lobby already shows the lit medal when the player gets back there.
    if (m.won) void this.refreshCompletions();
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
      case 'rooms':
        this.rooms = m.rooms;
        return this.lobbyChanged();
      case 'roomClosed':
        this.rooms = this.rooms.filter((r) => r.id !== m.roomId);
        toast(m.reason === 'cancelled' ? 'The team-battle room was closed.' : m.reason === 'offline' ? 'The team-battle room closed (a player went offline).' : 'The team battle started!');
        return this.lobbyChanged();
      case 'coopEntries':
        this.coopEntries = m.entries;
        return this.lobbyChanged();
      case 'coopClosed':
        this.coopEntries = this.coopEntries.filter((e) => e.id !== m.entryId);
        toast(m.reason === 'started' ? 'The co-op run started!' : m.reason === 'offline' ? 'The co-op entry closed (a player went offline).' : 'The co-op entry was closed.');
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
        // The server's state is the truth: if a gauntlet outcome is stashed, a reconnect echo
        // of the finished battle must not resurrect it — apply the held state right away. A
        // DIFFERENT battle is not an echo: in a co-op run the partner may start the next one
        // while this player still looks at the outcome card, and it must open here too.
        if (this.pendingGauntletState || this.pendingGauntletOver) {
          const echo = this.battle?.id === m.battleId;
          this.battle?.destroy();
          this.battle = null;
          this.applyPendingGauntlet();
          if (echo) return;
        }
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
        // The between-battles state arrives right after `battleEnd` while the battle screen is
        // still animating the outcome: hold it behind a Continue overlay so the faint and the
        // win/lose jingle are actually seen. Every other case applies it as before (echoes on
        // the run screen, live-battle echoes, no battle open at all).
        if (!m.gauntlet.battleId && this.screen === 'battle' && this.battle) {
          this.pendingGauntletOver = null; // the last one wins
          this.pendingGauntletState = m;
          this.battle.holdForContinue(() => this.applyPendingGauntlet());
          return;
        }
        this.pendingGauntletState = null;
        this.pendingGauntletOver = null;
        this.applyChallengeState(m);
        return;
      }
      case 'challengeOver': {
        if (this.screen === 'battle' && this.battle) {
          this.pendingGauntletState = null; // the run's end supersedes a between-battles state
          this.pendingGauntletOver = m;
          this.battle.holdForContinue(() => this.applyPendingGauntlet());
          return;
        }
        this.pendingGauntletState = null;
        this.pendingGauntletOver = null;
        this.applyChallengeOver(m);
        return;
      }
      case 'battleUpdate':
        // A stashed gauntlet outcome means the battle is finished: stale turn updates for it
        // are ignored (the held state is applied on Continue or on a reconnect echo).
        if (this.pendingGauntletState || this.pendingGauntletOver) return;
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
        // The run screen can outlive its run: a disconnect between battles forfeits the run
        // while the client is offline, and a server restart empties the memory store. The
        // moment the server says the run is gone, stop acting on a ghost and go back to the
        // lobby, where a fresh run can be started.
        if (this.screen === 'gauntlet' && /no gauntlet running/i.test(m.message)) {
          this.clearGauntletUi();
          this.show('lobby');
        }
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
