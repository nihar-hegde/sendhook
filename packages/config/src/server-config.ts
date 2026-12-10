import { Redacted, SendhookError, type SecretBox } from "@sendhook/core";
import { z } from "zod";
import { parseEncryptionKeys } from "./encryption-keys.ts";

export const serverRoles = ["api", "worker", "all"] as const;
export type ServerRole = (typeof serverRoles)[number];

export const nodeEnvs = ["production", "development", "test"] as const;
export type NodeEnv = (typeof nodeEnvs)[number];

export const logLevels = [
  "fatal",
  "error",
  "warn",
  "info",
  "debug",
  "trace",
  "silent",
] as const;
export type LogLevel = (typeof logLevels)[number];

/** Configuration for one server process, parsed from environment variables (spec §10). */
export interface ServerConfig {
  readonly nodeEnv: NodeEnv;
  /** What this process runs: the API, the worker, or both (`all`). */
  readonly role: ServerRole;
  readonly logLevel: LogLevel;
  readonly http: {
    readonly host: string;
    readonly port: number;
    /** Largest accepted request body (`SENDHOOK_MAX_PAYLOAD_BYTES`). */
    readonly maxPayloadBytes: number;
  };
  readonly database: {
    /** Contains a password, so it's wrapped: logging the config prints `[redacted]`. */
    readonly url: Redacted<string>;
    /**
     * A direct, non-pooled connection (`SENDHOOK_DATABASE_DIRECT_URL`) for LISTEN, which
     * transaction-mode poolers break. Without it the worker only polls (spec §8).
     */
    readonly directUrl: Redacted<string> | undefined;
    readonly migrateOnBoot: boolean;
  };
  readonly worker: {
    /** Deliveries in flight at once (`SENDHOOK_WORKER_CONCURRENCY`). */
    readonly concurrency: number;
  };
  /** Encrypts and decrypts endpoint secrets. Holds no readable key material. */
  readonly secretBox: SecretBox;
  /** Development only: disables the SSRF guard. Rejected when `NODE_ENV=production`. */
  readonly allowPrivateUrls: boolean;
}

export interface ConfigIssue {
  readonly variable: string;
  readonly problem: string;
}

const flag = z
  .enum(["true", "false"], { error: 'must be "true" or "false"' })
  .transform((value) => value === "true");

function wholeNumber(min: number, max: number) {
  const problem = `must be a whole number from ${min} to ${max}`;
  return z
    .string()
    .regex(/^\d{1,9}$/, problem)
    .transform(Number)
    .refine((value) => value >= min && value <= max, problem);
}

function oneOf<const T extends readonly [string, ...string[]]>(values: T) {
  return z.enum(values, { error: `must be one of: ${values.join(", ")}` });
}

/** `DATABASE_URL`, shared with the CLI's config. */
export const databaseUrlVariable = z
  .string({ error: "is required" })
  .refine(isPostgresUrl, "must be a postgres:// or postgresql:// URL");

/** Every variable the server reads. Each message describes the rule, never the value. */
const envSchema = z.object({
  DATABASE_URL: databaseUrlVariable,
  SENDHOOK_DATABASE_DIRECT_URL: databaseUrlVariable.optional(),
  SENDHOOK_ENCRYPTION_KEYS: z.string({ error: "is required" }),
  SENDHOOK_ROLE: oneOf(serverRoles).default("all"),
  SENDHOOK_MIGRATE_ON_BOOT: flag.default(true),
  HOST: z
    .string()
    .regex(/^[A-Za-z0-9.:-]{1,253}$/, "must be a hostname or IP address")
    .default("127.0.0.1"),
  PORT: wholeNumber(1, 65_535).default(8080),
  SENDHOOK_MAX_PAYLOAD_BYTES: wholeNumber(1024, 16 * 1024 * 1024).default(
    256 * 1024,
  ),
  SENDHOOK_WORKER_CONCURRENCY: wholeNumber(1, 1000).default(20),
  SENDHOOK_ALLOW_PRIVATE_URLS: flag.default(false),
  NODE_ENV: oneOf(nodeEnvs).default("production"),
  LOG_LEVEL: oneOf(logLevels).default("info"),
});

