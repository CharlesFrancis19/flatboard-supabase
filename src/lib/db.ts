// Data-access layer for FlatBoard.
//
// The whole app talks to this one interface. Two adapters implement it:
//
//   * SupabaseAdapter — real backend: Supabase Auth + Postgres with Row Level
//     Security + Realtime (see supabase/migrations/001_init.sql). Used when
//     VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY are set.
//   * DemoAdapter — fully local stand-in (in-memory + localStorage) with the
//     same behaviour, so the app runs end-to-end with zero setup. It is NOT a
//     real backend: no real auth, no server, data never leaves the browser.
//
// The UI never imports supabase-js directly.

import type {
  Chore,
  ChoreCompletion,
  ExpenseWithShares,
  Flat,
  FlatMember,
  User,
} from '../types';
import { DemoAdapter } from './demoAdapter';
import { SupabaseAdapter } from './supabaseAdapter';

export interface FlatBoardDb {
  /** 'supabase' for the live backend, 'demo' for the local stand-in. */
  readonly mode: 'supabase' | 'demo';

  // --- Auth ---
  getCurrentUser(): Promise<User | null>;
  signUp(email: string, password: string, displayName: string): Promise<User>;
  signIn(email: string, password: string): Promise<User>;
  signOut(): Promise<void>;
  /** Subscribe to auth changes; returns an unsubscribe function. */
  onAuthChange(callback: (user: User | null) => void): () => void;

  // --- Flats ---
  createFlat(name: string): Promise<Flat>;
  joinFlatByCode(code: string): Promise<Flat>;
  listMyFlats(): Promise<Flat[]>;
  listMembers(flatId: string): Promise<FlatMember[]>;

  // --- Chores ---
  listChores(flatId: string): Promise<Chore[]>;
  createChore(flatId: string, title: string, cadenceDays: number): Promise<Chore>;
  listCompletions(flatId: string): Promise<ChoreCompletion[]>;
  completeChore(flatId: string, choreId: string): Promise<ChoreCompletion>;

  // --- Expenses ---
  listExpenses(flatId: string): Promise<ExpenseWithShares[]>;
  addExpense(
    flatId: string,
    input: { description: string; amountCents: number; splitAmongUserIds: string[] },
  ): Promise<ExpenseWithShares>;

  /**
   * Live updates for a flat's board. The callback fires when chores,
   * completions or expenses change (Supabase Realtime in live mode, a local
   * event in demo mode). Returns an unsubscribe function.
   */
  subscribeToFlat(flatId: string, onChange: () => void): () => void;
}

export const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
export const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

let instance: FlatBoardDb | null = null;

/** The app-wide data layer singleton. */
export function getDb(): FlatBoardDb {
  if (!instance) {
    instance =
      isSupabaseConfigured && supabaseUrl && supabaseAnonKey
        ? new SupabaseAdapter(supabaseUrl, supabaseAnonKey)
        : new DemoAdapter();
  }
  return instance;
}
