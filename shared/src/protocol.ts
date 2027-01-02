// WebSocket messages between client and server (JSON).
import type { SideRequest } from './engine';
import { type TeamRules } from './data/rarity';
import { type GauntletDifficulty } from './carry';
import { type ShopCartEntry, type ShopInventoryEntry } from './shop';
import type { BattleEvent, Format, SideChoice, SideId, StatusName, TeamMemberSet } from './types';
import type { BattleView } from './view';

export const TURN_SECONDS = 60;
export const RECONNECT_SECONDS = 90;

export type UserStatus = 'idle' | 'queue' | 'battle';
export interface OnlineUser {
  username: string;
  status: UserStatus;
}

// ---------- Team battle rooms (multi-user sides) ----------

/**
 * Online team-battle compositions. 1v1 stays on the matchmaking / challenge flow and is
 * not a room mode: a room exists to gather MORE than one user per side.
 * - '1v2': the creator's side fights SOLO — 6 creatures across both active slots; the other
 *   side is a DUO — two users, 3 creatures each, one active slot each.
 * - '2v2': two users per side, 3 creatures each, one active slot each.
 */
export type RoomMode = '1v2' | '2v2';
/** Which compositions each room mode gives the two sides (slot counts per side). */
export const ROOM_SIDES: Record<RoomMode, [1, 2] | [2, 2]> = { '1v2': [1, 2], '2v2': [2, 2] };
export const isRoomMode = (v: unknown): v is RoomMode => v === '1v2' || v === '2v2';

/** One side of an open room, as the lobby sees it. */
export interface RoomSideView {
  /** Active slots this side will have (1 = one user brings 6, 2 = two users bring 3 each). */
  capacity: 1 | 2;
  /** Usernames of the users already seated, in join order (slot order: slot i is the i-th user's). */
  users: string[];
}
/** An open team-battle room, broadcast to every connected player. */
export interface RoomView {
  id: string;
  mode: RoomMode;
  rules: TeamRules;
  sides: [RoomSideView, RoomSideView];
  /** Username of the player who created the room. */
  owner: string;
}

/** One open co-op gauntlet entry (the lobby's joinable shareable card). Teams are never
 *  broadcast — squads are chosen by each user in their own client (their saved 3-creature
 *  squad), like joining a room seat. */
export interface CoopEntryView {
  id: string;
  challengeId: string;
  difficulty: GauntletDifficulty;
  owner: string;
  /** Participant usernames in seat order; a duo entry fills up at 2. */
  users: string[];
  capacity: 1 | 2;
}

/** Difficulty of the "AI challenge" (LLM opponent).
 *  rookie: random team, plain prompt. trainer: strong role-based team, reasoning prompt.
 *  rival: team built to counter the player's team, reasoning prompt. */
export type AiLevel = 'rookie' | 'trainer' | 'rival';
export const AI_LEVEL_LABELS: Record<AiLevel, string> = { rookie: 'Rookie', trainer: 'Trainer', rival: 'Rival' };
export const isAiLevel = (v: unknown): v is AiLevel => v === 'rookie' || v === 'trainer' || v === 'rival';

