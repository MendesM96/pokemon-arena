import { sameRules, type Format, type TeamRules } from '@arena/shared';

export interface Entry {
  userId: string;
  teamId: string;
  format: Format;
  rules: TeamRules;
}
export interface Pairing {
  format: Format;
  rules: TeamRules;
  players: [Entry, Entry];
}
export interface Challenge {
  from: string;
  to: string;
  format: Format;
  rules: TeamRules;
  teamId: string;
  at: number;
}

/** Queues and challenges. Pure bookkeeping: the hub does I/O and team checks. */
export class Matchmaker {
  /** One waiting list; players only pair when format AND rules match. */
  private queue: Entry[] = [];
  /** Outgoing challenge per challenger (one at a time). */
  private challenges = new Map<string, Challenge>();

  queuedEntry(userId: string): Entry | null {
    return this.queue.find((e) => e.userId === userId) ?? null;
  }

  queuedFormat(userId: string): Format | null {
    return this.queuedEntry(userId)?.format ?? null;
  }

  /** Adds a player to the queue; returns a pairing when a matching opponent was waiting. */
  enqueue(userId: string, format: Format, teamId: string, rules: TeamRules): Pairing | null {
    this.dequeue(userId);
    const other = this.queue.find((e) => e.format === format && sameRules(e.rules, rules));
    if (other) {
      this.queue.splice(this.queue.indexOf(other), 1);
      return { format, rules, players: [other, { userId, teamId, format, rules }] };
    }
    this.queue.push({ userId, teamId, format, rules });
    return null;
  }

  dequeue(userId: string): boolean {
    const before = this.queue.length;
    this.queue = this.queue.filter((e) => e.userId !== userId);
    return this.queue.length !== before;
  }

  outgoing(userId: string): Challenge | null {
    return this.challenges.get(userId) ?? null;
  }

  incoming(userId: string): Challenge[] {
    return [...this.challenges.values()].filter((c) => c.to === userId);
  }

  challenge(from: string, to: string, format: Format, teamId: string, rules: TeamRules, now = Date.now()): string | null {
    if (from === to) return 'You cannot challenge yourself';
    if (this.challenges.has(from)) return 'You already have a pending challenge';
    const reverse = this.challenges.get(to);
    if (reverse && reverse.to === from) return 'They already challenged you — accept it instead';
    this.challenges.set(from, { from, to, format, rules, teamId, at: now });
    return null;
  }

  cancel(from: string): Challenge | null {
    const c = this.challenges.get(from) ?? null;
    this.challenges.delete(from);
    return c;
  }

  /** The challenged player answers. Returns the challenge (removed) or null if none. */
  take(from: string, to: string): Challenge | null {
    const c = this.challenges.get(from);
    if (!c || c.to !== to) return null;
    this.challenges.delete(from);
    return c;
  }

  /** Removes everything involving a user; returns challenges that were dropped. */
  removeUser(userId: string): Challenge[] {
    this.dequeue(userId);
    const dropped: Challenge[] = [];
    for (const [k, c] of this.challenges) {
      if (c.from === userId || c.to === userId) {
        dropped.push(c);
        this.challenges.delete(k);
      }
    }
    return dropped;
  }
}
