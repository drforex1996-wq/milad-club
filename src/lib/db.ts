import postgres from "postgres";
import type { Db } from "./db-types";
import { env } from "./env";

/**
 * One small connection pool per server instance, through Supabase's shared
 * pooler (Supavisor) in transaction mode, port 6543: an idle client holds
 * no database connection, so many serverless instances cannot exhaust the
 * pool (session mode, 5432, keeps a server connection per client and runs
 * out at pool_size). Prepared statements are off, as transaction mode
 * requires.
 *
 * Serverless instances are frozen between requests, and a socket left open
 * across a freeze can be dead when the instance wakes. So a pool unused
 * for STALE_MS is replaced before the next query, and a watchdog turns a
 * stuck query into an error (and a fresh pool) instead of a request
 * hanging until the platform kills it.
 */
const QUERY_TIMEOUT_MS = 20_000;
const TX_TIMEOUT_MS = 40_000;
const STALE_MS = 15_000;
let lastUsed = 0;

class DatabaseTimeoutError extends Error {
  constructor() { super("پایگاه داده پاسخ نداد؛ اتصال تازه شد. دوباره امتحان کنید."); }
}
declare global {
  // eslint-disable-next-line no-var
  var __miladSql: postgres.Sql | undefined;
}

function client(): postgres.Sql {
  const now = Date.now();
  if (globalThis.__miladSql && now - lastUsed > STALE_MS) resetPool();
  lastUsed = now;
  if (!globalThis.__miladSql) {
    globalThis.__miladSql = postgres(env.databaseUrl, {
      prepare: false,
      max: 3,
      idle_timeout: 5,
      max_lifetime: 60,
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

/** Drops the pool so the next query opens new connections. */
function resetPool(): void {
  const old = globalThis.__miladSql;
  globalThis.__miladSql = undefined;
  old?.end({ timeout: 0 }).catch(() => undefined);
}

async function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => { resetPool(); reject(new DatabaseTimeoutError()); }, ms);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function wrap(sql: postgres.Sql | postgres.TransactionSql, inTransaction: boolean): Db {
  return {
    async query<T>(text: string, params: readonly unknown[] = []): Promise<T[]> {
      const run = (sql.unsafe(text, params as postgres.ParameterOrJSON<never>[]) as unknown as Promise<T[]>)
        .finally(() => { lastUsed = Date.now(); });
      // Inside a transaction the outer watchdog covers the whole transaction.
      return inTransaction ? run : withTimeout(run, QUERY_TIMEOUT_MS);
    },
    async tx<T>(fn: (db: Db) => Promise<T>): Promise<T> {
      // Nested calls reuse the open transaction.
      if (inTransaction) return fn(wrap(sql, true));
      const result = await withTimeout((sql as postgres.Sql).begin((t) => fn(wrap(t, true))) as Promise<T>, TX_TIMEOUT_MS);
      return result as T;
    },
  };
}

export function getDb(): Db {
  return wrap(client(), false);
}
