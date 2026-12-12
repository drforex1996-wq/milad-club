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

/**
 * At most MAX_CONNECTIONS queries (or transactions) in flight per instance.
 * postgres.js pipelines extra queries onto busy connections, and the
 * Supavisor transaction pooler can stall on pipelined messages (the server
 * then waits forever in ClientRead). Keeping in-flight work at or below the
 * pool size means every query gets a connection of its own.
 */
const MAX_CONNECTIONS = 3;
let inFlight = 0;
const waiting: (() => void)[] = [];

function acquire(): Promise<void> {
  if (inFlight < MAX_CONNECTIONS) { inFlight++; return Promise.resolve(); }
  return new Promise<void>((resolve) => waiting.push(resolve)); // the slot is handed over on release
}

function release(): void {
  const next = waiting.shift();
  if (next) next();
  else inFlight = Math.max(0, inFlight - 1);
}

async function limited<T>(work: () => Promise<T>): Promise<T> {
  await acquire();
  try {
    return await work();
  } finally {
    release();
  }
}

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
      max: MAX_CONNECTIONS,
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
  // A query abandoned by the watchdog may still fail later; never leave that unhandled.
  work.catch(() => undefined);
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

/** Top level: the pool is looked up per call, so a replaced pool is picked up at once. */
function wrap(source: postgres.TransactionSql | null, inTransaction: boolean): Db {
  const current = (): postgres.Sql | postgres.TransactionSql => source ?? client();
  return {
    async query<T>(text: string, params: readonly unknown[] = []): Promise<T[]> {
      const run = () => (current().unsafe(text, params as postgres.ParameterOrJSON<never>[]) as unknown as Promise<T[]>)
        .finally(() => { lastUsed = Date.now(); });
      // Inside a transaction the connection is already reserved and the outer watchdog covers it.
      if (inTransaction) return run();
      return limited(() => withTimeout(run(), QUERY_TIMEOUT_MS));
    },
    async tx<T>(fn: (db: Db) => Promise<T>): Promise<T> {
      // Nested calls reuse the open transaction.
      if (inTransaction) return fn(wrap(source, true));
      return limited(() => withTimeout((client().begin((t) => fn(wrap(t, true)))) as Promise<T>, TX_TIMEOUT_MS));
    },
  };
}

export function getDb(): Db {
  return wrap(null, false);
}
