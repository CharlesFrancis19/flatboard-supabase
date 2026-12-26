/** Format integer cents as a dollar amount, e.g. 1234 -> "$12.34". */
export function formatMoney(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  return `${sign}$${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

/** Format an ISO timestamp as a short local date, e.g. "Fri, 27 Dec". */
export function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
}

/** Parse a user-typed dollar amount ("12", "12.5", "12.50") into cents. */
export function parseMoneyToCents(input: string): number | null {
  const value = Number.parseFloat(input);
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.round(value * 100);
}
