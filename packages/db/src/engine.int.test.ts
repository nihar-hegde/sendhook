import { randomBytes } from "node:crypto";
import {
  newId,
  Redacted,
  type AttemptOutcome,
  type DeliveryId,
  type TenantId,
} from "@sendhook/core";
import {
  createTestDatabase,
  waitFor,
  type TestDatabase,
} from "@sendhook/testing";
import { asc, eq, sql } from "drizzle-orm";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDatabase, createPool, type Database } from "./client.ts";
import {
  claimDeliveries,
  loadDelivery,
  recordAttempt,
  type Claim,
  type NewAttempt,
} from "./engine.ts";
import { ensureProject, forProject, forTenant } from "./index.ts";
import { inTransaction } from "./transaction.ts";
import { attempts, deliveries, tenants } from "./schema/index.ts";
import { migratedTemplate } from "./testing.ts";

// The fencing rules of `recordAttempt` (the M2 plan's D7), on a real database. Leases are
// expired by moving `locked_until` back, never by waiting.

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

function uniqueName(prefix: string): string {
  return `${prefix}-${randomBytes(5).toString("hex")}`;
}

/** A tenant with one endpoint and one event, so exactly one delivery exists. */
async function createDelivery(): Promise<{
  id: DeliveryId;
  tenantId: TenantId;
}> {
  const { row: project } = await ensureProject(db, {
    id: newId("prj"),
    slug: uniqueName("engine"),
    name: "Engine test",
  });
  const externalId = uniqueName("cus");
  const { row: tenant } = await forProject(db, project.id).tenants.upsert({
    id: newId("ten"),
    externalId,
  });
  await forTenant(db, {
    projectId: project.id,
    id: tenant.id,
    externalId,
  }).endpoints.create({
    id: newId("ep"),
    url: "https://example.com/hooks",
    description: null,
    eventTypes: [],
    secretEncrypted: "v1.test.AAAA",
  });
  const { messageId } = await inTransaction(db, (executor) =>
    forProject(db, project.id).messages.ingest(executor, {
      tenantExternalId: externalId,
      eventType: "invoice.paid",
      payload: "{}",
    }),
  );
  const [row] = await db
    .select({ id: deliveries.id })
    .from(deliveries)
    .where(eq(deliveries.messageId, messageId));
  if (row === undefined) throw new Error("the event created no delivery");
  return { id: row.id, tenantId: tenant.id };
}

/** Claims the one delivery that is due, as `workerId`. */
async function claim(id: DeliveryId, workerId: string): Promise<Claim> {
  const claims = await claimDeliveries(db, workerId, 100);
  const mine = claims.find((candidate) => candidate.id === id);
  if (mine === undefined) throw new Error("the delivery was not claimed");
  return mine;
}

async function expireLease(id: DeliveryId): Promise<void> {
  await db
    .update(deliveries)
    .set({ lockedUntil: sql`now() - interval '1 minute'` })
    .where(eq(deliveries.id, id));
}

function attemptWith(outcome: AttemptOutcome): NewAttempt {
  return {
    startedAt: new Date(),
    durationMs: 5,
    requestHeaders: { "webhook-id": "msg_test" },
    outcome,
  };
}

const ok: AttemptOutcome = {
  kind: "response",
  status: 200,
  headers: {},
  body: "",
};
const failed: AttemptOutcome = {
  kind: "response",
  status: 500,
  headers: {},
  body: "nope",
};

async function readDelivery(id: DeliveryId) {
  const [row] = await db.select().from(deliveries).where(eq(deliveries.id, id));
  if (row === undefined) throw new Error("the delivery is gone");
  return row;
}

describe("loadDelivery", () => {
  it("loads nothing for a claim whose lease another worker took over", async () => {
    const { id } = await createDelivery();
    const first = await claim(id, "worker-a");
    await expireLease(id);
    const second = await claim(id, "worker-b");

    expect(await loadDelivery(db, first)).toBeUndefined();
    expect(await loadDelivery(db, second)).toMatchObject({
      id,
      eventType: "invoice.paid",
      payload: "{}",
    });
  });
});

