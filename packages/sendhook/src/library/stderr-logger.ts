import type { Logger } from "./types.ts";

type Fields = Readonly<Record<string, unknown>>;

/**
 * The logger used when the operator passes none: warnings and errors only, as JSON lines
 * on stderr, so a library that fails quietly in the background still says why. Debug and
 * info lines are dropped, because a library shouldn't fill its host's output unasked.
 *
 * The engine formats every error before it logs it (`toLoggableError`), so the fields
 * hold IDs, counts and formatted errors only, never a payload or a secret.
 */
export function createStderrLogger(bindings: Fields = {}): Logger {
  const write = (level: "warn" | "error", fields: object, message: string) => {
    const line = {
      level,
      time: new Date().toISOString(),
      ...bindings,
      ...fields,
      msg: message,
    };
    process.stderr.write(`${JSON.stringify(line)}\n`);
  };
  return {
    child: (more) => createStderrLogger({ ...bindings, ...more }),
    debug: () => {},
    info: () => {},
    warn: (fields, message) => write("warn", fields, message),
    error: (fields, message) => write("error", fields, message),
  };
}