export type ClientMessage =
  | { t: 'auth'; token: string }
  | { t: 'queue'; format: Format; teamId: string; rules?: TeamRules }
  | { t: 'unqueue' }
  | { t: 'challenge'; to: string; format: Format; teamId: string; rules?: TeamRules }
  | { t: 'cancelChallenge' }
  | { t: 'respond'; from: string; accept: boolean; teamId?: string }
  | { t: 'choose'; battleId: string; turn: number; choice: SideChoice }
  | { t: 'forfeit'; battleId: string }
  /** Team-battle rooms (multi-user sides). The creator is seated on side 0; `soloSide` says
   *  which side fights SOLO in a '1v2' (a 6-creature team on both slots) — side 1 makes the
   *  creator a duo member waiting for a partner. '2v2' ignores it: everyone brings 3. */
  | { t: 'createRoom'; mode: RoomMode; soloSide?: SideId; teamId: string; rules?: TeamRules }
  | { t: 'joinRoom'; roomId: string; side: SideId; teamId: string }
  | { t: 'leaveRoom'; roomId: string }
  /** `brain` (optional) picks an LLM opponent for the "AI challenge": 'glm' | 'qwen'.
   *  Omitted or unknown values keep the classic heuristic bot. Protocol extension is
   *  backward compatible: older clients never send it, the server ignores it for the
   *  heuristic path.
   *  `aiLevel` (optional, only with `brain`): omitted behaves like before (= 'rookie' play).
   *  'trainer' and 'rival' ignore `level` and always use the hard team/fallback. */
  | { t: 'botMatch'; format: Format; teamId: string; level: 'normal' | 'hard'; rules?: TeamRules; brain?: 'glm' | 'qwen'; aiLevel?: AiLevel }
  /** `items` (optional, Medium/Hard only): the prep shop's cart, stocked as the run's battle
   *  inventory right away — battle 1 is fought with it (server-validated against the run budget). */
  | { t: 'challengeStart'; challengeId: string; difficulty: GauntletDifficulty; teamId: string; items?: ShopCartEntry[] }
  /** Co-op doubles gauntlets (`challenge.coop`) are NOT started with `challengeStart`: the
   *  ladder is entered through a co-op entry, so two users can each bring their own squad.
   *  - mode 'duo': the creator seats 3 creatures (a legal 3-creature squad, like a room's duo
   *    seat) and the entry is broadcast until a second user joins with their own 3.
   *  - mode 'solo': the creator seats all 6 and the run starts right away (the team-battle
   *    rooms' solo-side composition: one seat controlling both active slots).
   *  The custom-mechanics rule is forced ON for every battle of this challenge (documented on
   *  the lobby card), so squads may carry custom content and are validated under it. */
  | { t: 'createCoop'; challengeId: string; difficulty: GauntletDifficulty; teamId: string; mode: 'solo' | 'duo' }
  /** Joins an open co-op entry (duo): the joiner brings their own 3-creature squad; the run
   *  starts the moment both seats are filled. */
  | { t: 'joinCoop'; entryId: string; teamId: string }
  /** Leaves an open co-op entry (lobby phase only). The creator leaving closes it for everyone
   *  (the rooms' rule); the partner leaving just frees the seat. */
  | { t: 'leaveCoop'; entryId: string }
  | { t: 'challengeNext' }
  /** Gauntlet shop (between battles): apply the whole cart at once. The cart lives on the
   *  client; the server validates and applies every entry in order (all-or-nothing). */
  | { t: 'challengeCheckout'; items: ShopCartEntry[] }
  /** Gauntlet run screen (between battles): use one stocked consumable directly on the team —
   *  the run screen's Field bag. `uid` picks the inventory entry, `member` the slot, and Ether
   *  needs `move`. It applies to the carried state and consumes the item (no battle turn). */
  | { t: 'challengeUseItem'; uid: string; member: number; move?: number }
  /** Gauntlet run screen: reorder the player's own team before a battle starts (before the
   *  first battle or between battles — never during a live battle, the server rejects that).
   *  `order` is the new arrangement as old member indices: the member currently at index
   *  `order[i]` becomes slot `i` (each index 0..5 exactly once). The carried HP/PP/status
   *  follows each creature, so a reordered member keeps its battle-worn state. */
  | { t: 'challengeReorder'; order: number[] }
  | { t: 'ping' };

export interface BattlePayload {
  battleId: string;
  format: Format;
  /** Which creature classes were blocked for this battle. */
  rules: TeamRules;
  you: SideId;
  names: [string, string];
  view: BattleView;
  request: SideRequest;
  events: BattleEvent[];
  /** Epoch ms when this player's turn timer runs out (null when not choosing). */
  deadline: number | null;
  /** True once this player's choice for the current decision was accepted. */
  chosen: boolean;
  /** Gauntlet consumables stocked for your side (empty/omitted outside the challenges). */
  items?: ShopInventoryEntry[];
  opponentConnected: boolean;
  /** Epoch ms when the disconnected opponent forfeits. */
  opponentReconnectDeadline: number | null;
  /** Team-battle rooms only: the slots THIS user owns (its picks fill exactly these). */
  mine?: number[];
  /** Team-battle rooms only: per slot of YOUR side, the username controlling it (null = empty). */
  owners?: (string | null)[];
}

