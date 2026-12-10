import { Redacted, SendhookError } from "@sendhook/core";
import { createDatabase, createPool, toLoggableError } from "@sendhook/db";
import { createTestDatabase, type TestDatabase } from "@sendhook/testing";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createLogger } from "./logger.ts";

// CLAUDE.md: never log secrets or payloads. Real database errors carry the values a query
// used, in Drizzle's message and in Postgres's own message and detail. This makes real
// ones and checks that none of those values reach a log line.

let database: TestDatabase;

beforeAll(async () => {
  database = await createTestDatabase();
});

afterAll(async () => {
  await database.drop();
});

async function failingQuery(query: ReturnType<typeof sql>): Promise<unknown> {
  const pool = createPool({
    url: new Redacted(database.url),
    applicationName: "sendhook-test",
    onIdleError: (error) => {
      throw error;
    },
  });
  try {
    await createDatabase(pool).execute(query);
  } catch (error) {
    return error;
  } finally {
    await pool.end();
  }
  throw new Error("Expected the query to fail.");
}

function logged(error: unknown): string {
  const lines: string[] = [];
  createLogger({
    level: "info",
    destination: { write: (line: string) => lines.push(line) },
  }).error({ err: error }, "failed");
  return lines.join("");
}

it("keeps a failed query's parameters and Postgres's quoted values out of the log", async () => {
  const sentinel = "tenant-payload-7f3a";
  const error = await failingQuery(sql`select ${sentinel}::integer`);

  const line = logged(error);
  // Postgres quotes the bad value in its message ("invalid input syntax for type
  // integer"), and Drizzle repeats the parameters in its own.
  expect(line).not.toContain(sentinel);
  expect(line).toContain('"query":"select $1::integer"');
  expect(line).toContain('"code":"22P02"');
});

it("keeps a SendhookError's code, message and details, and walks its cause", () => {
  const line = logged(
    new SendhookError("config_invalid", "Configuration is invalid.", {
      details: { variables: ["DATABASE_URL"] },
      cause: new Error("inner"),
    }),
  );
  expect(line).toContain('"code":"config_invalid"');
  expect(line).toContain('"variables":["DATABASE_URL"]');
  expect(line).toContain('"message":"inner"');
});

it("logs an error the engine has already formatted as it is", async () => {
  const error = await failingQuery(sql`select ${"x"}::integer`);

  // The worker formats errors itself, for loggers without this serializer, and the
  // server's serializer then sees the formatted object. It must not format it again.
  // Only `err` is compared: the lines' timestamps can differ.
  const direct = loggedErr(error);
  expect(direct).toMatchObject({ query: "select $1::integer" });
  expect(loggedErr(toLoggableError(error))).toEqual(direct);
});

function loggedErr(error: unknown): unknown {
  const line: unknown = JSON.parse(logged(error));
  return typeof line === "object" && line !== null && "err" in line
    ? line.err
    : undefined;
}
