import { SendhookError } from "@sendhook/core";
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

const maxCauseDepth = 5;

/**
 * Turns an error into a log object by copying known-safe fields only, an allow-list
 * instead of pino's default "every enumerable property". Database errors get special
 * treatment, because their messages can contain query parameters and row values (see
 * `summarizeDatabaseError`).
 *
 * The server's pino logger uses it for every `err` field, including the ones Fastify logs
 * itself. The library applies it before a line reaches the operator's own logger, which
 * knows nothing of these rules.
 */
export function toLoggableError(
  error: unknown,
  depth = 0,
): Record<string, unknown> {
  if (typeof error === "object" && error !== null) {
    const done = formatted.get(error);
    if (done !== undefined) return done;
  }
  const loggable = format(error, depth);
  formatted.set(loggable, loggable);
  return loggable;
}

/**
 * The objects `toLoggableError` returned. The engine formats an error before it logs it
 * (an operator's logger knows nothing of these rules), and the server's pino logger then
 * runs `toLoggableError` on the same field again: that call must return the object as it
 * is, not treat it as an unknown thrown value. A WeakMap keyed by identity can't be fooled
 * by an object that merely looks formatted.
 */
const formatted = new WeakMap<object, Record<string, unknown>>();

function format(error: unknown, depth: number): Record<string, unknown> {
  if (depth >= maxCauseDepth) {
    return { type: "[cause chain truncated]" };
  }
  const database = summarizeDatabaseError(error);
  if (database !== undefined) {
    return withCause({ ...database.fields }, database.cause, depth);
  }
  if (error instanceof SendhookError) {
    // A SendhookError's message and details never contain secrets or raw input: that's a
    // rule for everyone who constructs one (CLAUDE.md → Errors and async).
    return withCause(
      {
        type: error.name,
        code: error.code,
        message: error.message,
        details: error.details,
        stack: error.stack,
      },
      error.cause,
      depth,
    );
  }
  if (error instanceof Error) {
    return withCause(
      {
        type: error.name,
        code:
          "code" in error && typeof error.code === "string"
            ? error.code
            : undefined,
        message: error.message,
        stack: error.stack,
      },
      error.cause,
      depth,
    );
  }
  // Something other than an Error was thrown. Its contents are unknown, so only its type
  // is logged.
  return { type: typeof error };
}

function withCause(
  fields: Record<string, unknown>,
  cause: unknown,
  depth: number,
): Record<string, unknown> {
  return cause === undefined
    ? fields
    : { ...fields, cause: toLoggableError(cause, depth + 1) };
}