const knownVariables = new Set(Object.keys(envSchema.shape));

/**
 * Parses and validates the server's environment, or throws one `config_invalid` error
 * that lists every problem at once, so they can all be fixed in one go.
 *
 * - An empty value counts as unset, so `PORT=` in an env file falls back to the default.
 * - Booleans must be exactly `true` or `false`. Nothing like `"yes"` or `"1"` is coerced.
 * - An unknown `SENDHOOK_*` variable is an error, because it's almost always a typo of a
 *   real one that would otherwise be silently ignored.
 */
export function loadServerConfig(
  env: Readonly<Record<string, string | undefined>>,
): ServerConfig {
  const values = withoutEmptyValues(env);
  const issues: ConfigIssue[] = [];

  for (const variable of Object.keys(values)) {
    if (variable.startsWith("SENDHOOK_") && !knownVariables.has(variable)) {
      issues.push({
        variable,
        problem: "is not a known setting (check the spelling)",
      });
    }
  }

  const parsed = envSchema.safeParse(values);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      issues.push({
        variable: String(issue.path[0] ?? "environment"),
        problem: issue.message,
      });
    }
  }

  // Checked even when other variables are invalid, so every problem is reported at once.
  const keyRing =
    values["SENDHOOK_ENCRYPTION_KEYS"] === undefined
      ? undefined
      : parseEncryptionKeys(values["SENDHOOK_ENCRYPTION_KEYS"]);
  if (keyRing !== undefined && "problem" in keyRing) {
    issues.push({
      variable: "SENDHOOK_ENCRYPTION_KEYS",
      problem: keyRing.problem,
    });
  }

  if (
    parsed.success &&
    parsed.data.SENDHOOK_ALLOW_PRIVATE_URLS &&
    parsed.data.NODE_ENV === "production"
  ) {
    issues.push({
      variable: "SENDHOOK_ALLOW_PRIVATE_URLS",
      problem:
        "can't be true when NODE_ENV is production (it disables the SSRF guard)",
    });
  }

  if (
    !parsed.success ||
    keyRing === undefined ||
    "problem" in keyRing ||
    issues.length > 0
  ) {
    throw configInvalid(issues);
  }

  const data = parsed.data;
  return {
    nodeEnv: data.NODE_ENV,
    role: data.SENDHOOK_ROLE,
    logLevel: data.LOG_LEVEL,
    http: {
      host: data.HOST,
      port: data.PORT,
      maxPayloadBytes: data.SENDHOOK_MAX_PAYLOAD_BYTES,
    },
    database: {
      url: new Redacted(data.DATABASE_URL),
      directUrl:
        data.SENDHOOK_DATABASE_DIRECT_URL === undefined
          ? undefined
          : new Redacted(data.SENDHOOK_DATABASE_DIRECT_URL),
      migrateOnBoot: data.SENDHOOK_MIGRATE_ON_BOOT,
    },
    worker: { concurrency: data.SENDHOOK_WORKER_CONCURRENCY },
    secretBox: keyRing.box,
    allowPrivateUrls: data.SENDHOOK_ALLOW_PRIVATE_URLS,
  };
}

function isPostgresUrl(value: string): boolean {
  const url = URL.parse(value);
  return (
    url !== null &&
    (url.protocol === "postgres:" || url.protocol === "postgresql:")
  );
}

export function withoutEmptyValues(
  env: Readonly<Record<string, string | undefined>>,
): Record<string, string> {
  const values: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) {
    if (value !== undefined && value.trim() !== "") {
      values[name] = value;
    }
  }
  return values;
}

export function configInvalid(issues: readonly ConfigIssue[]): SendhookError {
  const lines = issues.map(
    ({ variable, problem }) => `- ${variable} ${problem}`,
  );
  return new SendhookError(
    "config_invalid",
    ["Invalid configuration:", ...lines].join("\n"),
    {
      details: { issues },
    },
  );
}
