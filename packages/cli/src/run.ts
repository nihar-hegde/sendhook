import { loadCliConfig } from "@sendhook/config";
import { assertNever } from "@sendhook/core";
import { createPool } from "@sendhook/db";
import { initCommand } from "./commands/init.ts";
import { migrateCommand } from "./commands/migrate.ts";
import { describeError } from "./describe-error.ts";
import type { Io } from "./output.ts";
import { parseCommand, usage } from "./parse-command.ts";

export const exitCodes = { ok: 0, failed: 1, usage: 2 } as const;
export type ExitCode = (typeof exitCodes)[keyof typeof exitCodes];

/**
 * The whole CLI as a function: arguments and environment in, output and an exit code out.
 * `main.ts` passes in the real process. Tests pass their own, so they drive the CLI the
 * way a user does, without spawning a process.
 */
export async function run(
  args: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
  io: Io,
): Promise<ExitCode> {
  const command = parseCommand(args);
  switch (command.kind) {
    case "help":
      io.stdout.write(usage);
      return exitCodes.ok;
    case "usage-error":
      io.stderr.write(`sendhook: ${command.problem}\n\n${usage}`);
      return exitCodes.usage;
    case "migrate":
    case "init":
      break;
    default:
      return assertNever(command);
  }

  try {
    const config = loadCliConfig(env);
    const pool = createPool({
      url: config.databaseUrl,
      applicationName: "sendhook-cli",
      // The migration runner holds one connection for its lock; one more is plenty.
      max: 2,
      onIdleError: (error) => {
        io.stderr.write(
          `sendhook: warning: an idle database connection failed: ${describeError(error)}\n`,
        );
      },
    });
    try {
      if (command.kind === "migrate") {
        await migrateCommand(pool, io.stderr);
      } else {
        await initCommand(pool, io, command);
      }
    } finally {
      await pool.end();
    }
    return exitCodes.ok;
  } catch (error) {
    io.stderr.write(`sendhook: ${describeError(error)}\n`);
    return exitCodes.failed;
  }
}
