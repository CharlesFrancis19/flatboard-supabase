import { describe, expect, it } from 'vitest';
import { computeBalances, simplifyDebts, splitEqually } from '../src/logic/expenses';
import type { ExpenseWithShares } from '../src/types';

describe('splitEqually', () => {
  it('splits evenly when the amount divides cleanly', () => {
    const shares = splitEqually(9000, ['a', 'b', 'c']);
    expect([...shares.values()]).toEqual([3000, 3000, 3000]);
  });

  it('hands the remainder out one cent at a time and always sums to the amount', () => {
    const shares = splitEqually(10000, ['a', 'b', 'c']);
    expect([...shares.values()]).toEqual([3334, 3333, 3333]);
    expect([...shares.values()].reduce((x, y) => x + y, 0)).toBe(10000);
  });

  it('handles a single member and a zero amount', () => {
    expect([...splitEqually(1234, ['a']).values()]).toEqual([1234]);
    expect([...splitEqually(0, ['a', 'b']).values()]).toEqual([0, 0]);
  });

  it('rejects an empty split list and negative amounts', () => {
    expect(() => splitEqually(100, [])).toThrow();
    expect(() => splitEqually(-5, ['a'])).toThrow();
  });
});

function expense(
  id: string,
  paidBy: string,
  amountCents: number,
  shares: [string, number][],
): ExpenseWithShares {
  return {
    expense: {
      id,
      flatId: 'flat1',
      description: id,
      amountCents,
      paidBy,
      createdAt: '2026-12-20T00:00:00.000Z',
    },
    shares: shares.map(([userId, shareCents], i) => ({
      id: `${id}-share-${i}`,
      expenseId: id,
      flatId: 'flat1',
      userId,
      shareCents,
    })),
  };
}

describe('computeBalances', () => {
  it('nets payments against shares and always sums to zero', () => {
    const items = [
      expense('e1', 'alice', 9000, [['alice', 3000], ['bob', 3000], ['carol', 3000]]),
      expense('e2', 'bob', 3000, [['alice', 1500], ['bob', 1500]]),
    ];
    const balances = computeBalances(items);
    expect(balances.get('alice')).toBe(9000 - 3000 - 1500);
    expect(balances.get('bob')).toBe(3000 - 3000 - 1500);
    expect(balances.get('carol')).toBe(-3000);
    expect([...balances.values()].reduce((x, y) => x + y, 0)).toBe(0);
  });

  it('returns an empty map for no expenses', () => {
    expect(computeBalances([]).size).toBe(0);
  });
});

describe('simplifyDebts', () => {
  it('settles a simple two-person debt in one transfer', () => {
    const transfers = simplifyDebts(new Map([['alice', 5000], ['bob', -5000]]));
    expect(transfers).toEqual([{ fromUserId: 'bob', toUserId: 'alice', amountCents: 5000 }]);
  });

  it('collapses a chain: if Bob owes Alice and Alice owes Carol, Bob pays Carol path is minimised', () => {
    // alice +2000 (owed), bob -3000, carol +1000 (owed)
    const balances = new Map([['alice', 2000], ['bob', -3000], ['carol', 1000]]);
    const transfers = simplifyDebts(balances);
    // Applying the transfers must zero everyone out.
    const after = new Map(balances);
    for (const t of transfers) {
      after.set(t.fromUserId, (after.get(t.fromUserId) ?? 0) + t.amountCents);
      after.set(t.toUserId, (after.get(t.toUserId) ?? 0) - t.amountCents);
    }
    expect([...after.values()]).toEqual([0, 0, 0]);
    expect(transfers.length).toBeLessThanOrEqual(2);
    expect(transfers.reduce((sum, t) => sum + t.amountCents, 0)).toBe(3000);
  });

  it('matches the largest debtor with the largest creditor first', () => {
    const balances = new Map([
      ['alice', 8000],
      ['bob', -5000],
      ['carol', -3000],
      ['dave', 0],
    ]);
    const transfers = simplifyDebts(balances);
    expect(transfers[0]).toEqual({ fromUserId: 'bob', toUserId: 'alice', amountCents: 5000 });
    expect(transfers).toHaveLength(2);
    expect(transfers.reduce((sum, t) => sum + t.amountCents, 0)).toBe(8000);
  });

  it('returns nothing when everyone is settled', () => {
    expect(simplifyDebts(new Map([['alice', 0], ['bob', 0]]))).toEqual([]);
  });
});
