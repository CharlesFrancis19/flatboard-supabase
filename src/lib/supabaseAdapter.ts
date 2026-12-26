// Supabase adapter: FlatBoard on a real Supabase project.
//
// Auth: Supabase Auth (email + password). Display names live on flat_members
// rows, captured when a user creates or joins a flat.
//
// Flat creation and joining go through the SECURITY DEFINER RPC functions
// create_flat / join_flat defined in supabase/migrations/001_init.sql. That
// is deliberate: Row Level Security (rightly) stops a non-member from reading
// a flat just to look it up by code, so the lookup-and-join happens inside a
// controlled function instead of by weakening the policies.
//
// Realtime: subscribes to postgres_changes on chore_completions and expenses
// for the open flat, so the board updates live when a flatmate marks a chore
// done or adds an expense.

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type {
  Chore,
  ChoreCompletion,
  Expense,
  ExpenseShare,
  ExpenseWithShares,
  Flat,
  FlatMember,
  User,
} from '../types';
import type { FlatBoardDb } from './db';
import { splitEqually } from '../logic/expenses';

// --- Row shapes, mirroring supabase/migrations/001_init.sql ---

type FlatRow = {
  id: string;
  name: string;
  code: string;
  created_by: string;
  created_at: string;
}

type FlatMemberRow = {
  id: string;
  flat_id: string;
  user_id: string;
  display_name: string;
  joined_at: string;
}

type ChoreRow = {
  id: string;
  flat_id: string;
  title: string;
  cadence_days: number;
  created_at: string;
}

type ChoreCompletionRow = {
  id: string;
  chore_id: string;
  flat_id: string;
  completed_by: string;
  completed_at: string;
}

type ExpenseRow = {
  id: string;
  flat_id: string;
  description: string;
  amount_cents: number;
  paid_by: string;
  created_at: string;
}

type ExpenseShareRow = {
  id: string;
  expense_id: string;
  flat_id: string;
  user_id: string;
  share_cents: number;
}

