// Pure money logic for FlatBoard expenses. All amounts are integer cents so
// splits and balances never drift on floating point.

import type { ExpenseWithShares, Transfer } from '../types';

/**
 * Split `amountCents` equally among `memberIds`.
 * The remainder (amount % n) is handed out one cent at a time to the first
 * members in the given order, so the shares always sum exactly to the amount.
 */
export function splitEqually(amountCents: number, memberIds: string[]): Map<string, number> {
  if (!Number.isInteger(amountCents) || amountCents < 0) {
    throw new Error('amountCents must be a non-negative integer');
  }
  if (memberIds.length === 0) {
    throw new Error('cannot split an expense among zero members');
  }
  const base = Math.floor(amountCents / memberIds.length);
  const remainder = amountCents - base * memberIds.length;
  const shares = new Map<string, number>();
  memberIds.forEach((userId, i) => {
    shares.set(userId, base + (i < remainder ? 1 : 0));
  });
  return shares;
}

/**
 * Net balance per user across all expenses.
 * Positive = the flat owes this person money (they fronted more than their share).
 * Negative = this person owes the flat.
 * The balances always sum to zero.
 */
export function computeBalances(items: ExpenseWithShares[]): Map<string, number> {
  const balances = new Map<string, number>();
  const add = (userId: string, delta: number) =>
    balances.set(userId, (balances.get(userId) ?? 0) + delta);

  for (const { expense, shares } of items) {
    add(expense.paidBy, expense.amountCents);
    for (const share of shares) {
      add(share.userId, -share.shareCents);
    }
  }
  return balances;
}

/**
 * Greedy debt simplification: repeatedly match the largest debtor with the
 * largest creditor until everyone is settled. Produces at most n-1 transfers
 * for n non-zero balances.
 */
export function simplifyDebts(balances: Map<string, number>): Transfer[] {
  const debtors: { userId: string; amount: number }[] = []; // amount = cents owed (positive)
  const creditors: { userId: string; amount: number }[] = []; // amount = cents owed to them (positive)

  for (const [userId, net] of balances) {
    if (net < 0) debtors.push({ userId, amount: -net });
    else if (net > 0) creditors.push({ userId, amount: net });
  }
  const byAmountDesc = (a: { amount: number }, b: { amount: number }) => b.amount - a.amount;
  debtors.sort(byAmountDesc);
  creditors.sort(byAmountDesc);

  const transfers: Transfer[] = [];
  let d = 0;
  let c = 0;
  while (d < debtors.length && c < creditors.length) {
    const pay = Math.min(debtors[d].amount, creditors[c].amount);
    if (pay > 0) {
      transfers.push({ fromUserId: debtors[d].userId, toUserId: creditors[c].userId, amountCents: pay });
    }
    debtors[d].amount -= pay;
    creditors[c].amount -= pay;
    if (debtors[d].amount === 0) d++;
    if (creditors[c].amount === 0) c++;
  }
  return transfers;
}
