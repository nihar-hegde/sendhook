import { Redacted } from "@sendhook/core";
import { z } from "zod";
import {
  configInvalid,
  databaseUrlVariable,
  withoutEmptyValues,
  type ConfigIssue,
} from "./server-config.ts";

/** What the CLI's commands need from the environment (spec §10). */
export interface CliConfig {
  /** Contains a password, so it's wrapped: printing it shows `[redacted]`. */
  readonly databaseUrl: Redacted<string>;
}

const cliEnvSchema = z.object({ DATABASE_URL: databaseUrlVariable });

/**
 * Parses the environment for `sendhook migrate` and `sendhook init`, or throws
 * `config_invalid` naming each bad variable (never its value).
 *
 * Only what the CLI reads is checked. The CLI usually shares an env file with the
 * server, and a server-only setting shouldn't be able to stop a migration.
 */
export function loadCliConfig(
  env: Readonly<Record<string, string | undefined>>,
): CliConfig {
  const parsed = cliEnvSchema.safeParse(withoutEmptyValues(env));
  if (!parsed.success) {
    const issues: ConfigIssue[] = parsed.error.issues.map((issue) => ({
      variable: String(issue.path[0] ?? "environment"),
      problem: issue.message,
    }));
    throw configInvalid(issues);
  }
  return { databaseUrl: new Redacted(parsed.data.DATABASE_URL) };
}
