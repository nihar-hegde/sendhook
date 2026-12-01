import { summarizeDatabaseError } from "@sendhook/db";

const maxCauseDepth = 5;

/**
 * One line for the terminal, following the error's causes: "Migration 0001_x failed:
 * Postgres error 42P07".
 *
 * Database errors are described by their Postgres code and constraint only. Drizzle's
 * message includes the failed query's parameters, and Postgres's own message can quote
 * values, and a terminal is just another log (CLAUDE.md: never print secrets or
 * payloads). A `SendhookError`'s message is safe by rule, and a configuration error lists
 * the bad variables without their values.
 */
export function describeError(error: unknown, depth = 0): string {
  if (depth >= maxCauseDepth) {
    return "…";
  }
  const database = summarizeDatabaseError(error);
  if (database !== undefined) {
    const code = database.fields["code"];
    const constraint = database.fields["constraint"];
    const here =
      database.fields["type"] === "DatabaseError"
        ? `Postgres error ${code ?? "(no code)"}${constraint === undefined ? "" : ` on ${constraint}`}`
        : "A database query failed";
    return withCause(here, database.cause, depth);
  }
  if (error instanceof Error) {
    // Some connection errors (an AggregateError from trying IPv4 and IPv6) have an empty
    // message and only a code, like ECONNREFUSED.
    const code =
      "code" in error && typeof error.code === "string"
        ? error.code
        : undefined;
    return withCause(
      error.message === "" ? (code ?? error.name) : error.message,
      error.cause,
      depth,
    );
  }
  return "An unknown error occurred.";
}

function withCause(here: string, cause: unknown, depth: number): string {
  return cause === undefined
    ? here
    : `${here}: ${describeError(cause, depth + 1)}`;
}
