// Shared domain types for FlatBoard. These mirror the Postgres schema in
// supabase/migrations/001_init.sql (snake_case columns are mapped to
// camelCase at the data-access layer).

export interface User {
  id: string;
  email: string;
  displayName: string;
}

export interface Flat {
  id: string;
  name: string;
  /** Short code flatmates use to join the flat. */
  code: string;
  createdBy: string;
  createdAt: string; // ISO timestamp
}

export interface FlatMember {
  id: string;
  flatId: string;
  userId: string;
  displayName: string;
  joinedAt: string; // ISO timestamp — defines rota order
}

export interface Chore {
  id: string;
  flatId: string;
  title: string;
  /** How often the chore comes around, in days. */
  cadenceDays: number;
  createdAt: string; // ISO timestamp
}

export interface ChoreCompletion {
  id: string;
  choreId: string;
  flatId: string;
  completedBy: string; // userId
  completedAt: string; // ISO timestamp
}

export interface Expense {
  id: string;
  flatId: string;
  description: string;
  amountCents: number;
  paidBy: string; // userId
  createdAt: string; // ISO timestamp
}

export interface ExpenseShare {
  id: string;
  expenseId: string;
  flatId: string;
  userId: string;
  shareCents: number;
}

export interface ExpenseWithShares {
  expense: Expense;
  shares: ExpenseShare[];
}

/** One suggested payment that helps settle the flat's balances. */
export interface Transfer {
  fromUserId: string;
  toUserId: string;
  amountCents: number;
}
