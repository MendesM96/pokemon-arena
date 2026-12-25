import { describe, expect, it } from 'vitest';
import { Matchmaker } from '../src/matchmaking';

describe('matchmaker', () => {
  it('pairs two players in the same format queue', () => {
    const mm = new Matchmaker();
    expect(mm.enqueue('a', 'singles', 't1')).toBeNull();
    expect(mm.enqueue('b', 'doubles', 't2')).toBeNull();
    expect(mm.queuedFormat('a')).toBe('singles');
    const p = mm.enqueue('c', 'singles', 't3');
    expect(p?.players.map((e) => e.userId)).toEqual(['a', 'c']);
    expect(mm.queuedFormat('a')).toBeNull();
    expect(mm.queuedFormat('b')).toBe('doubles');
  });
  it('re-queueing moves a player and never pairs them with themselves', () => {
    const mm = new Matchmaker();
    mm.enqueue('a', 'singles', 't');
    expect(mm.enqueue('a', 'singles', 't')).toBeNull();
    expect(mm.enqueue('a', 'doubles', 't')).toBeNull();
    expect(mm.queuedFormat('a')).toBe('doubles');
    expect(mm.dequeue('a')).toBe(true);
    expect(mm.dequeue('a')).toBe(false);
  });
  it('handles challenges', () => {
    const mm = new Matchmaker();
    expect(mm.challenge('a', 'a', 'singles', 't')).toMatch(/yourself/);
    expect(mm.challenge('a', 'b', 'singles', 't')).toBeNull();
    expect(mm.challenge('a', 'c', 'singles', 't')).toMatch(/pending/);
    expect(mm.challenge('b', 'a', 'singles', 't')).toMatch(/accept/);
    expect(mm.incoming('b').map((c) => c.from)).toEqual(['a']);
    expect(mm.take('a', 'c')).toBeNull();
    expect(mm.take('a', 'b')?.format).toBe('singles');
    expect(mm.outgoing('a')).toBeNull();
  });
  it('drops everything for a user who leaves', () => {
    const mm = new Matchmaker();
    mm.enqueue('a', 'singles', 't');
    mm.challenge('a', 'b', 'doubles', 't');
    mm.challenge('c', 'a', 'singles', 't');
    expect(mm.removeUser('a')).toHaveLength(2);
    expect(mm.queuedFormat('a')).toBeNull();
    expect(mm.outgoing('c')).toBeNull();
  });
});