export type Database = {
  public: {
    Tables: {
      flats: {
        Row: FlatRow;
        Insert: Partial<FlatRow>;
        Update: Partial<FlatRow>;
        Relationships: [];
      };
      flat_members: {
        Row: FlatMemberRow;
        Insert: Partial<FlatMemberRow>;
        Update: Partial<FlatMemberRow>;
        Relationships: [];
      };
      chores: {
        Row: ChoreRow;
        Insert: Partial<ChoreRow>;
        Update: Partial<ChoreRow>;
        Relationships: [];
      };
      chore_completions: {
        Row: ChoreCompletionRow;
        Insert: Partial<ChoreCompletionRow>;
        Update: Partial<ChoreCompletionRow>;
        Relationships: [];
      };
      expenses: {
        Row: ExpenseRow;
        Insert: Partial<ExpenseRow>;
        Update: Partial<ExpenseRow>;
        Relationships: [];
      };
      expense_shares: {
        Row: ExpenseShareRow;
        Insert: Partial<ExpenseShareRow>;
        Update: Partial<ExpenseShareRow>;
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: {
      create_flat: { Args: { p_name: string; p_display_name: string }; Returns: FlatRow };
      join_flat: { Args: { p_code: string; p_display_name: string }; Returns: FlatRow };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
}

type Client = SupabaseClient<Database>;

const toFlat = (r: FlatRow): Flat => ({
  id: r.id,
  name: r.name,
  code: r.code,
  createdBy: r.created_by,
  createdAt: r.created_at,
});

const toMember = (r: FlatMemberRow): FlatMember => ({
  id: r.id,
  flatId: r.flat_id,
  userId: r.user_id,
  displayName: r.display_name,
  joinedAt: r.joined_at,
});

const toChore = (r: ChoreRow): Chore => ({
  id: r.id,
  flatId: r.flat_id,
  title: r.title,
  cadenceDays: r.cadence_days,
  createdAt: r.created_at,
});

const toCompletion = (r: ChoreCompletionRow): ChoreCompletion => ({
  id: r.id,
  choreId: r.chore_id,
  flatId: r.flat_id,
  completedBy: r.completed_by,
  completedAt: r.completed_at,
});

const toExpense = (r: ExpenseRow): Expense => ({
  id: r.id,
  flatId: r.flat_id,
  description: r.description,
  amountCents: r.amount_cents,
  paidBy: r.paid_by,
  createdAt: r.created_at,
});

const toShare = (r: ExpenseShareRow): ExpenseShare => ({
  id: r.id,
  expenseId: r.expense_id,
  flatId: r.flat_id,
  userId: r.user_id,
  shareCents: r.share_cents,
});

function requireData<T>(result: { data: T | null; error: { message: string } | null }, what: string): T {
  if (result.error) throw new Error(`${what}: ${result.error.message}`);
  if (result.data === null) throw new Error(`${what}: no data returned`);
  return result.data;
}

export class SupabaseAdapter implements FlatBoardDb {
  readonly mode = 'supabase' as const;
  private readonly client: Client;
  /** Display name captured at sign-up / first flat action, kept client-side. */
  private displayName: string | null = null;

  constructor(url: string, anonKey: string) {
    this.client = createClient<Database>(url, anonKey);
  }

  // --- Auth ---

  async getCurrentUser(): Promise<User | null> {
    const { data } = await this.client.auth.getSession();
    const sessionUser = data.session?.user;
    if (!sessionUser?.email) return null;
    return {
      id: sessionUser.id,
      email: sessionUser.email,
      displayName:
        this.displayName ??
        (sessionUser.user_metadata?.display_name as string | undefined) ??
        sessionUser.email.split('@')[0],
    };
  }

  async signUp(email: string, password: string, displayName: string): Promise<User> {
    const { error } = await this.client.auth.signUp({
      email,
      password,
      options: { data: { display_name: displayName } },
    });
    if (error) throw new Error(error.message);
    this.displayName = displayName;
    const user = await this.getCurrentUser();
    if (!user) {
      // Project has email confirmation on: no session until confirmed.
      throw new Error('Account created — confirm your email, then sign in.');
    }
    return { ...user, displayName };
  }

  async signIn(email: string, password: string): Promise<User> {
    const { error } = await this.client.auth.signInWithPassword({ email, password });
    if (error) throw new Error(error.message);
    const user = await this.getCurrentUser();
    if (!user) throw new Error('Sign-in succeeded but no session was returned.');
    return user;
  }

  async signOut(): Promise<void> {
    await this.client.auth.signOut();
    this.displayName = null;
  }

  onAuthChange(callback: (user: User | null) => void): () => void {
    const { data } = this.client.auth.onAuthStateChange(() => {
      void this.getCurrentUser().then(callback);
    });
    return () => data.subscription.unsubscribe();
  }

  private async requireUser(): Promise<User> {
    const user = await this.getCurrentUser();
    if (!user) throw new Error('You need to be signed in.');
    return user;
  }

  // --- Flats ---

  async createFlat(name: string): Promise<Flat> {
    const user = await this.requireUser();
    const row = requireData(
      await this.client.rpc('create_flat', { p_name: name, p_display_name: user.displayName }),
      'create flat',
    );
    return toFlat(row as FlatRow);
  }

  async joinFlatByCode(code: string): Promise<Flat> {
    const user = await this.requireUser();
    const row = requireData(
      await this.client.rpc('join_flat', {
        p_code: code.trim().toUpperCase(),
        p_display_name: user.displayName,
      }),
      'join flat',
    );
    return toFlat(row as FlatRow);
  }

  async listMyFlats(): Promise<Flat[]> {
    await this.requireUser();
    // RLS limits this to flats the caller belongs to.
    const rows = requireData(
      await this.client.from('flats').select('*').order('created_at'),
      'list flats',
    );
    return (rows as FlatRow[]).map(toFlat);
  }

  async listMembers(flatId: string): Promise<FlatMember[]> {
    const rows = requireData(
      await this.client.from('flat_members').select('*').eq('flat_id', flatId).order('joined_at'),
      'list members',
    );
    return (rows as FlatMemberRow[]).map(toMember);
  }

  // --- Chores ---

  async listChores(flatId: string): Promise<Chore[]> {
    const rows = requireData(
      await this.client.from('chores').select('*').eq('flat_id', flatId).order('created_at'),
      'list chores',
    );
    return (rows as ChoreRow[]).map(toChore);
  }

  async createChore(flatId: string, title: string, cadenceDays: number): Promise<Chore> {
    const row = requireData(
      await this.client
        .from('chores')
        .insert({ flat_id: flatId, title, cadence_days: cadenceDays })
        .select()
        .single(),
      'create chore',
    );
    return toChore(row as unknown as ChoreRow);
  }

  async listCompletions(flatId: string): Promise<ChoreCompletion[]> {
    const rows = requireData(
      await this.client
        .from('chore_completions')
        .select('*')
        .eq('flat_id', flatId)
        .order('completed_at'),
      'list completions',
    );
    return (rows as ChoreCompletionRow[]).map(toCompletion);
  }

  async completeChore(flatId: string, choreId: string): Promise<ChoreCompletion> {
    const user = await this.requireUser();
    const row = requireData(
      await this.client
        .from('chore_completions')
        .insert({ chore_id: choreId, flat_id: flatId, completed_by: user.id })
        .select()
        .single(),
      'complete chore',
    );
    return toCompletion(row as unknown as ChoreCompletionRow);
  }

  // --- Expenses ---

  async listExpenses(flatId: string): Promise<ExpenseWithShares[]> {
    const expenseRows = requireData(
      await this.client.from('expenses').select('*').eq('flat_id', flatId).order('created_at'),
      'list expenses',
    ) as ExpenseRow[];
    const shareRows = requireData(
      await this.client.from('expense_shares').select('*').eq('flat_id', flatId),
      'list expense shares',
    ) as ExpenseShareRow[];
    return expenseRows.map((row) => ({
      expense: toExpense(row),
      shares: shareRows.filter((s) => s.expense_id === row.id).map(toShare),
    }));
  }

  async addExpense(
    flatId: string,
    input: { description: string; amountCents: number; splitAmongUserIds: string[] },
  ): Promise<ExpenseWithShares> {
    const user = await this.requireUser();
    const shares = splitEqually(input.amountCents, input.splitAmongUserIds);
    const expenseRow = requireData(
      await this.client
        .from('expenses')
        .insert({
          flat_id: flatId,
          description: input.description,
          amount_cents: input.amountCents,
          paid_by: user.id,
        })
        .select()
        .single(),
      'add expense',
    ) as ExpenseRow;
    const shareRows = requireData(
      await this.client
        .from('expense_shares')
        .insert(
          [...shares.entries()].map(([userId, shareCents]) => ({
            expense_id: expenseRow.id,
            flat_id: flatId,
            user_id: userId,
            share_cents: shareCents,
          })),
        )
        .select(),
      'add expense shares',
    ) as ExpenseShareRow[];
    return { expense: toExpense(expenseRow), shares: shareRows.map(toShare) };
  }

  // --- Realtime ---

  subscribeToFlat(flatId: string, onChange: () => void): () => void {
    const channel = this.client
      .channel(`flatboard-${flatId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'chore_completions', filter: `flat_id=eq.${flatId}` },
        onChange,
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'expenses', filter: `flat_id=eq.${flatId}` },
        onChange,
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'chores', filter: `flat_id=eq.${flatId}` },
        onChange,
      )
      .subscribe();
    return () => {
      void this.client.removeChannel(channel);
    };
  }
}
