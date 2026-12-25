import type { Format } from '@arena/shared';

export interface Entry {
  userId: string;
  teamId: string;
}
export interface Pairing {
  format: Format;
  players: [Entry, Entry];
}
export interface Challenge {
  from: string;
  to: string;
  format: Format;
  teamId: string;
  at: number;
}

/** Queues and challenges. Pure bookkeeping: the hub does I/O and team checks. */
export class Matchmaker {
  private queues: Record<Format, Entry[]> = { singles: [], doubles: [] };
  /** Outgoing challenge per challenger (one at a time). */
  private challenges = new Map<string, Challenge>();

  queuedFormat(userId: string): Format | null {
    for (const f of ['singles', 'doubles'] as Format[]) if (this.queues[f].some((e) => e.userId === userId)) return f;
    return null;
  }

  /** Adds a player to a queue; returns a pairing when an opponent was waiting. */
  enqueue(userId: string, format: Format, teamId: string): Pairing | null {
    this.dequeue(userId);
    const q = this.queues[format];
    const other = q.find((e) => e.userId !== userId);
    if (other) {
      q.splice(q.indexOf(other), 1);
      return { format, players: [other, { userId, teamId }] };
    }
    q.push({ userId, teamId });
    return null;
  }

  dequeue(userId: string): boolean {
    let removed = false;
    for (const f of ['singles', 'doubles'] as Format[]) {
      const before = this.queues[f].length;
      this.queues[f] = this.queues[f].filter((e) => e.userId !== userId);
      removed ||= this.queues[f].length !== before;
    }
    return removed;
  }

  outgoing(userId: string): Challenge | null {
    return this.challenges.get(userId) ?? null;
  }

  incoming(userId: string): Challenge[] {
    return [...this.challenges.values()].filter((c) => c.to === userId);
  }

  challenge(from: string, to: string, format: Format, teamId: string, now = Date.now()): string | null {
    if (from === to) return 'You cannot challenge yourself';
    if (this.challenges.has(from)) return 'You already have a pending challenge';
    const reverse = this.challenges.get(to);
    if (reverse && reverse.to === from) return 'They already challenged you — accept it instead';
    this.challenges.set(from, { from, to, format, teamId, at: now });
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
