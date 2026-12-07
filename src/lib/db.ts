import postgres from "postgres";
import type { Db } from "./db-types";
import { env } from "./env";

/**
 * One connection pool per server instance. With Supabase use the pooled
 * connection string (port 6543, transaction mode); prepared statements are
 * disabled because the transaction pooler does not support them.
 */
declare global {
  // eslint-disable-next-line no-var
  var __miladSql: postgres.Sql | undefined;
}

function client(): postgres.Sql {
  if (!globalThis.__miladSql) {
    globalThis.__miladSql = postgres(env.databaseUrl, {
      prepare: false,
      max: 5,
      idle_timeout: 20,
      connect_timeout: 10,
      onnotice: () => {},
      types: {
        // Return bigint (int8) as JS number. Telegram ids are below 2^53.
        bigint: {
          to: 20,
          from: [20],
          serialize: (x: number | bigint | string) => String(x),
          parse: (x: string) => Number(x),
        },
      },
    });
  }
  return globalThis.__miladSql;
}

function wrap(sql: postgres.Sql | postgres.TransactionSql, inTransaction: boolean): Db {
  return {
    async query<T>(text: string, params: readonly unknown[] = []): Promise<T[]> {
      const rows = await sql.unsafe(text, params as postgres.ParameterOrJSON<never>[]);
      return rows as unknown as T[];
    },
    async tx<T>(fn: (db: Db) => Promise<T>): Promise<T> {
      // Nested calls reuse the open transaction.
      if (inTransaction) return fn(wrap(sql, true));
      const result = await (sql as postgres.Sql).begin((t) => fn(wrap(t, true)));
      return result as T;
    },
  };
}

export function getDb(): Db {
  return wrap(client(), false);
}
