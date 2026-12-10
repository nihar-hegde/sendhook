import { projectSlugPattern, Redacted, type SecretBox } from "@sendhook/core";
import { z } from "zod";
import { parseEncryptionKeyList } from "./encryption-keys.ts";
import {
  configInvalid,
  databaseUrlVariable,
  type ConfigIssue,
} from "./server-config.ts";

/** The library's options, parsed (spec §5). */
export interface LibraryConfig {
  readonly databaseUrl: Redacted<string>;
  readonly directDatabaseUrl: Redacted<string> | undefined;
  readonly secretBox: SecretBox;
  /** The project's slug. */
  readonly project: string;
  readonly maxPayloadBytes: number;
  readonly allowPrivateUrls: boolean;
}

const loggerMethods = ["child", "debug", "info", "warn", "error"] as const;

/**
 * The logger is the operator's object, so it's checked for its methods and otherwise left
 * alone: parsing it into a new object would cut a pino logger off from its own state.
 * The library keeps the reference it was given; this check is for callers without types.
 */
const loggerShape = z.custom<object>(
  (value) =>
    typeof value === "object" &&
    value !== null &&
    loggerMethods.every(
      (name) => typeof Reflect.get(value, name) === "function",
    ),
  `must have the methods ${loggerMethods.join(", ")}`,
);

/**
 * The same rules as the server's env vars (spec §10), written for values that arrive
 * typed. Strict, so a misspelt option is an error rather than silently ignored.
 */
const optionsSchema = z.strictObject({
  databaseUrl: databaseUrlVariable,
  directDatabaseUrl: databaseUrlVariable.optional(),
  encryptionKeys: z
    .array(z.strictObject({ id: z.string(), key: z.string() }), {
      error: "is required",
    })
    .min(1, "must hold at least one key"),
  project: z
    .string()
    .regex(
      projectSlugPattern,
      "must be lowercase letters, digits and hyphens, at most 63 characters",
    )
    .default("default"),
  maxPayloadBytes: z
    .int("must be a whole number")
    .min(1024, "must be at least 1024")
    .max(16 * 1024 * 1024, "must be at most 16 MiB")
    .default(256 * 1024),
  allowPrivateUrls: z.boolean("must be true or false").default(false),
  logger: loggerShape.optional(),
});

/** `startWorker(…)`'s options: the rule of `SENDHOOK_WORKER_CONCURRENCY`. */
const workerOptionsSchema = z.strictObject({
  concurrency: z
    .int("must be a whole number")
    .min(1, "must be at least 1")
    .max(1000, "must be at most 1000")
    .default(20),
});

/** Where the library may turn the SSRF guard off. Anything else, unset included, can't. */
const developmentEnvs = new Set(["development", "test"]);

/**
 * Parses the options passed to `new Sendhook(…)`, or throws one `config_invalid` error
 * that lists every problem at once. Messages name the option and the rule, never the
 * value: a database URL holds a password, and a key is a key.
 *
 * `NODE_ENV` is read here, from the host application's environment, because
 * `allowPrivateUrls` disables the SSRF guard (CLAUDE.md → SSRF). Unlike the server, the
 * library doesn't own `NODE_ENV`, so a value it doesn't know (`staging`) is not an error;
 * it just isn't a development one.
 */
export function loadLibraryConfig(
  options: unknown,
  env: Readonly<Record<string, string | undefined>> = process.env,
): LibraryConfig {
  const parsed = optionsSchema.safeParse(options);
  if (!parsed.success) {
    throw configInvalid(toIssues(parsed.error.issues));
  }
  const issues: ConfigIssue[] = [];
  const data = parsed.data;

  const keyRing = parseEncryptionKeyList(data.encryptionKeys);
  if ("problem" in keyRing) {
    issues.push({ variable: "encryptionKeys", problem: keyRing.problem });
  }
  if (data.allowPrivateUrls && !developmentEnvs.has(env["NODE_ENV"] ?? "")) {
    issues.push({
      variable: "allowPrivateUrls",
      problem:
        "can be true only when NODE_ENV is development or test (it disables the SSRF guard)",
    });
  }
  if ("problem" in keyRing || issues.length > 0) {
    throw configInvalid(issues);
  }

  return {
    databaseUrl: new Redacted(data.databaseUrl),
    directDatabaseUrl:
      data.directDatabaseUrl === undefined
        ? undefined
        : new Redacted(data.directDatabaseUrl),
    secretBox: keyRing.box,
    project: data.project,
    maxPayloadBytes: data.maxPayloadBytes,
    allowPrivateUrls: data.allowPrivateUrls,
  };
}

/** The parsed options of `startWorker(…)`. */
export interface LibraryWorkerConfig {
  readonly concurrency: number;
}

/** Parses `startWorker(…)`'s options, or throws `config_invalid`. */
export function loadLibraryWorkerConfig(options: unknown): LibraryWorkerConfig {
  const parsed = workerOptionsSchema.safeParse(options);
  if (!parsed.success) {
    throw configInvalid(toIssues(parsed.error.issues));
  }
  return parsed.data;
}

function toIssues(
  issues: readonly {
    readonly path: readonly PropertyKey[];
    readonly message: string;
  }[],
): ConfigIssue[] {
  return issues.map((issue) => ({
    variable: optionName(issue.path),
    problem: issue.message,
  }));
}

/** `["encryptionKeys", 0, "key"]` → `encryptionKeys[0].key`; the root is `options`. */
function optionName(path: readonly PropertyKey[]): string {
  let name = "options";
  for (const [index, key] of path.entries()) {
    if (typeof key === "number") name += `[${key}]`;
    else name = index === 0 ? String(key) : `${name}.${String(key)}`;
  }
  return name;
}
