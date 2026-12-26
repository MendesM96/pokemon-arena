import { describe, expect, it } from 'vitest';
import { NO_RULES } from '@arena/shared';
import { Matchmaker } from '../src/matchmaking';

const NONE = NO_RULES;

describe('matchmaker', () => {
  it('pairs two players in the same format queue', () => {
    const mm = new Matchmaker();
    expect(mm.enqueue('a', 'singles', 't1', NONE)).toBeNull();
    expect(mm.enqueue('b', 'doubles', 't2', NONE)).toBeNull();
    expect(mm.queuedFormat('a')).toBe('singles');
    const p = mm.enqueue('c', 'singles', 't3', NONE);
    expect(p?.players.map((e) => e.userId)).toEqual(['a', 'c']);
    expect(mm.queuedFormat('a')).toBeNull();
    expect(mm.queuedFormat('b')).toBe('doubles');
  });
  it('re-queueing moves a player and never pairs them with themselves', () => {
    const mm = new Matchmaker();
    mm.enqueue('a', 'singles', 't', NONE);
    expect(mm.enqueue('a', 'singles', 't', NONE)).toBeNull();
    expect(mm.enqueue('a', 'doubles', 't', NONE)).toBeNull();
    expect(mm.queuedFormat('a')).toBe('doubles');
    expect(mm.dequeue('a')).toBe(true);
    expect(mm.dequeue('a')).toBe(false);
  });
  it('handles challenges', () => {
    const mm = new Matchmaker();
    expect(mm.challenge('a', 'a', 'singles', 't', NONE)).toMatch(/yourself/);
    expect(mm.challenge('a', 'b', 'singles', 't', NONE)).toBeNull();
    expect(mm.challenge('a', 'c', 'singles', 't', NONE)).toMatch(/pending/);
    expect(mm.challenge('b', 'a', 'singles', 't', NONE)).toMatch(/accept/);
    expect(mm.incoming('b').map((c) => c.from)).toEqual(['a']);
    expect(mm.take('a', 'c')).toBeNull();
    expect(mm.take('a', 'b')?.format).toBe('singles');
    expect(mm.outgoing('a')).toBeNull();
  });
  it('drops everything for a user who leaves', () => {
    const mm = new Matchmaker();
    mm.enqueue('a', 'singles', 't', NONE);
    mm.challenge('a', 'b', 'doubles', 't', NONE);
    mm.challenge('c', 'a', 'singles', 't', NONE);
    expect(mm.removeUser('a')).toHaveLength(2);
    expect(mm.queuedFormat('a')).toBeNull();
    expect(mm.outgoing('c')).toBeNull();
  });

  it('only pairs players whose rules match', () => {
    const mm = new Matchmaker();
    const noLeg = { blockLegendary: true, blockMythical: false };
    const noMyth = { blockLegendary: false, blockMythical: true };
    expect(mm.enqueue('a', 'singles', 't', noLeg)).toBeNull();
    expect(mm.enqueue('b', 'singles', 't', NONE)).toBeNull();
    expect(mm.enqueue('c', 'singles', 't', noMyth)).toBeNull();
    const p = mm.enqueue('d', 'singles', 't', noLeg);
    expect(p?.players.map((e) => e.userId)).toEqual(['a', 'd']);
    expect(p?.rules).toEqual(noLeg);
    expect(mm.queuedFormat('b')).toBe('singles');
    expect(mm.queuedEntry('c')?.rules).toEqual(noMyth);
    expect(mm.enqueue('e', 'singles', 't', NONE)?.players.map((x) => x.userId)).toEqual(['b', 'e']);
  });
  it('keeps the rules on a challenge', () => {
    const mm = new Matchmaker();
    const both = { blockLegendary: true, blockMythical: true };
    mm.challenge('a', 'b', 'doubles', 't', both);
    expect(mm.incoming('b')[0].rules).toEqual(both);
  });
});
