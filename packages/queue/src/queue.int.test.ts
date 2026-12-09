import { randomBytes } from "node:crypto";
import { getEventListeners } from "node:events";
import {
  newId,
  Redacted,
  type DeliveryId,
  type MessageId,
  type ProjectId,
} from "@sendhook/core";
import {
  createClient,
  createDatabase,
  createPool,
  deliveries,
  ensureProject,
  forProject,
  forTenant,
  inTransaction,
  type Database,
} from "@sendhook/db";
import { deliveriesChannel } from "@sendhook/db/engine";
import { migratedTemplate } from "@sendhook/db/testing";
import {
  createTestDatabase,
  waitFor,
  type TestDatabase,
} from "@sendhook/testing";
import { eq, sql } from "drizzle-orm";
import type { PgUpdateSetSource } from "drizzle-orm/pg-core";
import type { Pool } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  createPostgresQueue,
  type PostgresQueueOptions,
} from "./postgres-queue.ts";
import type { Queue } from "./queue.ts";

// Tests of the queue through its interface (spec §8). `claim` is unscoped: it sees every
// pending delivery in the database, so each test leaves none behind (see `afterEach`).

let database: TestDatabase;
let pool: Pool;
let db: Database;
const queues: Queue[] = [];
const listenErrors: Error[] = [];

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

afterEach(async () => {
  await Promise.all(queues.splice(0).map((queue) => queue.close()));
  await db.update(deliveries).set({ status: "succeeded" });
  // A listen connection that failed when the test didn't expect it fails the test.
  const [unexpected] = listenErrors.splice(0);
  if (unexpected !== undefined) throw unexpected;
});

afterAll(async () => {
  await pool.end();
  await database.drop();
});

const longPoll = { min: 60_000, max: 60_000 } as const;

function uniqueName(prefix: string): string {
  return `${prefix}-${randomBytes(5).toString("hex")}`;
}

/** A queue that listens on the test database, and is closed after the test. */
async function createListeningQueue(
  options: Partial<PostgresQueueOptions> = {},
): Promise<Queue> {
  const queue = await createPostgresQueue({
    db,
    listen: {
      url: new Redacted(database.url),
      applicationName: uniqueName("sendhook-listen"),
      onError: (error) => listenErrors.push(error),
    },
    ...options,
  });
  queues.push(queue);
  return queue;
}

const backends = [
  { name: "PostgresQueue", create: createListeningQueue },
] as const;

interface Target {
  readonly projectId: ProjectId;
  readonly tenantExternalId: string;
}

/** A new project with one tenant that has `endpointCount` endpoints. */
async function createTarget(endpointCount: number): Promise<Target> {
  const { row: project } = await ensureProject(db, {
    id: newId("prj"),
    slug: uniqueName("queue"),
    name: "Queue test",
  });
  const externalId = uniqueName("cus");
  const { row: tenant } = await forProject(db, project.id).tenants.upsert({
    id: newId("ten"),
    externalId,
  });
  const tenantScope = forTenant(db, {
    projectId: project.id,
    id: tenant.id,
    externalId,
  });
  for (let i = 0; i < endpointCount; i++) {
    await tenantScope.endpoints.create({
      id: newId("ep"),
      url: "https://example.com/hooks",
      description: null,
      eventTypes: [],
      secretEncrypted: "v1.test.AAAA",
    });
  }
  return { projectId: project.id, tenantExternalId: externalId };
}

/** Stores one event, which creates a delivery for each of the tenant's endpoints. */
async function sendEvent(target: Target): Promise<MessageId> {
  const { messageId } = await inTransaction(db, (executor) =>
    forProject(db, target.projectId).messages.ingest(executor, {
      tenantExternalId: target.tenantExternalId,
      eventType: "invoice.paid",
      payload: "{}",
    }),
  );
  return messageId;
}

async function deliveryIdsOf(messageId: MessageId) {
  const rows = await db
    .select({ id: deliveries.id })
    .from(deliveries)
    .where(eq(deliveries.messageId, messageId));
  return rows.map((row) => row.id);
}

/** Creates one delivery. */
async function createDelivery(): Promise<DeliveryId> {
  const messageId = await sendEvent(await createTarget(1));
  const [id] = await deliveryIdsOf(messageId);
  if (id === undefined) throw new Error("the event created no delivery");
  return id;
}

async function updateDelivery(
  id: DeliveryId,
  changes: PgUpdateSetSource<typeof deliveries>,
) {
  await db.update(deliveries).set(changes).where(eq(deliveries.id, id));
}

const minutesAgo = (minutes: number) =>
  sql`now() - ${minutes} * interval '1 minute'`;

/**
 * Lets everything already queued run: pending promise callbacks and I/O callbacks. A wait
 * that returns without waiting has resolved by then. It is one turn of the event loop,
 * not a sleep.
 */
