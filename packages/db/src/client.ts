import type { Redacted } from "@sendhook/core";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { schema } from "./schema/index.ts";

export interface PoolOptions {
  readonly url: Redacted<string>;
  /** Shown in `pg_stat_activity`, e.g. `sendhook-api`, so operators can tell connections apart. */
  readonly applicationName: string;
  readonly max?: number;
  /**
   * Called when an idle connection fails (the database restarted, the network dropped).
   * The pool then discards that connection. Without a listener, Node treats the error as
   * unhandled and crashes the process.
   */
  readonly onIdleError: (error: Error) => void;
}

/**
 * A connection pool with every timeout set, so no query or connection can hang forever
 * (CLAUDE.md → Resource limits):
 * - connecting gives up after 5 s
 * - a statement is cancelled after 10 s
 * - a session idle inside a transaction is ended after 30 s, so it can't hold locks
 */
export function createPool(options: PoolOptions): Pool {
  const pool = new Pool({
    connectionString: options.url.reveal(),
    application_name: options.applicationName,
    max: options.max ?? 10,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30_000,
    statement_timeout: 10_000,
    idle_in_transaction_session_timeout: 30_000,
  });
  pool.on("error", options.onIdleError);
  return pool;
}

/**
 * Resolves if the database answers `SELECT 1` within `timeoutMs`, and throws otherwise.
 * It backs the readiness probe. Getting a connection from the pool is bounded separately,
 * by the pool's 5 s connect timeout.
 */
export async function pingDatabase(
  pool: Pool,
  timeoutMs = 1000,
): Promise<void> {
  // pg supports a per-query `query_timeout` (lib/client.js), but @types/pg leaves it out
  // of `QueryConfig`. A typed variable passes it without a cast.
  const query: { text: string; query_timeout: number } = {
    text: "SELECT 1",
    query_timeout: timeoutMs,
  };
  await pool.query(query);
}

/** camelCase in TypeScript, snake_case in SQL. */
const drizzleOptions = { schema, casing: "snake_case" } as const;

/** A typed Drizzle handle over the pool. `$client` is the pool itself. */
export type Database = NodePgDatabase<typeof schema> & {
  readonly $client: Pool;
};

export function createDatabase(pool: Pool): Database {
  return drizzle({ client: pool, ...drizzleOptions });
}

/**
 * Builds statements and runs none: it has no connection. Ingest compiles its statements
 * here (`toSQL()`) and hands the text and values to a `SqlExecutor`, which may be the
 * caller's own transaction (spec §5).
 */
export const sqlBuilder = drizzle.mock(drizzleOptions);
