// Demo adapter: a fully local stand-in for the Supabase backend.
//
// It implements the exact same FlatBoardDb interface as the Supabase adapter
// so the UI, rota and money logic run end-to-end with zero setup. Data lives
// in localStorage (falling back to memory when localStorage is unavailable,
// e.g. under the test runner). "Auth" is a local simulation only — passwords
// are stored in plain text in your own browser and prove nothing. Nothing
// here is a real backend; connect Supabase (see README) for that.

import type {
  Chore,
  ChoreCompletion,
  ExpenseShare,
  ExpenseWithShares,
  Flat,
  FlatMember,
  User,
} from '../types';
import type { FlatBoardDb } from './db';
import { splitEqually } from '../logic/expenses';

const STORAGE_KEY = 'flatboard-demo-v1';

interface DemoUserRecord extends User {
  password: string; // demo only — plain text, local browser storage
}

interface DemoStore {
  users: DemoUserRecord[];
  sessionUserId: string | null;
  flats: Flat[];
  members: FlatMember[];
  chores: Chore[];
  completions: ChoreCompletion[];
  expenses: ExpenseWithShares['expense'][];
  shares: ExpenseShare[];
}

const emptyStore = (): DemoStore => ({
  users: [],
  sessionUserId: null,
  flats: [],
  members: [],
  chores: [],
  completions: [],
  expenses: [],
  shares: [],
});

// Storage shim: localStorage in the browser, a Map under Node/tests.
const memoryFallback = new Map<string, string>();
const storage = {
  get(key: string): string | null {
    try {
      return globalThis.localStorage?.getItem(key) ?? memoryFallback.get(key) ?? null;
    } catch {
      return memoryFallback.get(key) ?? null;
    }
  },
  set(key: string, value: string): void {
    try {
      globalThis.localStorage?.setItem(key, value);
    } catch {
      /* fall through to memory */
    }
    memoryFallback.set(key, value);
  },
};

function newId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID();
  return `id-${Date.now()}-${Math.floor(Math.random() * 1e9)}`;
}

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function newFlatCode(existing: Set<string>): string {
  let code = '';
  do {
    code = Array.from({ length: 6 }, () =>
      CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)],
    ).join('');
  } while (existing.has(code));
  return code;
}

const nowIso = () => new Date().toISOString();

export class DemoAdapter implements FlatBoardDb {
  readonly mode = 'demo' as const;
  private store: DemoStore;
  private readonly listeners = new Set<{ flatId: string; cb: () => void }>();
  private readonly authListeners = new Set<(user: User | null) => void>();

  constructor() {
    this.store = this.load();
    // Cross-tab "realtime": another tab writing the store refreshes this one.
    if (typeof globalThis.addEventListener === 'function') {
      globalThis.addEventListener('storage', (event: StorageEvent) => {
        if (event.key === STORAGE_KEY) {
          this.store = this.load();
          this.notifyAll();
        }
      });
    }
  }

  private load(): DemoStore {
    const raw = storage.get(STORAGE_KEY);
    if (!raw) return emptyStore();
    try {
      return { ...emptyStore(), ...(JSON.parse(raw) as DemoStore) };
    } catch {
      return emptyStore();
    }
  }

  private save(): void {
    storage.set(STORAGE_KEY, JSON.stringify(this.store));
  }

  private notify(flatId: string): void {
    for (const l of this.listeners) if (l.flatId === flatId) l.cb();
  }

  private notifyAll(): void {
    for (const l of this.listeners) l.cb();
  }

  private emitAuth(): void {
    void this.getCurrentUser().then((user) => {
      for (const cb of this.authListeners) cb(user);
    });
  }

  private publicUser(record: DemoUserRecord): User {
    return { id: record.id, email: record.email, displayName: record.displayName };
  }

  private sessionRecord(): DemoUserRecord | null {
    return this.store.users.find((u) => u.id === this.store.sessionUserId) ?? null;
  }

  private requireRecord(): DemoUserRecord {
    const record = this.sessionRecord();
    if (!record) throw new Error('You need to be signed in.');
    return record;
  }

  // --- Auth ---

  async getCurrentUser(): Promise<User | null> {
    const record = this.sessionRecord();
    return record ? this.publicUser(record) : null;
  }

  async signUp(email: string, password: string, displayName: string): Promise<User> {
    const normalized = email.trim().toLowerCase();
    if (this.store.users.some((u) => u.email === normalized)) {
      throw new Error('An account with that email already exists (demo auth).');
    }
    const record: DemoUserRecord = {
      id: newId(),
      email: normalized,
      displayName: displayName.trim() || normalized.split('@')[0],
      password,
    };
    this.store.users.push(record);
    this.store.sessionUserId = record.id;
    this.save();
    this.emitAuth();
    return this.publicUser(record);
  }