export type ServerMessage =
  | { t: 'authed'; username: string }
  | { t: 'authError'; message: string }
  | { t: 'online'; users: OnlineUser[] }
  | { t: 'queued'; format: Format; rules: TeamRules }
  | { t: 'unqueued' }
  | { t: 'challengeReceived'; from: string; format: Format; rules: TeamRules }
  | { t: 'challengeSent'; to: string; format: Format; rules: TeamRules }
  | { t: 'challengeClosed'; with: string; reason: 'declined' | 'cancelled' | 'offline' | 'accepted' | 'busy' }
  | { t: 'rooms'; rooms: RoomView[] }
  | { t: 'roomClosed'; roomId: string; reason: 'started' | 'cancelled' | 'offline' }
  /** Open co-op gauntlet entries, broadcast to every connected player (like `rooms`). */
  | { t: 'coopEntries'; entries: CoopEntryView[] }
  | { t: 'coopClosed'; entryId: string; reason: 'started' | 'cancelled' | 'offline' }
  | ({ t: 'battle'; resumed?: boolean } & BattlePayload)
  | ({ t: 'battleUpdate' } & BattlePayload)
  | { t: 'opponentStatus'; battleId: string; connected: boolean; reconnectDeadline: number | null }
  /** An AI (LLM) opponent started/stopped thinking about its move — pure UI cue, no timers attached. */
  | { t: 'opponentThinking'; battleId: string; thinking: boolean }
  | { t: 'battleEnd'; battleId: string; winner: SideId | null; reason: string; you: SideId }
  | { t: 'challengeState'; gauntlet: GauntletView }
  | { t: 'challengeOver'; gauntlet: GauntletView; won: boolean; reason: 'victory' | 'defeat' | 'forfeit' | 'replaced' }
  | { t: 'error'; message: string }
  | { t: 'pong' };

// ---------- Gauntlet (offline challenge run) ----------

/** One member of the PLAYER's gauntlet team: own side only, never leaks opponent data. */
export interface GauntletMemberView {
  species: string;
  name: string;
  /** Move ids per slot, so the client can draw per-move PP (Ether targets). */
  moves: string[];
  hp: number;
  maxHp: number;
  /** Current PP per move slot. */
  pp: number[];
  fainted: boolean;
  status: StatusName | null;
}

/** Ladder entry preview: public challenge data only (no hidden sets). */
export interface GauntletOpponentView {
  name: string;
  title: string;
  /** Species ids of the opponent's team (a preview, exactly what the challenge card advertises). */
  species: string[];
  champion: boolean;
  /** 'qwen' only for the co-op gauntlet's final boss (the qwen LLM brain drives it). */
  brain?: 'qwen';
}

/** The co-op run's participant info on the run screen. A duo run's shared team holds
 *  6 members in seat-major order: members 0/2/4 belong to `users[0]`, 1/3/5 to `users[1]`
 *  (each seat's first healthy creature leads its active slot in battle). A solo run has
 *  one user and all 6 members on one panel. */
export interface CoopGauntletInfo {
  /** Participant usernames, in seat order (duo) or the single user (solo). */
  users: string[];
  solo: boolean;
}

/** The shop's state for the current between-battles phase (null when there is no shop:
 *  Easy runs, a finished run, or while a battle is live). The cart itself lives on the client. */
export interface ShopView {
  /** Total money this run can spend, budgeted by the ladder length ($800 per opponent on
   *  Medium, $1200 per opponent on Hard), fixed when the run starts. */
  cap: number;
  /** Already stocked in this run. */
  spent: number;
  /** Consumables stocked for battle (checked-out cart entries not yet used). */
  inventory: ShopInventoryEntry[];
}

/** The full gauntlet state the client needs to draw the run screen. */
export interface GauntletView {
  challengeId: string;
  challengeName: string;
  difficulty: GauntletDifficulty;
  /** 0-based index of the opponent currently faced (== opponents.length once finished). */
  index: number;
  opponents: GauntletOpponentView[];
  /** Restore summary from the battle just finished (null at the start of a run). */
  restore: string | null;
  team: GauntletMemberView[];
  /** The battle session the player is in right now, if any. */
  battleId: string | null;
  battlesWon: number;
  /** Between-battles shop (Medium/Hard); null on Easy or once the run is over. */
  shop: ShopView | null;
  /** Consumables stocked for battle (applied cart entries not yet used). */
  inventory: ShopInventoryEntry[];
  /** Co-op runs only: who shares the player side and how the 6 slots split. */
  coop?: CoopGauntletInfo;
}

// REST payloads
export interface SavedTeam {
  id: string;
  name: string;
  members: TeamMemberSet[];
  updatedAt: number;
}

/** Which gauntlet challenge the user completed at which difficulty (GET /api/challenges-completed).
 *  `Record<challengeId, [completed difficulties in easy→medium→hard order]>`. */
export type ChallengeCompletions = Record<string, GauntletDifficulty[]>;

/** Server settings the client needs (GET /api/config). `rules` are only the defaults of the lobby switches. */
export interface PublicConfig {
  rules: TeamRules;
}
