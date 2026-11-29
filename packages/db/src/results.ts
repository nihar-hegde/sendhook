import { SendhookError } from "@sendhook/core";
import { DatabaseError } from "pg";

// Reading what a statement gave back: the one row it must return, or the constraint
// Postgres refused it for.

/**
 * True if Postgres refused a write because of the named constraint. Drizzle wraps driver
 * errors in `DrizzleQueryError`, with the Postgres error as its `cause`, so both levels
 * are checked. `instanceof` narrows the type, so no cast is needed.
 */
export function violatesConstraint(
  error: unknown,
  constraint: string,
): boolean {
  const postgresError =
    error instanceof Error && error.cause instanceof DatabaseError
      ? error.cause
      : error;
  return (
    postgresError instanceof DatabaseError &&
    postgresError.constraint === constraint
  );
}

/**
 * The row of a statement that always returns exactly one (an INSERT or an upsert with
 * RETURNING). Getting none means a bug, not bad input, so it's an internal error.
 */
export function onlyRow<T>(rows: readonly T[], statement: string): T {
  const [row] = rows;
  if (row === undefined) {
    throw new SendhookError("internal_error", `${statement} returned no row.`);
  }
  return row;
}
