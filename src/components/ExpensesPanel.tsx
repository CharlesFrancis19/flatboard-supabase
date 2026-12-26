import { useMemo, useState } from 'react';
import type { ExpenseWithShares, FlatMember } from '../types';
import { computeBalances, simplifyDebts } from '../logic/expenses';
import { formatDate, formatMoney, parseMoneyToCents } from '../lib/format';

interface Props {
  members: FlatMember[];
  expenses: ExpenseWithShares[];
  currentUserId: string;
  onAddExpense: (input: {
    description: string;
    amountCents: number;
    splitAmongUserIds: string[];
  }) => Promise<void>;
}

export default function ExpensesPanel({ members, expenses, currentUserId, onAddExpense }: Props) {
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState('');
  const [splitAmong, setSplitAmong] = useState<string[] | null>(null); // null = everyone
  const [busy, setBusy] = useState(false);

  const memberName = (userId: string) =>
    members.find((m) => m.userId === userId)?.displayName ?? 'Former flatmate';

  const selected = splitAmong ?? members.map((m) => m.userId);

  const balances = useMemo(() => computeBalances(expenses), [expenses]);
  const transfers = useMemo(() => simplifyDebts(balances), [balances]);

  const toggleSplit = (userId: string) => {
    const base = selected.includes(userId)
      ? selected.filter((id) => id !== userId)
      : [...selected, userId];
    setSplitAmong(base);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cents = parseMoneyToCents(amount);
    if (!description.trim() || cents === null || selected.length === 0) return;
    setBusy(true);
    try {
      await onAddExpense({
        description: description.trim(),
        amountCents: cents,
        splitAmongUserIds: selected,
      });
      setDescription('');
      setAmount('');
      setSplitAmong(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel">
      <h2>💸 Expenses</h2>

      <form onSubmit={submit}>
        <div className="row">
          <div>
            <label htmlFor="exp-desc">What was it?</label>
            <input
              id="exp-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="e.g. Power bill, toilet paper run"
            />
          </div>
          <div style={{ flex: '0 0 120px' }}>
            <label htmlFor="exp-amount">You paid ($)</label>
            <input
              id="exp-amount"
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0.00"
            />
          </div>
        </div>
        <div className="checks">
          <span className="muted">Split between:</span>
          {members.map((m) => (
            <label key={m.userId}>
              <input
                type="checkbox"
                checked={selected.includes(m.userId)}
                onChange={() => toggleSplit(m.userId)}
              />
              {m.displayName}{m.userId === currentUserId ? ' (you)' : ''}
            </label>
          ))}
        </div>
        <button type="submit" disabled={busy}>Add expense</button>
      </form>

      <h3>Balances</h3>
      {members.length === 0 && <p className="muted">No members yet.</p>}
      <ul className="clean">
        {members.map((m) => {
          const net = balances.get(m.userId) ?? 0;
          return (
            <li key={m.userId}>
              <span>{m.displayName}{m.userId === currentUserId ? ' (you)' : ''}</span>
              <span className={net > 0 ? 'positive' : net < 0 ? 'negative' : 'muted'}>
                {net > 0 ? `is owed ${formatMoney(net)}` : net < 0 ? `owes ${formatMoney(-net)}` : 'settled up'}
              </span>
            </li>
          );
        })}
      </ul>

      <h3>Settle up</h3>
      {transfers.length === 0 ? (
        <p className="muted">Nobody owes anything right now. 🎉</p>
      ) : (
        <ul className="clean">
          {transfers.map((t, i) => (
            <li key={i}>
              <span>
                {memberName(t.fromUserId)} pays {memberName(t.toUserId)}
              </span>
              <strong>{formatMoney(t.amountCents)}</strong>
            </li>
          ))}
        </ul>
      )}

      <h3>Recent expenses</h3>
      {expenses.length === 0 && <p className="muted">No expenses yet.</p>}
      <ul className="clean">
        {[...expenses].reverse().slice(0, 10).map(({ expense, shares }) => (
          <li key={expense.id}>
            <div>
              <strong>{expense.description}</strong>
              <div className="muted">
                {memberName(expense.paidBy)} paid · {formatDate(expense.createdAt)} · split{' '}
                {shares.length} way{shares.length === 1 ? '' : 's'}
              </div>
            </div>
            <strong>{formatMoney(expense.amountCents)}</strong>
          </li>
        ))}
      </ul>
    </section>
  );
}
