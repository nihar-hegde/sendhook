import type { LogLevel } from "@sendhook/config";
import { toLoggableError } from "@sendhook/db";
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
      serializers: { err: toLoggableError },
      redact: { paths: redactPaths, censor: "[redacted]" },
    },
    options.destination ?? pinoDestination({ dest: 1, sync: true }),
  );
}