describe("recordAttempt", () => {
  it("a worker that lost its lease keeps its attempt but can't overwrite the newer result", async () => {
    const { id } = await createDelivery();
    const first = await claim(id, "worker-a");
    await expireLease(id);
    const second = await claim(id, "worker-b");

    const late = await recordAttempt(db, first, attemptWith(ok));

    expect(late).toEqual({ kind: "lease_lost", attemptNo: 1 });
    const afterLate = await readDelivery(id);
    expect(afterLate).toMatchObject({
      status: "pending",
      attemptCount: 1,
      lockToken: second.lockToken,
      lockedBy: "worker-b",
    });

    const current = await recordAttempt(db, second, attemptWith(failed));

    expect(current).toEqual({
      kind: "recorded",
      attemptNo: 2,
      status: "dead",
    });
    const finished = await readDelivery(id);
    expect(finished).toMatchObject({
      status: "dead",
      attemptCount: 2,
      lockToken: null,
      lockedBy: null,
      lockedUntil: null,
    });
    const stored = await db
      .select({
        attemptNo: attempts.attemptNo,
        responseStatus: attempts.responseStatus,
      })
      .from(attempts)
      .where(eq(attempts.deliveryId, id))
      .orderBy(asc(attempts.attemptNo));
    expect(stored).toEqual([
      { attemptNo: 1, responseStatus: 200 },
      { attemptNo: 2, responseStatus: 500 },
    ]);
  });

  it("records normally when the lease ran out but nobody took the delivery over", async () => {
    const { id } = await createDelivery();
    const mine = await claim(id, "worker-a");
    await expireLease(id);

    const result = await recordAttempt(db, mine, attemptWith(ok));

    expect(result).toEqual({
      kind: "recorded",
      attemptNo: 1,
      status: "succeeded",
    });
    expect(await readDelivery(id)).toMatchObject({
      status: "succeeded",
      attemptCount: 1,
      lockToken: null,
      lockedUntil: null,
    });
  });

  it("reports a delivery deleted during the send and stores nothing", async () => {
    const { id, tenantId } = await createDelivery();
    const mine = await claim(id, "worker-a");
    await db.delete(tenants).where(eq(tenants.id, tenantId));

    const result = await recordAttempt(db, mine, attemptWith(ok));

    expect(result).toEqual({ kind: "delivery_gone" });
    const stored = await db
      .select({ id: attempts.id })
      .from(attempts)
      .where(eq(attempts.deliveryId, id));
    expect(stored).toEqual([]);
  });

  it("numbers attempts one after the other when two workers record at once", async () => {
    const { id } = await createDelivery();
    const first = await claim(id, "worker-a");
    await expireLease(id);
    const second = await claim(id, "worker-b");
    // A third connection holds the delivery row, so both records queue up behind it and
    // go at the same moment once it lets go. Without the row lock in `recordAttempt`,
    // both would take attempt number 1 and one insert would fail.
    const blocker = await pool.connect();
    try {
      await blocker.query("begin");
      await blocker.query(
        "select 1 from sendhook.deliveries where id = $1 for update",
        [id],
      );
      const recording = Promise.all([
        recordAttempt(db, first, attemptWith(ok)),
        recordAttempt(db, second, attemptWith(failed)),
      ]);
      await waitFor(async () => {
        const waiting = await db.execute<{ count: number }>(sql`
          select count(*)::int as count from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock'
        `);
        expect(waiting.rows[0]?.count).toBe(2);
      });
      await blocker.query("commit");

      const results = await recording;

      // Which one gets the row first is up to Postgres; the end state is the same.
      expect(results.map((result) => result.kind).toSorted()).toEqual([
        "lease_lost",
        "recorded",
      ]);
      expect(await readDelivery(id)).toMatchObject({
        status: "dead",
        attemptCount: 2,
        lockToken: null,
      });
      const numbers = await db
        .select({ attemptNo: attempts.attemptNo })
        .from(attempts)
        .where(eq(attempts.deliveryId, id))
        .orderBy(asc(attempts.attemptNo));
      expect(numbers).toEqual([{ attemptNo: 1 }, { attemptNo: 2 }]);
    } finally {
      blocker.release();
    }
  });
});
