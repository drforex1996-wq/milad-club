/**
 * Minimal database interface used by every repository.
 * Production: src/lib/db.ts (postgres.js). Tests: tests/support/psql-db.ts.
 *
 * Conventions:
 * - Parameters use $1, $2 … placeholders.
 * - bigint columns are returned as JS numbers (Telegram ids fit in 2^53).
 * - timestamptz may arrive as Date or ISO string; use toDate().
 */
export interface Db {
  query<T = Record<string, unknown>>(text: string, params?: readonly unknown[]): Promise<T[]>;
  tx<T>(fn: (db: Db) => Promise<T>): Promise<T>;
}

export function toDate(value: unknown): Date | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value;
  const d = new Date(String(value));
  return Number.isNaN(d.getTime()) ? null : d;
}

export async function one<T>(db: Db, text: string, params?: readonly unknown[]): Promise<T | null> {
  const rows = await db.query<T>(text, params);
  return rows[0] ?? null;
}
