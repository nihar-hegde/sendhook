import { DrizzleQueryError } from "drizzle-orm";
import { DatabaseError } from "pg";

export interface DatabaseErrorSummary {
  /** Fields that identify the problem without revealing any data. */
  readonly fields: Readonly<Record<string, string | undefined>>;
  /** The underlying error, for the caller to describe in turn. */
  readonly cause: unknown;
}

/**
 * What's safe to log about a database error, or `undefined` if `error` isn't one.
 *
 * Both kinds can carry data that a query wrote:
 * - `DrizzleQueryError` puts the query's parameters in its message ("params: …"), and so
 *   in its stack trace as well. Parameters hold tenant metadata today and full event
 *   payloads from M2.
 * - Postgres's message and `detail` can quote values: "Failing row contains (…)", or
 *   `invalid input syntax for type integer: "…"`.
 *
 * So the summary keeps only the SQL text (placeholders, never values) and the fields
 * Postgres uses to name the problem: the SQLSTATE code, the constraint, the table and the
 * column (CLAUDE.md: never log full payloads).
 */
export function summarizeDatabaseError(
  error: unknown,
): DatabaseErrorSummary | undefined {
  if (error instanceof DrizzleQueryError) {
    return {
      fields: { type: "DrizzleQueryError", query: error.query },
      cause: error.cause,
    };
  }
  if (error instanceof DatabaseError) {
    return {
      fields: {
        type: "DatabaseError",
        code: error.code,
        severity: error.severity,
        constraint: error.constraint,
        table: error.table,
        column: error.column,
        routine: error.routine,
      },
      cause: undefined,
    };
  }
  return undefined;
}
