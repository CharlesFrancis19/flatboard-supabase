// Pure round-robin rota logic for FlatBoard chores.
//
// The rota is deliberately derived from data, not stored: members are ordered
// by join time, and every recorded completion advances the turn by one. That
// keeps the Supabase schema simple (completions are the source of truth) and
// makes the board trivially consistent when it updates over Realtime.

import type { Chore, ChoreCompletion, FlatMember } from '../types';

export interface ChoreStatus {
  /** Member whose turn it is now (null when the flat has no members). */
  assignedTo: FlatMember | null;
  /** When the current turn is due (ISO timestamp). */
  dueAt: string;
  /** True when the due time has passed and nobody has completed this turn. */
  overdue: boolean;
  /** How many times this chore has been completed in total. */
  timesCompleted: number;
  /** Most recent completion, if any. */
  lastCompletion: ChoreCompletion | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Members in rota order: earliest joiner first, id as a stable tie-break. */
export function rotaOrder(members: FlatMember[]): FlatMember[] {
  return [...members].sort((a, b) =>
    a.joinedAt === b.joinedAt ? a.id.localeCompare(b.id) : a.joinedAt.localeCompare(b.joinedAt),
  );
}

export function statusForChore(
  chore: Chore,
  members: FlatMember[],
  completions: ChoreCompletion[],
  now: Date = new Date(),
): ChoreStatus {
  const mine = completions
    .filter((c) => c.choreId === chore.id)
    .sort((a, b) => a.completedAt.localeCompare(b.completedAt));
  const last = mine.length > 0 ? mine[mine.length - 1] : null;

  const ordered = rotaOrder(members);
  const assignedTo = ordered.length > 0 ? ordered[mine.length % ordered.length] : null;

  const anchor = last ? new Date(last.completedAt) : new Date(chore.createdAt);
  const due = new Date(anchor.getTime() + chore.cadenceDays * DAY_MS);

  return {
    assignedTo,
    dueAt: due.toISOString(),
    overdue: now.getTime() > due.getTime(),
    timesCompleted: mine.length,
    lastCompletion: last,
  };
}
