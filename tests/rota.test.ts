import { describe, expect, it } from 'vitest';
import { rotaOrder, statusForChore } from '../src/logic/rota';
import type { Chore, ChoreCompletion, FlatMember } from '../src/types';

const member = (userId: string, joinedAt: string): FlatMember => ({
  id: `m-${userId}`,
  flatId: 'flat1',
  userId,
  displayName: userId,
  joinedAt,
});

const alice = member('alice', '2026-12-01T09:00:00.000Z');
const bob = member('bob', '2026-12-02T09:00:00.000Z');
const carol = member('carol', '2026-12-03T09:00:00.000Z');
const members = [carol, alice, bob]; // deliberately unordered

const chore: Chore = {
  id: 'chore1',
  flatId: 'flat1',
  title: 'Vacuum the lounge',
  cadenceDays: 7,
  createdAt: '2026-12-04T09:00:00.000Z',
};

const completion = (by: string, at: string, n: number): ChoreCompletion => ({
  id: `c${n}`,
  choreId: 'chore1',
  flatId: 'flat1',
  completedBy: by,
  completedAt: at,
});

describe('rotaOrder', () => {
  it('orders members by join time, earliest first', () => {
    expect(rotaOrder(members).map((m) => m.userId)).toEqual(['alice', 'bob', 'carol']);
  });
});

describe('statusForChore', () => {
  it('starts with the earliest joiner, due one cadence after creation', () => {
    const status = statusForChore(chore, members, [], new Date('2026-12-05T09:00:00.000Z'));
    expect(status.assignedTo?.userId).toBe('alice');
    expect(status.dueAt).toBe('2026-12-11T09:00:00.000Z');
    expect(status.overdue).toBe(false);
    expect(status.timesCompleted).toBe(0);
  });

  it('flags the chore overdue once the due date passes', () => {
    const status = statusForChore(chore, members, [], new Date('2026-12-12T09:00:00.000Z'));
    expect(status.overdue).toBe(true);
  });

  it('advances the turn round-robin with each completion and re-anchors the due date', () => {
    const one = [completion('alice', '2026-12-10T09:00:00.000Z', 1)];
    let status = statusForChore(chore, members, one, new Date('2026-12-10T10:00:00.000Z'));
    expect(status.assignedTo?.userId).toBe('bob');
    expect(status.dueAt).toBe('2026-12-17T09:00:00.000Z');
    expect(status.lastCompletion?.completedBy).toBe('alice');

    const two = [...one, completion('bob', '2026-12-16T09:00:00.000Z', 2)];
    status = statusForChore(chore, members, two, new Date('2026-12-16T10:00:00.000Z'));
    expect(status.assignedTo?.userId).toBe('carol');

    const three = [...two, completion('carol', '2026-12-20T09:00:00.000Z', 3)];
    status = statusForChore(chore, members, three, new Date('2026-12-20T10:00:00.000Z'));
    expect(status.assignedTo?.userId).toBe('alice'); // wraps around
    expect(status.timesCompleted).toBe(3);
  });

  it('ignores completions belonging to other chores', () => {
    const other: ChoreCompletion = {
      id: 'cx',
      choreId: 'another-chore',
      flatId: 'flat1',
      completedBy: 'alice',
      completedAt: '2026-12-10T09:00:00.000Z',
    };
    const status = statusForChore(chore, members, [other], new Date('2026-12-05T09:00:00.000Z'));
    expect(status.assignedTo?.userId).toBe('alice');
    expect(status.timesCompleted).toBe(0);
  });

  it('handles a flat with no members', () => {
    const status = statusForChore(chore, [], [], new Date('2026-12-05T09:00:00.000Z'));
    expect(status.assignedTo).toBeNull();
  });
});
