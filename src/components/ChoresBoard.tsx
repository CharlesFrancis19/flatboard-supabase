import { useState } from 'react';
import type { Chore, ChoreCompletion, FlatMember } from '../types';
import { statusForChore } from '../logic/rota';
import { formatDate } from '../lib/format';

interface Props {
  members: FlatMember[];
  chores: Chore[];
  completions: ChoreCompletion[];
  onComplete: (choreId: string) => Promise<void>;
  onAddChore: (title: string, cadenceDays: number) => Promise<void>;
}

export default function ChoresBoard({ members, chores, completions, onComplete, onAddChore }: Props) {
  const [title, setTitle] = useState('');
  const [cadence, setCadence] = useState('7');
  const [busy, setBusy] = useState<string | null>(null);

  const memberName = (userId: string) =>
    members.find((m) => m.userId === userId)?.displayName ?? 'Someone';

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const days = Number.parseInt(cadence, 10);
    if (!title.trim() || !Number.isFinite(days) || days < 1) return;
    setBusy('add');
    try {
      await onAddChore(title.trim(), days);
      setTitle('');
    } finally {
      setBusy(null);
    }
  };

  const complete = async (choreId: string) => {
    setBusy(choreId);
    try {
      await onComplete(choreId);
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="panel">
      <h2>🧹 Chores rota <span className="live-dot">● live</span></h2>
      {chores.length === 0 && <p className="muted">No chores yet — add the first one below.</p>}
      <ul className="clean">
        {chores.map((chore) => {
          const status = statusForChore(chore, members, completions);
          const last = status.lastCompletion;
          return (
            <li key={chore.id}>
              <div>
                <strong>{chore.title}</strong>
                <div className="muted">
                  {status.assignedTo ? (
                    <>
                      {status.assignedTo.displayName}&rsquo;s turn · due{' '}
                      <span className={status.overdue ? 'overdue' : undefined}>
                        {formatDate(status.dueAt)}{status.overdue ? ' (overdue)' : ''}
                      </span>
                    </>
                  ) : (
                    'No members yet'
                  )}
                </div>
                <div className="muted">
                  Every {chore.cadenceDays} day{chore.cadenceDays === 1 ? '' : 's'} · done{' '}
                  {status.timesCompleted} time{status.timesCompleted === 1 ? '' : 's'}
                  {last ? ` · last by ${memberName(last.completedBy)}, ${formatDate(last.completedAt)}` : ''}
                </div>
              </div>
              <button
                className="small"
                disabled={busy === chore.id}
                onClick={() => void complete(chore.id)}
              >
                Mark done
              </button>
            </li>
          );
        })}
      </ul>

      <form onSubmit={submit}>
        <div className="row">
          <div>
            <label htmlFor="chore-title">New chore</label>
            <input
              id="chore-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Vacuum the lounge"
            />
          </div>
          <div style={{ flex: '0 0 130px' }}>
            <label htmlFor="chore-cadence">Every (days)</label>
            <input
              id="chore-cadence"
              type="number"
              min={1}
              max={365}
              value={cadence}
              onChange={(e) => setCadence(e.target.value)}
            />
          </div>
          <button type="submit" disabled={busy === 'add'}>Add chore</button>
        </div>
      </form>
    </section>
  );
}
