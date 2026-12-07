/**
 * Test-only Db implementation that runs each query through the psql CLI.
 * It lets the repository layer be tested against real PostgreSQL without
 * a Node driver. It is not transactional: tx() runs the callback directly.
 * Atomicity is covered by the SQL tests in supabase/tests.
 *
 * Connection: TEST_PGHOST (default /tmp/pg), TEST_PGPORT (54329), TEST_PGUSER (postgres).
 */
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Db } from "../../src/lib/db-types";

const conn = {
  host: process.env.TEST_PGHOST ?? "/tmp/pg",
  port: process.env.TEST_PGPORT ?? "54329",
  user: process.env.TEST_PGUSER ?? "postgres",
};

function psql(database: string, sql: string): string {
  const r = spawnSync("psql", ["-h", conn.host, "-p", conn.port, "-U", conn.user, "-d", database,
    "-X", "-q", "-t", "-A", "-v", "ON_ERROR_STOP=1"], { input: sql, encoding: "utf8" });
  if (r.error) throw r.error;
  if (r.status !== 0) {
    const msg = (r.stderr || "psql failed").replace(/^psql:[^\n]*?ERROR:\s*/m, "").trim();
    if (process.env.PSQL_DEBUG) console.error("[psql-db]", msg.split("\n")[0], "::", sql.slice(0, 300).replace(/\s+/g, " "));
    const err = new Error(msg) as Error & { code?: string };
    if (/duplicate key/.test(msg)) err.code = "23505";
    if (/foreign key/.test(msg)) err.code = "23503";
    throw err;
  }
  return r.stdout;
}

export function pgAvailable(): boolean {
  try { psql("postgres", "select 1"); return true; } catch { return false; }
}

function literal(v: unknown): string {
  if (v === null || v === undefined) return "NULL";
  if (typeof v === "number") { if (!Number.isFinite(v)) throw new Error("non-finite number"); return String(v); }
  if (typeof v === "boolean") return v ? "true" : "false";
  if (v instanceof Date) return `'${v.toISOString()}'`;
  const s = typeof v === "string" ? v : JSON.stringify(v);
  return `'${s.replace(/'/g, "''")}'`;
}

function inline(text: string, params: readonly unknown[]): string {
  return text.replace(/\$(\d+)/g, (_, n) => {
    const i = Number(n) - 1;
    if (i >= params.length) throw new Error(`missing parameter $${n}`);
    return literal(params[i]);
  });
}

function wrap(sql: string): { sql: string; returnsRows: boolean } {
  const head = sql.trimStart().slice(0, 12).toLowerCase();
  if (head.startsWith("select") || head.startsWith("with")) {
    return { sql: `select coalesce(json_agg(t), '[]'::json) from (${sql}) t;`, returnsRows: true };
  }
  if (/\breturning\b/i.test(sql)) {
    return { sql: `with t as (${sql}) select coalesce(json_agg(t), '[]'::json) from t;`, returnsRows: true };
  }
  return { sql: `${sql};`, returnsRows: false };
}

/**
 * Parameters are sent the way the production driver (postgres.js) sends
 * them: as untyped server-side parameters ($1 …) whose types PostgreSQL
 * must infer, via PREPARE … / EXECUTE. Inlining literals would hide
 * "could not determine data type of parameter" errors that only appear
 * with real bind parameters.
 */
function prepared(text: string, params: readonly unknown[]): { sql: string; returnsRows: boolean } {
  const w = wrap(text);
  const body = w.sql.replace(/;\s*$/, "");
  // Like postgres.js: values travel as untyped text (null stays NULL).
  const untyped = (v: unknown) => (v === null || v === undefined ? "NULL" : literal(typeof v === "number" || typeof v === "boolean" ? String(v) : v));
  const args = params.length ? `(${params.map(untyped).join(", ")})` : "";
  return { sql: `prepare q as ${body};\nexecute q${args};`, returnsRows: w.returnsRows };
}

export function psqlDb(database: string): Db {
  const db: Db = {
    async query<T>(text: string, params: readonly unknown[] = []): Promise<T[]> {
      const maxParam = Math.max(0, ...[...text.matchAll(/\$(\d+)/g)].map((m) => Number(m[1])));
      if (maxParam > params.length) throw new Error(`missing parameter $${maxParam}`);
      const { sql, returnsRows } = prepared(text, params);
      const out = psql(database, sql);
      return returnsRows ? (JSON.parse(out.trim() || "[]") as T[]) : [];
    },
    async tx<T>(fn: (d: Db) => Promise<T>): Promise<T> {
      return fn(db);
    },
  };
  return db;
}

let templateReady = false;

/** A fresh, fully migrated database for one test file. */
export function freshDatabase(name: string): Db {
  if (!templateReady) {
    psql("postgres", "drop database if exists mc_template; create database mc_template;");
    const dir = join(process.cwd(), "supabase/migrations");
    for (const f of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
      psql("mc_template", `begin;\n${readFileSync(join(dir, f), "utf8")}\ncommit;`);
    }
    templateReady = true;
  }
  psql("postgres", `drop database if exists ${name}; create database ${name} template mc_template;`);
  return psqlDb(name);
}
