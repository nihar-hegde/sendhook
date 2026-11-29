import { SendhookError } from "@sendhook/core";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import type { Migration } from "./migration.ts";
import { migrations as embeddedMigrations } from "./migrations.generated.ts";

// Key for pg_advisory_lock. Any fixed 64-bit number works, as long as nothing else in the
// database uses the same one. This is the first 8 bytes of sha256("sendhook:migrations"),
// read as a signed integer.
const migrationLockKey = "1352927923874893453";

// A migration that waits longer than this for a table lock fails instead of queueing
// behind long-running queries and blocking every query that arrives after it.
const migrationLockTimeout = "10s";

export interface MigrateOptions {
  /** Defaults to the migrations embedded in this package. Tests pass their own lists. */
  readonly migrations?: readonly Migration[];
}

export interface MigrateResult {
  /** Migrations this call applied, in order. Empty if the database was up to date. */
  readonly applied: readonly string[];
  /**
   * Migrations the database has that this code doesn't know about: a newer version
   * already migrated it. That's expected during a rolling deploy, so it isn't an error.
   */
  readonly unknown: readonly string[];
}

const appliedRowsSchema = z.array(
  z.object({ name: z.string(), checksum: z.string() }),
);

/**
 * Brings the `sendhook` schema up to date (spec §4, ADR 0003).
 *
 * - **One process at a time.** A session-level advisory lock serializes concurrent
 *   callers, e.g. ten pods booting at once. The others wait, then find nothing to do.
 * - **All or nothing per migration.** Each migration runs in its own transaction, together
 *   with the row that records it. A failure rolls both back.
 * - **Edits are refused.** If an applied migration's checksum no longer matches, nothing
 *   runs and `migration_checksum_mismatch` names the migration.
 *
 * Because each migration runs inside a transaction, statements that can't
 * (`CREATE INDEX CONCURRENTLY`) aren't supported yet.
 */
export async function migrate(
  pool: Pool,
  options: MigrateOptions = {},
): Promise<MigrateResult> {
  const known = options.migrations ?? embeddedMigrations;
  const client = await pool.connect();
  try {
    // Waiting for the lock, and long migrations, must not hit the pool's statement timeout.
    await client.query("SET statement_timeout = 0");
    await client.query("SELECT pg_advisory_lock($1)", [migrationLockKey]);
    const result = await applyPending(client, known);
    await client.query("SELECT pg_advisory_unlock($1)", [migrationLockKey]);
    await client.query("RESET statement_timeout");
    client.release();
    return result;
  } catch (error) {
    // Destroy the connection instead of returning it to the pool: it may still hold the
    // lock or sit in an aborted transaction. Closing the session releases both.
    client.release(true);
    throw error;
  }
}

async function applyPending(
  client: PoolClient,
  known: readonly Migration[],
): Promise<MigrateResult> {
  // Created only while holding the lock: concurrent `CREATE ... IF NOT EXISTS` statements
  // can still fail with a duplicate-key error.
  await client.query(`
    CREATE SCHEMA IF NOT EXISTS sendhook;
    CREATE TABLE IF NOT EXISTS sendhook.schema_migrations (
      name text PRIMARY KEY,
      checksum text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    );
  `);
  const { rows } = await client.query<Record<string, unknown>>(
    "SELECT name, checksum FROM sendhook.schema_migrations",
  );
  const applied = new Map(
    appliedRowsSchema.parse(rows).map((row) => [row.name, row.checksum]),
  );

  for (const migration of known) {
    const checksum = applied.get(migration.name);
    if (checksum !== undefined && checksum !== migration.checksum) {
      throw new SendhookError(
        "migration_checksum_mismatch",
        `Migration ${migration.name} was changed after it was applied. Released migrations must never be edited.`,
        { details: { migration: migration.name } },
      );
    }
  }

  const knownNames = new Set(known.map((migration) => migration.name));
  const unknown = [...applied.keys()]
    .filter((name) => !knownNames.has(name))
    .toSorted();

  const appliedNow: string[] = [];
  for (const migration of known) {
    if (applied.has(migration.name)) {
      continue;
    }
    try {
      await client.query("BEGIN");
      await client.query(`SET LOCAL lock_timeout = '${migrationLockTimeout}'`);
      await client.query(migration.sql);
      await client.query(
        "INSERT INTO sendhook.schema_migrations (name, checksum) VALUES ($1, $2)",
        [migration.name, migration.checksum],
      );
      await client.query("COMMIT");
    } catch (error) {
      // If ROLLBACK itself fails, the connection is broken and `migrate` destroys it. The
      // original error is the one worth reporting.
      await client.query("ROLLBACK").catch(() => undefined);
      throw new SendhookError(
        "migration_failed",
        `Migration ${migration.name} failed and was rolled back.`,
        { details: { migration: migration.name }, cause: error },
      );
    }
    appliedNow.push(migration.name);
  }
  return { applied: appliedNow, unknown };
}
