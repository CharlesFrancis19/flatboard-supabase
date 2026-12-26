import { useCallback, useEffect, useState } from 'react';
import { getDb } from './lib/db';
import type { Chore, ChoreCompletion, ExpenseWithShares, Flat, FlatMember, User } from './types';
import ChoresBoard from './components/ChoresBoard';
import ExpensesPanel from './components/ExpensesPanel';

const db = getDb();

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [flats, setFlats] = useState<Flat[]>([]);
  const [activeFlat, setActiveFlat] = useState<Flat | null>(null);
  const [members, setMembers] = useState<FlatMember[]>([]);
  const [chores, setChores] = useState<Chore[]>([]);
  const [completions, setCompletions] = useState<ChoreCompletion[]>([]);
  const [expenses, setExpenses] = useState<ExpenseWithShares[]>([]);

  // --- auth session ---
  useEffect(() => {
    void db.getCurrentUser().then((u) => {
      setUser(u);
      setAuthReady(true);
    });
    return db.onAuthChange(setUser);
  }, []);

  const run = useCallback(async (fn: () => Promise<void>) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
    }
  }, []);

  // --- flats ---
  const loadFlats = useCallback(async () => {
    const mine = await db.listMyFlats();
    setFlats(mine);
    setActiveFlat((current) => current ?? mine[0] ?? null);
  }, []);

  useEffect(() => {
    if (user) void run(loadFlats);
    else {
      setFlats([]);
      setActiveFlat(null);
    }
  }, [user, loadFlats, run]);

  // --- board data for the active flat, kept live via the adapter ---
  const loadBoard = useCallback(async () => {
    if (!activeFlat) return;
    const [m, c, done, ex] = await Promise.all([
      db.listMembers(activeFlat.id),
      db.listChores(activeFlat.id),
      db.listCompletions(activeFlat.id),
      db.listExpenses(activeFlat.id),
    ]);
    setMembers(m);
    setChores(c);
    setCompletions(done);
    setExpenses(ex);
  }, [activeFlat]);

  useEffect(() => {
    if (!activeFlat) return;
    void run(loadBoard);
    // Realtime (Supabase) / local events (demo): refresh when anything changes.
    return db.subscribeToFlat(activeFlat.id, () => void loadBoard());
  }, [activeFlat, loadBoard, run]);

  if (!authReady) {
    return (
      <div className="app">
        <p className="muted">Loading FlatBoard…</p>
      </div>
    );
  }

  return (
    <div className="app">
      <header className="top">
        <div>
          <h1>Flat<span className="board">Board</span></h1>
          <p className="tagline">Flat chores &amp; expenses, powered by Supabase.</p>
        </div>
        {user && (
          <button className="secondary" onClick={() => void run(async () => db.signOut())}>
            Sign out ({user.displayName})
          </button>
        )}
      </header>

      {db.mode === 'demo' && (
        <div className="banner">
          <strong>Demo mode.</strong> No Supabase project is connected, so FlatBoard is running on a
          local in-browser data layer — same features, but data stays in this browser and
          &ldquo;accounts&rdquo; are simulated. Add <code>VITE_SUPABASE_URL</code> and{' '}
          <code>VITE_SUPABASE_ANON_KEY</code> to go live (see the README).
        </div>
      )}

      {error && <div className="error">{error}</div>}

      {!user ? (
        <AuthForm onDone={setUser} />
      ) : (
        <>
          <FlatBar
            flats={flats}
            activeFlat={activeFlat}
            onSelect={setActiveFlat}
            onChanged={loadFlats}
            run={run}
          />
          {activeFlat && (
            <>
              <section className="panel">
                <h2>{activeFlat.name}</h2>
                <p>
                  Flat code: <span className="code">{activeFlat.code}</span>{' '}
                  <span className="muted">— flatmates join with this code.</span>
                </p>
                <div className="chips">
                  {members.map((m) => (
                    <span key={m.id} className={m.userId === user.id ? 'chip you' : 'chip'}>
                      {m.displayName}{m.userId === user.id ? ' (you)' : ''}
                    </span>
                  ))}
                </div>
              </section>
              <div className="grid">
                <ChoresBoard
                  members={members}
                  chores={chores}
                  completions={completions}
                  onComplete={async (choreId) => {
                    await run(async () => {
                      await db.completeChore(activeFlat.id, choreId);
                      await loadBoard();
                    });
                  }}
                  onAddChore={async (title, cadenceDays) => {
                    await run(async () => {
                      await db.createChore(activeFlat.id, title, cadenceDays);
                      await loadBoard();
                    });
                  }}
                />
                <ExpensesPanel
                  members={members}
                  expenses={expenses}
                  currentUserId={user.id}
                  onAddExpense={async (input) => {
                    await run(async () => {
                      await db.addExpense(activeFlat.id, input);
                      await loadBoard();
                    });
                  }}
                />
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

function AuthForm({ onDone }: { onDone: (user: User) => void }) {
  const [mode, setMode] = useState<'signin' | 'signup'>('signup');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    try {
      const user =
        mode === 'signup'
          ? await db.signUp(email, password, displayName)
          : await db.signIn(email, password);
      onDone(user);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Auth failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel" style={{ maxWidth: 440 }}>
      <div className="tabs">
        <button className={mode === 'signup' ? 'active' : ''} onClick={() => setMode('signup')}>
          Sign up
        </button>
        <button className={mode === 'signin' ? 'active' : ''} onClick={() => setMode('signin')}>
          Sign in
        </button>
      </div>
      {formError && <div className="error">{formError}</div>}
      <form onSubmit={submit}>
        {mode === 'signup' && (
          <>
            <label htmlFor="auth-name">Your name (shown to flatmates)</label>
            <input
              id="auth-name"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              required
            />
          </>
        )}
        <label htmlFor="auth-email">Email</label>
        <input
          id="auth-email"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
        <label htmlFor="auth-password">Password</label>
        <input
          id="auth-password"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
        <p>
          <button type="submit" disabled={busy}>
            {mode === 'signup' ? 'Create account' : 'Sign in'}
          </button>
        </p>
      </form>
    </section>
  );
}

interface FlatBarProps {
  flats: Flat[];
  activeFlat: Flat | null;
  onSelect: (flat: Flat) => void;
  onChanged: () => Promise<void>;
  run: (fn: () => Promise<void>) => Promise<void>;
}

function FlatBar({ flats, activeFlat, onSelect, onChanged, run }: FlatBarProps) {
  const [newName, setNewName] = useState('');
  const [joinCode, setJoinCode] = useState('');

  return (
    <section className="panel">
      <h2>Your flats</h2>
      {flats.length > 0 && (
        <>
          <label htmlFor="flat-select">Open flat</label>
          <select
            id="flat-select"
            value={activeFlat?.id ?? ''}
            onChange={(e) => {
              const flat = flats.find((f) => f.id === e.target.value);
              if (flat) onSelect(flat);
            }}
          >
            {flats.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </>
      )}
      <div className="grid">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!newName.trim()) return;
            void run(async () => {
              const flat = await db.createFlat(newName.trim());
              setNewName('');
              await onChanged();
              onSelect(flat);
            });
          }}
        >
          <label htmlFor="flat-name">Start a new flat</label>
          <div className="row">
            <input
              id="flat-name"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="e.g. 12 View Road"
            />
            <button type="submit">Create</button>
          </div>
        </form>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!joinCode.trim()) return;
            void run(async () => {
              const flat = await db.joinFlatByCode(joinCode.trim());
              setJoinCode('');
              await onChanged();
              onSelect(flat);
            });
          }}
        >
          <label htmlFor="flat-code">Join with a flat code</label>
          <div className="row">
            <input
              id="flat-code"
              value={joinCode}
              onChange={(e) => setJoinCode(e.target.value)}
              placeholder="e.g. K7QX2M"
            />
            <button type="submit">Join</button>
          </div>
        </form>
      </div>
    </section>
  );
}
