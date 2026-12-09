import { randomBytes } from "node:crypto";
import { Redacted, SecretBox } from "@sendhook/core";
import {
  createDatabase,
  createPool,
  migrate,
  pingDatabase,
  type Database,
} from "@sendhook/db";
import { createTestDatabase, type DatabaseTemplate } from "@sendhook/testing";
import type { DestinationStream } from "pino";
import {
  createServices,
  type AuditEvent,
  type Caller,
  type Services,
} from "sendhook";
import { expect } from "vitest";
import type { z } from "zod";
import { buildApp, type App } from "../http/build-app.ts";
import { createLogger } from "../logger.ts";

// Builds the real app, wired like main.ts, on a fresh database per test file. Tests talk
// to it through `app.inject()`, the same HTTP handling a real request gets, without a
// port.

/** Same name and preparation as db's own tests, so one template serves every file. */
const migratedTemplate: DatabaseTemplate = {
  name: "sendhook_migrated",
  prepare: async (url) => {
    const pool = createPool({
      url: new Redacted(url),
      applicationName: "sendhook-test",
      onIdleError: () => undefined,
    });
    try {
      await migrate(pool);
    } finally {
      await pool.end();
    }
  },
};

export interface TestApp {
  readonly app: App;
  readonly services: Services;
  /** For asserting on stored state. Arrange through `services` or HTTP instead. */
  readonly db: Database;
  readonly secretBox: SecretBox;
  /** Every audit event the services emitted, in order. */
  readonly audit: AuditEvent[];
  /** Closes the database pool early, to test what happens when the database is gone. */
  endPool(): Promise<void>;
  close(): Promise<void>;
}

export interface TestAppOptions {
  /** Receives log lines (at `debug`). Without one, logging is off. */
  readonly logDestination?: DestinationStream;
  readonly maxPayloadBytes?: number;
}

export async function buildTestApp(
  options: TestAppOptions = {},
): Promise<TestApp> {
  const database = await createTestDatabase({ template: migratedTemplate });
  const pool = createPool({
    url: new Redacted(database.url),
    applicationName: "sendhook-test",
    onIdleError: (error) => {
      throw error;
    },
  });
  let poolEnded = false;
  const endPool = async () => {
    if (!poolEnded) {
      poolEnded = true;
      await pool.end();
    }
  };
  const db = createDatabase(pool);
  const secretBox = SecretBox.create([{ id: "test", key: randomBytes(32) }]);
  const audit: AuditEvent[] = [];
  const maxPayloadBytes = options.maxPayloadBytes ?? 1024 * 1024;
  const services = createServices({
    db,
    secretBox,
    allowPrivateUrls: false,
    maxPayloadBytes,
    audit: (event) => audit.push(event),
  });
  const app = await buildApp({
    logger: createLogger(
      options.logDestination === undefined
        ? { level: "silent" }
        : { level: "debug", destination: options.logDestination },
    ),
    services,
    maxPayloadBytes,
    checkReadiness: () => pingDatabase(pool),
  });
  await app.ready();
  return {
    app,
    services,
    db,
    secretBox,
    audit,
    endPool,
    close: async () => {
      await app.close();
      await endPool();
      await database.drop();
    },
  };
}

export interface TestOperator {
  /** The caller the API key authenticates as. */
  readonly caller: Caller;
  readonly apiKey: string;
  readonly headers: { readonly authorization: string };
}

/** A fresh project with one API key, as `sendhook init` would make. */
export async function createOperator(
  services: Services,
): Promise<TestOperator> {
  const { project } = await services.projects.ensure({
    slug: `test-${randomBytes(6).toString("hex")}`,
    name: "Test project",
  });
  const key = await services.apiKeys.create(
    { projectId: project.id, actor: { kind: "cli" } },
    { name: "test" },
  );
  return {
    caller: {
      projectId: project.id,
      actor: { kind: "api_key", apiKeyId: key.id },
    },
    apiKey: key.key,
    headers: { authorization: `Bearer ${key.key}` },
  };
}

/**
 * Parses a response body with a contract schema: it types the body for the test and
 * checks that the server sent exactly that shape (timestamps decode to `Date`s).
 */
export function parseBody<T extends z.ZodType>(
  schema: T,
  response: { json(): unknown },
): z.output<T> {
  return schema.parse(response.json());
}

/** `expect.any(String)`, typed `unknown` instead of `any` so lint can check its uses. */
export const anyString: unknown = expect.any(String);
