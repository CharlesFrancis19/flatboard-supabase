import { describe, expect, it } from 'vitest';
import { DemoAdapter } from '../src/lib/demoAdapter';
import { computeBalances, simplifyDebts } from '../src/logic/expenses';
import { statusForChore } from '../src/logic/rota';

// End-to-end flow against the demo adapter: two flatmates, one flat, a chore
// that changes hands when completed, and an expense that produces a balance
// and a settle-up transfer. This is the same flow the UI drives in demo mode.
describe('DemoAdapter end-to-end', () => {
  it('runs the full flat lifecycle: join by code, rota hand-over, expense balances', async () => {
    const db = new DemoAdapter();
    expect(db.mode).toBe('demo');

    // Alice signs up and creates the flat.
    const alice = await db.signUp('alice@example.com', 'pw-alice', 'Alice');
    const flat = await db.createFlat('12 View Road');
    expect(flat.code).toHaveLength(6);

    // Bob signs up and joins with the code.
    await db.signOut();
    expect(await db.getCurrentUser()).toBeNull();
    const bob = await db.signUp('bob@example.com', 'pw-bob', 'Bob');
    const joined = await db.joinFlatByCode(flat.code.toLowerCase()); // codes are case-insensitive
    expect(joined.id).toBe(flat.id);

    const members = await db.listMembers(flat.id);
    expect(members.map((m) => m.displayName)).toEqual(['Alice', 'Bob']);

    // A bad code is rejected.
    await expect(db.joinFlatByCode('ZZZZZZ')).rejects.toThrow(/no flat found/i);

    // Alice adds a weekly chore; it starts on Alice (earliest joiner).
    await db.signIn('alice@example.com', 'pw-alice');
    const chore = await db.createChore(flat.id, 'Clean the bathroom', 7);
    let status = statusForChore(chore, members, await db.listCompletions(flat.id));
    expect(status.assignedTo?.userId).toBe(alice.id);
    expect(status.timesCompleted).toBe(0);

    // Completing the chore records who did it and hands the turn to Bob.
    const completion = await db.completeChore(flat.id, chore.id);
    expect(completion.completedBy).toBe(alice.id);
    status = statusForChore(chore, members, await db.listCompletions(flat.id));
    expect(status.assignedTo?.userId).toBe(bob.id);
    expect(status.timesCompleted).toBe(1);

    // Alice pays $100 for power, split equally: Bob owes Alice $50.
    await db.addExpense(flat.id, {
      description: 'Power bill',
      amountCents: 10000,
      splitAmongUserIds: [alice.id, bob.id],
    });
    const expenses = await db.listExpenses(flat.id);
    expect(expenses).toHaveLength(1);
    expect(expenses[0].shares.map((s) => s.shareCents).sort()).toEqual([5000, 5000]);

    const balances = computeBalances(expenses);
    expect(balances.get(alice.id)).toBe(5000);
    expect(balances.get(bob.id)).toBe(-5000);
    expect(simplifyDebts(balances)).toEqual([
      { fromUserId: bob.id, toUserId: alice.id, amountCents: 5000 },
    ]);
  });

  it('notifies subscribers when a chore is completed (local realtime)', async () => {
    const db = new DemoAdapter();
    await db.signUp('carol@example.com', 'pw-carol', 'Carol');
    const flat = await db.createFlat('Realtime Flat');
    const chore = await db.createChore(flat.id, 'Bins', 3);

    let notifications = 0;
    const unsubscribe = db.subscribeToFlat(flat.id, () => notifications++);
    await db.completeChore(flat.id, chore.id);
    expect(notifications).toBe(1);

    unsubscribe();
    await db.completeChore(flat.id, chore.id);
    expect(notifications).toBe(1); // no further notifications after unsubscribe
  });

  it('keeps flats separate: members only see their own flats', async () => {
    const db = new DemoAdapter();
    await db.signUp('dave@example.com', 'pw-dave', 'Dave');
    const davesFlat = await db.createFlat('Dave Place');
    await db.signOut();
    await db.signUp('erin@example.com', 'pw-erin', 'Erin');
    expect(await db.listMyFlats()).toEqual([]);
    await db.createFlat('Erin Place');
    const mine = await db.listMyFlats();
    expect(mine.map((f) => f.id)).not.toContain(davesFlat.id);
    expect(mine).toHaveLength(1);
  });
});