function nextTurn(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

/** Follows a wait, so a test can see whether it has resolved yet. */
function track(wait: Promise<void>) {
  const state = { resolved: false };
  void (async () => {
    await wait;
    state.resolved = true;
  })();
  return state;
}

describe.each(backends)("$name", ({ create }) => {
  it("leases each due delivery to only one of two workers claiming at the same time", async () => {
    const queue = await create();
    const messageId = await sendEvent(await createTarget(40));
    const claimed: { workerId: string; id: DeliveryId; lockToken: string }[] =
      [];

    // SKIP LOCKED can make a claim miss rows another claim is holding, so claim in rounds
    // until all 40 are leased. Within every round the claims run at the same time.
    for (let round = 0; round < 10 && claimed.length < 40; round++) {
      const results = await Promise.all(
        Array.from({ length: 20 }, async (_, i) => {
          const workerId = i % 2 === 0 ? "worker-a" : "worker-b";
          return {
            workerId,
            claims: await queue.claim(workerId, 3),
          };
        }),
      );
      for (const { workerId, claims } of results) {
        expect(claims.length).toBeLessThanOrEqual(3);
        for (const claim of claims) claimed.push({ workerId, ...claim });
      }
    }

    const ids = claimed.map((claim) => claim.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(ids)).toEqual(new Set(await deliveryIdsOf(messageId)));
    const stored = await db
      .select({
        id: deliveries.id,
        lockedBy: deliveries.lockedBy,
        lockToken: deliveries.lockToken,
      })
      .from(deliveries)
      .where(eq(deliveries.messageId, messageId));
    expect(new Set(stored)).toEqual(
      new Set(
        claimed.map(({ id, workerId, lockToken }) => ({
          id,
          lockedBy: workerId,
          lockToken,
        })),
      ),
    );
  });

  it("claims the deliveries due longest first, and no more than max", async () => {
    const queue = await create();
    const [first, second, third] = [
      await createDelivery(),
      await createDelivery(),
      await createDelivery(),
    ];
    await updateDelivery(first, { nextAttemptAt: minutesAgo(1) });
    await updateDelivery(second, { nextAttemptAt: minutesAgo(3) });
    await updateDelivery(third, { nextAttemptAt: minutesAgo(2) });

    const claims = await queue.claim("worker-a", 2);

    expect(new Set(claims.map((claim) => claim.id))).toEqual(
      new Set([second, third]),
    );
  });

  it("does not claim a delivery while its lease holds, and claims it again with a new token once the lease has run out", async () => {
    const queue = await create();
    const id = await createDelivery();
    const [leased] = await queue.claim("worker-a", 1);

    const whileLeased = await queue.claim("worker-b", 1);
    await updateDelivery(id, { lockedUntil: minutesAgo(1) });
    const afterExpiry = await queue.claim("worker-b", 1);

    expect(leased?.id).toBe(id);
    expect(whileLeased).toEqual([]);
    expect(afterExpiry).toHaveLength(1);
    expect(afterExpiry[0]?.id).toBe(id);
    expect(afterExpiry[0]?.lockToken).not.toBe(leased?.lockToken);
  });

  it("claims neither a delivery that isn't due nor one that is no longer pending", async () => {
    const queue = await create();
    const notDue = await createDelivery();
    await updateDelivery(notDue, {
      nextAttemptAt: sql`now() + interval '1 hour'`,
    });
    for (const status of ["succeeded", "failed", "dead"] as const) {
      await updateDelivery(await createDelivery(), { status });
    }

    const beforeDue = await queue.claim("worker-a", 10);
    await updateDelivery(notDue, { nextAttemptAt: minutesAgo(1) });
    const afterDue = await queue.claim("worker-a", 10);

    expect(beforeDue).toEqual([]);
    expect(afterDue.map((claim) => claim.id)).toEqual([notDue]);
  });

  it("wakes a waiting worker when a delivery is created", async () => {
    const queue = await create({ pollIntervalMs: longPoll });
    const controller = new AbortController();
    try {
      const wait = track(queue.waitForWork(controller.signal));
      await nextTurn();
      expect(wait.resolved).toBe(false);

      const id = await createDelivery();

      await waitFor(() => expect(wait.resolved).toBe(true));
      const claims = await queue.claim("worker-a", 10);
      expect(claims.map((claim) => claim.id)).toEqual([id]);
      // The claim used up the wake-up, so the next wait waits again.
      const next = track(queue.waitForWork(controller.signal));
      await nextTurn();
      expect(next.resolved).toBe(false);
    } finally {
      controller.abort();
    }
  });

  it("releases a waiting worker when its signal aborts or the queue closes", async () => {
    const queue = await create({ pollIntervalMs: longPoll });
    const aborted = new AbortController();
    const closed = new AbortController();
    try {
      const abortedWait = track(queue.waitForWork(aborted.signal));
      const closedWait = track(queue.waitForWork(closed.signal));
      await nextTurn();
      expect(abortedWait.resolved).toBe(false);
      expect(closedWait.resolved).toBe(false);

      aborted.abort();
      await waitFor(() => expect(abortedWait.resolved).toBe(true));
      await nextTurn();
      expect(closedWait.resolved).toBe(false);

      await queue.close();
      await waitFor(() => expect(closedWait.resolved).toBe(true));
    } finally {
      closed.abort();
    }
  });

  it("leaves no listener on the worker's signal once a wait is over", async () => {
    const queue = await create({ pollIntervalMs: { min: 10, max: 10 } });
    // A worker passes the same signal to every wait for as long as it runs.
    const controller = new AbortController();

    for (let wait = 0; wait < 3; wait++) {
      await queue.waitForWork(controller.signal);
    }

    expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
  });
});

describe("PostgresQueue", () => {
  it("ingest notifies workers only when it creates a delivery", async () => {
    const fenceChannel = "sendhook_test_fence";
    const counts = new Map<string, number>();
    const listener = createClient({
      url: new Redacted(database.url),
      applicationName: uniqueName("sendhook-test-listener"),
    });
    listener.on("notification", (message) => {
      counts.set(message.channel, (counts.get(message.channel) ?? 0) + 1);
    });
    await listener.connect();
    try {
      await listener.query(`LISTEN ${deliveriesChannel}`);
      await listener.query(`LISTEN ${fenceChannel}`);
      // Postgres delivers notifications in commit order, so once the fence has arrived,
      // every notification committed before it has arrived too.
      const fence = async () => {
        const before = counts.get(fenceChannel) ?? 0;
        await pool.query("select pg_notify($1, '')", [fenceChannel]);
        await waitFor(() =>
          expect(counts.get(fenceChannel) ?? 0).toBeGreaterThan(before),
        );
      };

      await sendEvent(await createTarget(0));
      await fence();
      expect(counts.get(deliveriesChannel) ?? 0).toBe(0);

      await sendEvent(await createTarget(1));
      await fence();
      expect(counts.get(deliveriesChannel)).toBe(1);
    } finally {
      await listener.end();
    }
  });

  it("polls for work when it has no listen connection", async () => {
    const queue = await createPostgresQueue({
      db,
      pollIntervalMs: { min: 20, max: 20 },
    });
    queues.push(queue);
    const controller = new AbortController();
    try {
      const id = await createDelivery();

      const wait = track(queue.waitForWork(controller.signal));

      await waitFor(() => expect(wait.resolved).toBe(true));
      const claims = await queue.claim("worker-a", 10);
      expect(claims.map((claim) => claim.id)).toEqual([id]);
    } finally {
      controller.abort();
    }
  });

  it("refuses to start when it can't open its listen connection", async () => {
    const unreachable = new URL(database.url);
    unreachable.port = "1";

    const starting = createPostgresQueue({
      db,
      listen: {
        url: new Redacted(unreachable.toString()),
        applicationName: uniqueName("sendhook-listen-unreachable"),
        onError: () => undefined,
      },
    });

    await expect(starting).rejects.toMatchObject({ code: "ECONNREFUSED" });
  });

  it("listens again after its connection is lost", async () => {
    const applicationName = uniqueName("sendhook-listen-lost");
    const errors: Error[] = [];
    const queue = await createListeningQueue({
      pollIntervalMs: longPoll,
      listen: {
        url: new Redacted(database.url),
        applicationName,
        onError: (error) => errors.push(error),
      },
    });
    const controller = new AbortController();
    const listenConnections = async () => {
      const { rows } = await pool.query<{ n: number }>(
        "select count(*)::int as n from pg_stat_activity where application_name = $1",
        [applicationName],
      );
      return rows[0]?.n;
    };
    try {
      expect(await listenConnections()).toBe(1);
      await pool.query(
        "select pg_terminate_backend(pid) from pg_stat_activity where application_name = $1",
        [applicationName],
      );
      await waitFor(() => expect(errors.length).toBeGreaterThan(0));

      // Losing the connection ends the wait that was open, or, if the queue hadn't
      // noticed yet, the next wait opens a new connection. Either way a wait resolves.
      const lost = track(queue.waitForWork(controller.signal));
      await waitFor(() => expect(lost.resolved).toBe(true));
      // This wait opens the connection if the one above was released by the loss itself.
      void queue.waitForWork(controller.signal);
      await waitFor(async () => expect(await listenConnections()).toBe(1));

      await createDelivery();
      const wake = track(queue.waitForWork(controller.signal));
      await waitFor(() => expect(wake.resolved).toBe(true));
    } finally {
      controller.abort();
    }
  });
});
