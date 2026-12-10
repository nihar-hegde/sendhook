import { inspect } from "node:util";
import { isSendhookError } from "@sendhook/core";
import { catchError } from "@sendhook/testing/errors";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  loadLibraryConfig,
  loadLibraryWorkerConfig,
} from "./library-config.ts";
import type { ConfigIssue } from "./server-config.ts";

const password = "hunter2-db-password";
const keyMaterial = Buffer.alloc(32, 7).toString("base64");
const minimalOptions = {
  databaseUrl: `postgres://sendhook:${password}@db.internal:5432/sendhook`,
  encryptionKeys: [{ id: "2026-11", key: keyMaterial }],
};

type Env = Record<string, string | undefined>;
const developmentEnv: Env = { NODE_ENV: "development" };

describe("loadLibraryConfig", () => {
  it("applies safe defaults to minimal options", () => {
    const config = loadLibraryConfig(minimalOptions, developmentEnv);

    expect(config).toMatchObject({
      project: "default",
      maxPayloadBytes: 256 * 1024,
      allowPrivateUrls: false,
      directDatabaseUrl: undefined,
    });
    expect(config.databaseUrl.reveal()).toBe(minimalOptions.databaseUrl);
    expect(config.secretBox.activeKeyId).toBe("2026-11");
  });

  it("reads every option and keeps the database URLs redacted", () => {
    const directUrl = "postgres://sendhook:other-pw@db.direct:5432/sendhook";

    const config = loadLibraryConfig(
      {
        ...minimalOptions,
        project: "billing-app",
        directDatabaseUrl: directUrl,
        maxPayloadBytes: 2048,
      },
      developmentEnv,
    );

    expect(config.project).toBe("billing-app");
    expect(config.maxPayloadBytes).toBe(2048);
    expect(config.directDatabaseUrl?.reveal()).toBe(directUrl);
    expect(String(config.directDatabaseUrl)).not.toContain("other-pw");
  });

  it.each<[string, Record<string, unknown>, string]>([
    ["a misspelt option", { databseUrl: "x" }, "options"],
    ["a missing database URL", { databaseUrl: undefined }, "databaseUrl"],
    ["a non-Postgres URL", { databaseUrl: "mysql://db/app" }, "databaseUrl"],
    ["no keys", { encryptionKeys: [] }, "encryptionKeys"],
    [
      "a key that isn't base64",
      { encryptionKeys: [{ id: "k1", key: "not base64 at all!" }] },
      "encryptionKeys",
    ],
    [
      "a 16-byte key",
      {
        encryptionKeys: [
          { id: "k1", key: Buffer.alloc(16).toString("base64") },
        ],
      },
      "encryptionKeys",
    ],
    ["a bad project slug", { project: "My Project" }, "project"],
    [
      "a payload limit below 1 KiB",
      { maxPayloadBytes: 100 },
      "maxPayloadBytes",
    ],
    [
      "a payload limit above 16 MiB",
      { maxPayloadBytes: 17 * 1024 * 1024 },
      "maxPayloadBytes",
    ],
    [
      "a logger without warn",
      { logger: { child: noop, debug: noop, info: noop, error: noop } },
      "logger",
    ],
    [
      "a non-Postgres direct URL",
      { directDatabaseUrl: "mysql://db/app" },
      "directDatabaseUrl",
    ],
  ])("rejects %s, naming the option", (_case, overrides, option) => {
    const issues = configIssues({ ...minimalOptions, ...overrides });

    expect(issues.map((issue) => issue.variable)).toContain(option);
  });

  it.each<[string, Env]>([
    ["development", { NODE_ENV: "development" }],
    ["test", { NODE_ENV: "test" }],
  ])("accepts allowPrivateUrls with NODE_ENV %s", (_name, env) => {
    const options = { ...minimalOptions, allowPrivateUrls: true };

    expect(loadLibraryConfig(options, env).allowPrivateUrls).toBe(true);
  });

  it.each<[string, Env]>([
    ["production", { NODE_ENV: "production" }],
    ["unset", {}],
    ["staging", { NODE_ENV: "staging" }],
  ])("refuses allowPrivateUrls with NODE_ENV %s", (_name, env) => {
    const options = { ...minimalOptions, allowPrivateUrls: true };

    expect(configIssues(options, env).map((issue) => issue.variable)).toEqual([
      "allowPrivateUrls",
    ]);
  });

  it("reports every problem at once", () => {
    const issues = configIssues({
      databaseUrl: "mysql://db/app",
      encryptionKeys: [],
      project: "UPPER",
    });

    expect(issues.map((issue) => issue.variable).toSorted()).toEqual([
      "databaseUrl",
      "encryptionKeys",
      "project",
    ]);
  });

  it("never puts the database password or key material in an error", () => {
    const error = catchError(() =>
      loadLibraryConfig({
        ...minimalOptions,
        encryptionKeys: [{ id: "k1", key: `${keyMaterial}!` }],
        project: "UPPER",
      }),
    );

    const everything = [
      inspect(error, { depth: 10 }),
      isSendhookError(error) ? JSON.stringify(error.details) : "",
    ].join(" ");
    expect(everything).not.toContain(password);
    expect(everything).not.toContain(keyMaterial);
  });
});

describe("loadLibraryWorkerConfig", () => {
  it("defaults to 20 concurrent deliveries", () => {
    expect(loadLibraryWorkerConfig({})).toEqual({ concurrency: 20 });
  });

  it.each([0, 1001])("refuses a concurrency of %i", (concurrency) => {
    const error = catchError(() => loadLibraryWorkerConfig({ concurrency }));

    expect(isSendhookError(error) && error.code).toBe("config_invalid");
  });
});

function noop(): void {}

const issueListSchema = z.array(
  z.object({ variable: z.string(), problem: z.string() }),
);

/** Loads invalid options and returns the reported issues, parsed rather than cast. */
function configIssues(
  options: unknown,
  env: Env = developmentEnv,
): readonly ConfigIssue[] {
  const error = catchError(() => loadLibraryConfig(options, env));
  if (!isSendhookError(error)) {
    throw new Error("Expected a SendhookError.");
  }
  expect(error.code).toBe("config_invalid");
  return issueListSchema.parse(error.details?.["issues"]);
}
