import type { SqlExecutor } from "@sendhook/core";
import type { Database } from "./client.ts";

/**
 * Runs `work` in a transaction of our own, on one connection from the pool. It commits
 * when `work` resolves and rolls back when it throws.
 *
 * `work` gets the connection as a `SqlExecutor`, the same shape a caller's transaction
 * has in `send(…, { tx })`. So a statement is written once and runs the same way in both
 * modes.
 *
 * Don't call anything slow inside `work`, and never the network: the connection and its
 * locks are held until it returns.
 */
export async function inTransaction<T>(
  db: Database,
  work: (executor: SqlExecutor) => Promise<T>,
): Promise<T> {
  const client = await db.$client.connect();
  let connectionBroken = false;
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // The connection is unusable. Destroying it (below) makes Postgres abort the
      // transaction, and the error that brought us here is the one worth reporting.
      connectionBroken = true;
    }
    throw error;
  } finally {
    // `true` tells the pool to close this connection instead of reusing it.
    client.release(connectionBroken);
  }
}
