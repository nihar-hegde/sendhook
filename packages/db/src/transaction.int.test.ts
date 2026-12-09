import { newId, Redacted, SendhookError } from "@sendhook/core";
import { createTestDatabase, type TestDatabase } from "@sendhook/testing";
import { rejectionOf } from "@sendhook/testing/errors";
import { count, eq } from "drizzle-orm";
import type { Pool } from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createDatabase, createPool, type Database } from "./client.ts";
import { ensureProject } from "./repositories/projects.ts";
import { messages, tenants } from "./schema/index.ts";
import { forProject } from "./scope.ts";
import { migratedTemplate } from "./testing.ts";
import { inTransaction } from "./transaction.ts";

// `send()` without `{ tx }` stores an event through `inTransaction` (spec §8, step 1): the
// message and its deliveries are saved together or not at all. Nothing reachable through
// the API makes ingest fail halfway, so this drives the helper directly.

let database: TestDatabase;
let pool: Pool;
let db: Database;

beforeAll(async () => {
  database = await createTestDatabase({ template: migratedTemplate });
  pool = createPool({
    url: new Redacted(database.url),
    applicationName: "sendhook-test",
    onIdleError: (error) => {
      throw error;
    },
  });
  db = createDatabase(pool);
});

afterAll(async () => {
  await pool.end();
  await database.drop();
});

it("stores nothing when the work fails after its inserts, and reports the work's own error", async () => {
  const { row: project } = await ensureProject(db, {
    id: newId("prj"),
    slug: "rollback",
    name: "Rollback",
  });
  const failure = new SendhookError("internal_error", "Failed after ingest.");

  const error = await rejectionOf(
    inTransaction(db, async (executor) => {
      await forProject(db, project.id).messages.ingest(executor, {
        tenantExternalId: "cus_rollback",
        eventType: "invoice.paid",
        payload: "{}",
      });
      throw failure;
    }),
  );

  expect(error).toBe(failure);
  const [storedMessages] = await db
    .select({ rows: count() })
    .from(messages)
    .where(eq(messages.projectId, project.id));
  expect(storedMessages?.rows).toBe(0);
  const [storedTenants] = await db
    .select({ rows: count() })
    .from(tenants)
    .where(eq(tenants.projectId, project.id));
  expect(storedTenants?.rows).toBe(0);
});
