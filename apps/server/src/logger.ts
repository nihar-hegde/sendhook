import type { LogLevel } from "@sendhook/config";
import { SendhookError } from "@sendhook/core";
import { summarizeDatabaseError } from "@sendhook/db";
import {
  destination as pinoDestination,
  pino,
  stdTimeFunctions,
  type DestinationStream,
  type Logger,
} from "pino";

export type { Logger } from "pino";

export interface LoggerOptions {
  readonly level: LogLevel;
  /** Where log lines go. Defaults to stdout. Tests pass a stream they can read. */
  readonly destination?: DestinationStream;
}

/**
 * Paths blanked out wherever they appear. Fastify's request serializer logs only the
 * method, URL, host and remote address, so headers shouldn't reach a log line at all.
 * This is the second line of defence (CLAUDE.md → Secrets and cryptography).
 */
const redactPaths = [
  "req.headers.authorization",
  "req.headers.cookie",
  "*.secret",
  "*.secretEncrypted",
  "*.apiKey",
  "*.key",
  "*.token",
  "*.password",
];

/**
 * The process's root logger: JSON lines to stdout, ISO timestamps.
 *
 * Writes are synchronous, so a `fatal` line logged just before `process.exit(1)` is never
 * lost (crash-only, CLAUDE.md → Exceptional conditions).
 */
export function createLogger(options: LoggerOptions): Logger {
  return pino(
    {
      level: options.level,
      timestamp: stdTimeFunctions.isoTime,
      serializers: { err: serializeError },
      redact: { paths: redactPaths, censor: "[redacted]" },
    },
    options.destination ?? pinoDestination({ dest: 1, sync: true }),
  );
}

const maxCauseDepth = 5;

/**
 * Turns an error into a log object by copying known-safe fields only, an allow-list
 * instead of pino's default "every enumerable property". Database errors get special
 * treatment, because their messages can contain query parameters and row values (see
 * `summarizeDatabaseError`). Fastify and pino use this for every `err` field, including
 * the ones Fastify logs itself.
 */
export function serializeError(
  error: unknown,
  depth = 0,
): Record<string, unknown> {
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
    : { ...fields, cause: serializeError(cause, depth + 1) };
}
