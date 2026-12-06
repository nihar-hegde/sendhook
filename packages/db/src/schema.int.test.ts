import { newId, Redacted } from "@sendhook/core";
import {
  createTestDatabase,
  type DatabaseTemplate,
  type TestDatabase,
} from "@sendhook/testing";
import { count, eq } from "drizzle-orm";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDatabase, createPool, type Database } from "./client.ts";
import { migrate } from "./migrate.ts";
import {
  attempts,
  deliveries,
  endpoints,
  messages,
  projects,
  tenants,
} from "./schema/index.ts";

// Tests that the database itself enforces tenant isolation (guarantee 3) and the cascade
// rule, so a bug in application code can't break either.

const migrated: DatabaseTemplate = {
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

let database: TestDatabase;
let pool: Pool;
let db: Database;

beforeAll(async () => {
  database = await createTestDatabase({ template: migrated });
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

async function createProject() {
  const [project] = await db
    .insert(projects)
    .values({
      id: newId("prj"),
      slug: newId("prj").toLowerCase().replace("_", "-"),
      name: "Project",
    })
    .returning();
  if (project === undefined) throw new Error("insert returned nothing");
  return project;
}

async function createTenant(projectId: (typeof projects.$inferSelect)["id"]) {
  const [tenant] = await db
    .insert(tenants)
    .values({ id: newId("ten"), projectId, externalId: newId("ten") })
    .returning();
  if (tenant === undefined) throw new Error("insert returned nothing");
  return tenant;
}

async function createEndpoint(tenant: typeof tenants.$inferSelect) {
  const [endpoint] = await db
    .insert(endpoints)
    .values({
      id: newId("ep"),
      projectId: tenant.projectId,
      tenantId: tenant.id,
      url: "https://example.com/hooks",
      secretEncrypted: "v1.test.AAAA",
    })
    .returning();
  if (endpoint === undefined) throw new Error("insert returned nothing");
  return endpoint;
}

async function createMessage(tenant: typeof tenants.$inferSelect) {
  const [message] = await db
    .insert(messages)
    .values({
      id: newId("msg"),
      projectId: tenant.projectId,
      tenantId: tenant.id,
      eventType: "invoice.paid",
      payload: '{"invoiceId":"inv_1"}',
    })
    .returning();
  if (message === undefined) throw new Error("insert returned nothing");
  return message;
}

async function rejectionOf(promise: PromiseLike<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("Expected the promise to reject.");
}

/** Drizzle wraps driver errors; the Postgres error (code, constraint) is the cause. */
function postgresError(error: unknown): unknown {
  return error instanceof Error && error.cause !== undefined
    ? error.cause
    : error;
}

describe("schema", () => {
  it("refuses an endpoint whose project doesn't match its tenant's project", async () => {
    const tenant = await createTenant((await createProject()).id);
    const otherProject = await createProject();

    const error = await rejectionOf(
      db.insert(endpoints).values({
        id: newId("ep"),
        projectId: otherProject.id,
        tenantId: tenant.id,
        url: "https://example.com/hooks",
        secretEncrypted: "v1.test.AAAA",
      }),
    );

    expect(postgresError(error)).toMatchObject({
      code: "23503",
      constraint: "endpoints_tenant_fk",
    });
  });

  it("refuses a delivery that pairs one tenant's message with another tenant's endpoint", async () => {
    const project = await createProject();
    const tenantA = await createTenant(project.id);
    const tenantB = await createTenant(project.id);
    const endpointOfA = await createEndpoint(tenantA);
    const messageOfB = await createMessage(tenantB);

    for (const [tenantId, constraint] of [
      [tenantA.id, "deliveries_message_fk"],
      [tenantB.id, "deliveries_endpoint_fk"],
    ] as const) {
      const error = await rejectionOf(
        db.insert(deliveries).values({
          id: newId("del"),
          projectId: project.id,
          messageId: messageOfB.id,
          endpointId: endpointOfA.id,
          tenantId,
        }),
      );
      expect(postgresError(error)).toMatchObject({ code: "23503", constraint });
    }
  });

  it("refuses a delivery whose project doesn't match its tenant's project", async () => {
    const tenant = await createTenant((await createProject()).id);
    const endpoint = await createEndpoint(tenant);
    const message = await createMessage(tenant);
    const otherProject = await createProject();

    const error = await rejectionOf(
      db.insert(deliveries).values({
        id: newId("del"),
        projectId: otherProject.id,
        messageId: message.id,
        endpointId: endpoint.id,
        tenantId: tenant.id,
      }),
    );

    expect(postgresError(error)).toMatchObject({
      code: "23503",
      constraint: "deliveries_tenant_fk",
    });
  });

  it("deletes a tenant's endpoints, messages, deliveries and attempts with it, and nothing else", async () => {
    const project = await createProject();
    const [doomed, kept] = [
      await createTenant(project.id),
      await createTenant(project.id),
    ];
    for (const tenant of [doomed, kept]) {
      const endpoint = await createEndpoint(tenant);
      const message = await createMessage(tenant);
      const deliveryId = newId("del");
      await db.insert(deliveries).values({
        id: deliveryId,
        projectId: project.id,
        messageId: message.id,
        endpointId: endpoint.id,
        tenantId: tenant.id,
      });
      await db.insert(attempts).values({
        id: newId("att"),
        deliveryId,
        attemptNo: 1,
        startedAt: new Date(),
        durationMs: 12,
        requestHeaders: {},
      });
    }

    await db.delete(tenants).where(eq(tenants.id, doomed.id));

    const remaining = async (tenantId: typeof doomed.id) => ({
      endpoints: (
        await db
          .select({ n: count() })
          .from(endpoints)
          .where(eq(endpoints.tenantId, tenantId))
      )[0]?.n,
      messages: (
        await db
          .select({ n: count() })
          .from(messages)
          .where(eq(messages.tenantId, tenantId))
      )[0]?.n,
      deliveries: (
        await db
          .select({ n: count() })
          .from(deliveries)
          .where(eq(deliveries.tenantId, tenantId))
      )[0]?.n,
      attempts: (
        await db
          .select({ n: count() })
          .from(attempts)
          .innerJoin(deliveries, eq(attempts.deliveryId, deliveries.id))
          .where(eq(deliveries.tenantId, tenantId))
      )[0]?.n,
    });
    expect(await remaining(doomed.id)).toEqual({
      endpoints: 0,
      messages: 0,
      deliveries: 0,
      attempts: 0,
    });
    expect(await remaining(kept.id)).toEqual({
      endpoints: 1,
      messages: 1,
      deliveries: 1,
      attempts: 1,
    });
  });
});