  async signIn(email: string, password: string): Promise<User> {
    const normalized = email.trim().toLowerCase();
    const record = this.store.users.find((u) => u.email === normalized);
    if (!record || record.password !== password) {
      throw new Error('No demo account matches that email and password.');
    }
    this.store.sessionUserId = record.id;
    this.save();
    this.emitAuth();
    return this.publicUser(record);
  }

  async signOut(): Promise<void> {
    this.store.sessionUserId = null;
    this.save();
    this.emitAuth();
  }

  onAuthChange(callback: (user: User | null) => void): () => void {
    this.authListeners.add(callback);
    return () => this.authListeners.delete(callback);
  }

  // --- Flats ---

  async createFlat(name: string): Promise<Flat> {
    const user = this.requireRecord();
    const flat: Flat = {
      id: newId(),
      name: name.trim(),
      code: newFlatCode(new Set(this.store.flats.map((f) => f.code))),
      createdBy: user.id,
      createdAt: nowIso(),
    };
    this.store.flats.push(flat);
    this.store.members.push({
      id: newId(),
      flatId: flat.id,
      userId: user.id,
      displayName: user.displayName,
      joinedAt: flat.createdAt,
    });
    this.save();
    this.notify(flat.id);
    return flat;
  }

  async joinFlatByCode(code: string): Promise<Flat> {
    const user = this.requireRecord();
    const flat = this.store.flats.find((f) => f.code === code.trim().toUpperCase());
    if (!flat) throw new Error('No flat found with that code.');
    if (!this.store.members.some((m) => m.flatId === flat.id && m.userId === user.id)) {
      this.store.members.push({
        id: newId(),
        flatId: flat.id,
        userId: user.id,
        displayName: user.displayName,
        joinedAt: nowIso(),
      });
      this.save();
      this.notify(flat.id);
    }
    return flat;
  }

  async listMyFlats(): Promise<Flat[]> {
    const user = this.requireRecord();
    const myFlatIds = new Set(
      this.store.members.filter((m) => m.userId === user.id).map((m) => m.flatId),
    );
    return this.store.flats.filter((f) => myFlatIds.has(f.id));
  }

  async listMembers(flatId: string): Promise<FlatMember[]> {
    return this.store.members
      .filter((m) => m.flatId === flatId)
      .sort((a, b) => a.joinedAt.localeCompare(b.joinedAt));
  }

  // --- Chores ---

  async listChores(flatId: string): Promise<Chore[]> {
    return this.store.chores.filter((c) => c.flatId === flatId);
  }

  async createChore(flatId: string, title: string, cadenceDays: number): Promise<Chore> {
    this.requireRecord();
    const chore: Chore = {
      id: newId(),
      flatId,
      title: title.trim(),
      cadenceDays,
      createdAt: nowIso(),
    };
    this.store.chores.push(chore);
    this.save();
    this.notify(flatId);
    return chore;
  }

  async listCompletions(flatId: string): Promise<ChoreCompletion[]> {
    return this.store.completions
      .filter((c) => c.flatId === flatId)
      .sort((a, b) => a.completedAt.localeCompare(b.completedAt));
  }

  async completeChore(flatId: string, choreId: string): Promise<ChoreCompletion> {
    const user = this.requireRecord();
    const completion: ChoreCompletion = {
      id: newId(),
      choreId,
      flatId,
      completedBy: user.id,
      completedAt: nowIso(),
    };
    this.store.completions.push(completion);
    this.save();
    // Local "realtime": every open board for this flat refreshes.
    this.notify(flatId);
    return completion;
  }

  // --- Expenses ---

  async listExpenses(flatId: string): Promise<ExpenseWithShares[]> {
    return this.store.expenses
      .filter((e) => e.flatId === flatId)
      .map((expense) => ({
        expense,
        shares: this.store.shares.filter((s) => s.expenseId === expense.id),
      }));
  }

  async addExpense(
    flatId: string,
    input: { description: string; amountCents: number; splitAmongUserIds: string[] },
  ): Promise<ExpenseWithShares> {
    const user = this.requireRecord();
    const split = splitEqually(input.amountCents, input.splitAmongUserIds);
    const expense = {
      id: newId(),
      flatId,
      description: input.description.trim(),
      amountCents: input.amountCents,
      paidBy: user.id,
      createdAt: nowIso(),
    };
    const shares: ExpenseShare[] = [...split.entries()].map(([userId, shareCents]) => ({
      id: newId(),
      expenseId: expense.id,
      flatId,
      userId,
      shareCents,
    }));
    this.store.expenses.push(expense);
    this.store.shares.push(...shares);
    this.save();
    this.notify(flatId);
    return { expense, shares };
  }

  // --- Realtime (local) ---

  subscribeToFlat(flatId: string, onChange: () => void): () => void {
    const entry = { flatId, cb: onChange };
    this.listeners.add(entry);
    return () => this.listeners.delete(entry);
  }
}
