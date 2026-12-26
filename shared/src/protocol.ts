// WebSocket messages between client and server (JSON).
import type { SideRequest } from './engine';
import type { TeamRules } from './data/rarity';
import type { BattleEvent, Format, SideChoice, SideId, TeamMemberSet } from './types';
import type { BattleView } from './view';

export const TURN_SECONDS = 60;
export const RECONNECT_SECONDS = 90;

export type UserStatus = 'idle' | 'queue' | 'battle';
export interface OnlineUser {
  username: string;
  status: UserStatus;
}

export type ClientMessage =
  | { t: 'auth'; token: string }
  | { t: 'queue'; format: Format; teamId: string; rules?: TeamRules }
  | { t: 'unqueue' }
  | { t: 'challenge'; to: string; format: Format; teamId: string; rules?: TeamRules }
  | { t: 'cancelChallenge' }
  | { t: 'respond'; from: string; accept: boolean; teamId?: string }
  | { t: 'choose'; battleId: string; turn: number; choice: SideChoice }
  | { t: 'forfeit'; battleId: string }
  | { t: 'botMatch'; format: Format; teamId: string; level: 'normal' | 'hard'; rules?: TeamRules }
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
  opponentConnected: boolean;
  /** Epoch ms when the disconnected opponent forfeits. */
  opponentReconnectDeadline: number | null;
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
  | ({ t: 'battle'; resumed?: boolean } & BattlePayload)
  | ({ t: 'battleUpdate' } & BattlePayload)
  | { t: 'opponentStatus'; battleId: string; connected: boolean; reconnectDeadline: number | null }
  | { t: 'battleEnd'; battleId: string; winner: SideId | null; reason: string; you: SideId }
  | { t: 'error'; message: string }
  | { t: 'pong' };

// REST payloads
export interface SavedTeam {
  id: string;
  name: string;
  members: TeamMemberSet[];
  updatedAt: number;
}

/** Server settings the client needs (GET /api/config). `rules` are only the defaults of the lobby switches. */
export interface PublicConfig {
  rules: TeamRules;
}
