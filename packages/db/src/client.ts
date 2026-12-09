import type { Redacted } from "@sendhook/core";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Client, Pool } from "pg";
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
 * Every connection we open has these timeouts, so no query or connection can hang forever
 * (CLAUDE.md → Resource limits):
 * - connecting gives up after 5 s
 * - a statement is cancelled after 10 s
 * - a session idle inside a transaction is ended after 30 s, so it can't hold locks
 */
const connectionLimits = {
  connectionTimeoutMillis: 5000,
  statement_timeout: 10_000,
  idle_in_transaction_session_timeout: 30_000,
} as const;

/** A connection pool. Idle connections are closed after 30 s. */
export function createPool(options: PoolOptions): Pool {
  const pool = new Pool({
    connectionString: options.url.reveal(),
    application_name: options.applicationName,
    max: options.max ?? 10,
    idleTimeoutMillis: 30_000,
    ...connectionLimits,
  });
  pool.on("error", options.onIdleError);
  return pool;
}

export interface ClientOptions {
  readonly url: Redacted<string>;
  /** Shown in `pg_stat_activity`, e.g. `sendhook-listen`. */
  readonly applicationName: string;
}

/**
 * One connection outside the pool, for a session that must stay open: the queue's LISTEN
 * (spec §8). It isn't connected yet. The caller connects it, listens for its `error`
 * event (without a listener, Node crashes the process) and ends it.
 *
 * TCP keepalive starts probing after 10 s of silence, so a connection the network dropped
 * without closing it is noticed in minutes rather than the operating system's default of
 * two hours.
 */
export function createClient(options: ClientOptions): Client {
  return new Client({
    connectionString: options.url.reveal(),
    application_name: options.applicationName,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
    ...connectionLimits,
  });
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
