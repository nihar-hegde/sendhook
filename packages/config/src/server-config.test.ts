import { inspect } from "node:util";
import { isSendhookError } from "@sendhook/core";
import { catchError } from "@sendhook/testing/errors";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { loadServerConfig, type ConfigIssue } from "./server-config.ts";

const password = "hunter2-db-password";
const keyMaterial = Buffer.alloc(32, 7).toString("base64");
const minimalEnv = {
  DATABASE_URL: `postgres://sendhook:${password}@db.internal:5432/sendhook`,
  SENDHOOK_ENCRYPTION_KEYS: `2026-11:${keyMaterial}`,
};

type Env = Record<string, string | undefined>;

describe("loadServerConfig", () => {
  it("applies safe defaults to a minimal environment", () => {
    const config = loadServerConfig(minimalEnv);

    expect(config).toMatchObject({
      nodeEnv: "production",
      role: "all",
      logLevel: "info",
      http: { host: "127.0.0.1", port: 8080, maxPayloadBytes: 262_144 },
      database: { migrateOnBoot: true, directUrl: undefined },
      worker: { concurrency: 20 },
      allowPrivateUrls: false,
    });
    expect(config.database.url.reveal()).toBe(minimalEnv.DATABASE_URL);
    expect(config.secretBox.activeKeyId).toBe("2026-11");
  });

  it("treats empty values as unset, so defaults apply", () => {
    const config = loadServerConfig({ ...minimalEnv, PORT: "", HOST: "  " });

    expect(config.http).toMatchObject({ host: "127.0.0.1", port: 8080 });
  });

  it("reads the worker settings and the direct database URL", () => {
    const directUrl = "postgres://sendhook:other-pw@db.direct:5432/sendhook";

    const config = loadServerConfig({
      ...minimalEnv,
      SENDHOOK_ROLE: "worker",
      SENDHOOK_WORKER_CONCURRENCY: "50",
      SENDHOOK_DATABASE_DIRECT_URL: directUrl,
    });

    expect(config.role).toBe("worker");
    expect(config.worker.concurrency).toBe(50);
    expect(config.database.directUrl?.reveal()).toBe(directUrl);
    expect(String(config.database.directUrl)).not.toContain("other-pw");
  });

  it("allows private URLs outside production", () => {
    const config = loadServerConfig({
      ...minimalEnv,
      NODE_ENV: "development",
      SENDHOOK_ALLOW_PRIVATE_URLS: "true",
    });

    expect(config.allowPrivateUrls).toBe(true);
  });

  it.each<[string, Env, string]>([
    ["a missing database URL", { DATABASE_URL: undefined }, "DATABASE_URL"],
    [
      "a non-Postgres database URL",
      { DATABASE_URL: "mysql://db/app" },
      "DATABASE_URL",
    ],
    [
      "missing encryption keys",
      { SENDHOOK_ENCRYPTION_KEYS: undefined },
      "SENDHOOK_ENCRYPTION_KEYS",
    ],
    [
      "a key without an ID",
      { SENDHOOK_ENCRYPTION_KEYS: `:${keyMaterial}` },
      "SENDHOOK_ENCRYPTION_KEYS",
    ],
    [
      // Node's decoder would skip the "!" and still produce 32 bytes, so only the
      // round-trip check catches this.
      "a key with a character outside base64",
      {
        SENDHOOK_ENCRYPTION_KEYS: `k1:${keyMaterial.slice(0, 10)}!${keyMaterial.slice(10)}`,
      },
      "SENDHOOK_ENCRYPTION_KEYS",
    ],
    [
      "a 31-byte key",
      { SENDHOOK_ENCRYPTION_KEYS: `k1:${Buffer.alloc(31).toString("base64")}` },
      "SENDHOOK_ENCRYPTION_KEYS",
    ],
    [
      "a duplicate key ID",
      { SENDHOOK_ENCRYPTION_KEYS: `k1:${keyMaterial},k1:${keyMaterial}` },
      "SENDHOOK_ENCRYPTION_KEYS",
    ],
    ["port 0", { PORT: "0" }, "PORT"],
    ["port 65536", { PORT: "65536" }, "PORT"],
    ["a non-numeric port", { PORT: "80a" }, "PORT"],
    [
      "a payload limit below 1 KiB",
      { SENDHOOK_MAX_PAYLOAD_BYTES: "100" },
      "SENDHOOK_MAX_PAYLOAD_BYTES",
    ],
    [
      'a boolean written as "yes"',
      { SENDHOOK_MIGRATE_ON_BOOT: "yes" },
      "SENDHOOK_MIGRATE_ON_BOOT",
    ],
    [
      "a role that doesn't exist",
      { SENDHOOK_ROLE: "scheduler" },
      "SENDHOOK_ROLE",
    ],
    [
      "a worker concurrency of 0",
      { SENDHOOK_WORKER_CONCURRENCY: "0" },
      "SENDHOOK_WORKER_CONCURRENCY",
    ],
    [
      "a worker concurrency above 1000",
      { SENDHOOK_WORKER_CONCURRENCY: "1001" },
      "SENDHOOK_WORKER_CONCURRENCY",
    ],
    [
      "a non-Postgres direct database URL",
      { SENDHOOK_DATABASE_DIRECT_URL: "mysql://db/app" },
      "SENDHOOK_DATABASE_DIRECT_URL",
    ],
    ["an unknown NODE_ENV", { NODE_ENV: "staging" }, "NODE_ENV"],
    ["an unknown log level", { LOG_LEVEL: "verbose" }, "LOG_LEVEL"],
    [
      "private URLs allowed in production",
      { SENDHOOK_ALLOW_PRIVATE_URLS: "true" },
      "SENDHOOK_ALLOW_PRIVATE_URLS",
    ],
    [
      "a misspelled SENDHOOK_ variable",
      { SENDHOOK_MIGRATE_ON_BOT: "false" },
      "SENDHOOK_MIGRATE_ON_BOT",
    ],
  ])("rejects %s, naming the variable", (_case, overrides, variable) => {
    const issues = configIssues({ ...minimalEnv, ...overrides });

    expect(issues.map((issue) => issue.variable)).toContain(variable);
  });

  it("reports every problem at once", () => {
    const issues = configIssues({
      DATABASE_URL: undefined,
      SENDHOOK_ENCRYPTION_KEYS: "k1:short",
      PORT: "99999",
    });

    expect(issues.map((issue) => issue.variable).toSorted()).toEqual([
      "DATABASE_URL",
      "PORT",
      "SENDHOOK_ENCRYPTION_KEYS",
    ]);
  });

  it("never puts secret values in its errors", () => {
    const shortKey = Buffer.alloc(31, 9).toString("base64");
    const error = catchError(() =>
      loadServerConfig({
        DATABASE_URL: `mysql://app:${password}@db/app`,
        SENDHOOK_ENCRYPTION_KEYS: `k1:${shortKey}`,
      }),
    );
    const everything = `${String(error)} ${JSON.stringify(error)} ${inspect(error, { depth: 10 })}`;

    expect(everything).not.toContain(password);
    expect(everything).not.toContain(shortKey);
  });

  it("can be logged without leaking the database password or key material", () => {
    const config = loadServerConfig(minimalEnv);
    // String() goes through the same toString() path as a template literal.
    const everything = [
      JSON.stringify(config),
      inspect(config, { depth: 10 }),
      String(config.database.url),
    ].join(" ");

    expect(everything).not.toContain(password);
    expect(everything).not.toContain(keyMaterial);
    expect(everything).toContain("[redacted]");
  });
});

const issueListSchema = z.array(
  z.object({ variable: z.string(), problem: z.string() }),
);

/** Loads an invalid environment and returns the reported issues, parsed rather than cast. */
function configIssues(env: Env): readonly ConfigIssue[] {
  const error = catchError(() => loadServerConfig(env));
  if (!isSendhookError(error)) {
    throw new Error("Expected a SendhookError.");
  }
  expect(error.code).toBe("config_invalid");
  return issueListSchema.parse(error.details?.["issues"]);
}
