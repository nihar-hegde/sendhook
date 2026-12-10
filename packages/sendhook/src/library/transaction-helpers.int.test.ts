import { randomBytes } from "node:crypto";
import type { SqlExecutor } from "@sendhook/core";
import { migratedTemplate } from "@sendhook/db/testing";
import {
  createTestDatabase,
  waitFor,
  type TestDatabase,
} from "@sendhook/testing";
import {
  startMockReceiver,
  type MockReceiver,
} from "@sendhook/testing/mock-receiver";
import { sql as drizzleSql } from "drizzle-orm";
import { drizzle as drizzleOnPg } from "drizzle-orm/node-postgres";
import { drizzle as drizzleOnPostgresJs } from "drizzle-orm/postgres-js";
import { Kysely, PostgresDialect, sql as kyselySql } from "kysely";
import { Pool } from "pg";
import postgres from "postgres";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { Sendhook } from "./sendhook.ts";
import {
  fromDrizzle,
  fromKysely,
  fromPostgresJs,
} from "./transaction-helpers.ts";

// Test 15 of the M2 plan: `send(…, { tx })` commits and rolls back with the caller's own
// transaction, for each way a caller can hold one (ADR 0017).

/** What a test needs from a transaction: write a business row, and hand it to Sendhook. */
interface Transaction {
  readonly insertInvoice: (id: string) => Promise<void>;
  /** The transaction as `send(…, { tx })` takes it. */
  readonly tx: SqlExecutor;
}

interface Driver {
  /** Commits when `work` resolves and rolls back when it throws. */
  transaction(work: (transaction: Transaction) => Promise<void>): Promise<void>;
  close(): Promise<void>;
}

type CreateDriver = (url: string) => Driver;

const invoiceInsert = "insert into public.invoices (id) values ($1)";

/** A node-postgres client in `BEGIN … COMMIT` needs no helper: it is a `SqlExecutor`. */
const nodePostgres: CreateDriver = (url) => {
  const pool = new Pool({ connectionString: url });
  return {
    async transaction(work) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await work({
          insertInvoice: async (id) => {
            await client.query(invoiceInsert, [id]);
          },
          tx: client,
        });
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
};

const drizzleInsert = (id: string) =>
  drizzleSql`insert into public.invoices (id) values (${id})`;

const drivers: readonly (readonly [string, CreateDriver])[] = [
  ["a node-postgres client", nodePostgres],
  [
    "Drizzle on node-postgres",
    (url) => {
      const pool = new Pool({ connectionString: url });
      const db = drizzleOnPg(pool);
      return {
        transaction: (work) =>
          db.transaction((tx) =>
            work({
              insertInvoice: async (id) => {
                await tx.execute(drizzleInsert(id));
              },
              tx: fromDrizzle(tx),
            }),
          ),
        close: () => pool.end(),
      };
    },
  ],
  [
    "Drizzle on postgres.js",
    (url) => {
      const client = postgres(url);
      const db = drizzleOnPostgresJs(client);
      return {
        transaction: (work) =>
          db.transaction((tx) =>
            work({
              insertInvoice: async (id) => {
                await tx.execute(drizzleInsert(id));
              },
              tx: fromDrizzle(tx),
            }),
          ),
        close: () => client.end(),
      };
    },
  ],
  [
    "Kysely",
    (url) => {
      const db = new Kysely<unknown>({
        dialect: new PostgresDialect({
          pool: new Pool({ connectionString: url }),
        }),
      });
      return {
        transaction: (work) =>
          db.transaction().execute((trx) =>
            work({
              insertInvoice: async (id) => {
                await kyselySql`insert into public.invoices (id) values (${id})`.execute(
                  trx,
                );
              },
              tx: fromKysely(trx),
            }),
          ),
        close: () => db.destroy(),
      };
    },
  ],
  [
    "postgres.js",
    (url) => {
      const client = postgres(url);
      return {
        transaction: async (work) => {
          await client.begin(async (tx) => {
            await work({
              insertInvoice: async (id) => {
                await tx.unsafe(invoiceInsert, [id]);
              },
              tx: fromPostgresJs(tx),
            });
          });
        },
        close: () => client.end(),
      };
    },
  ],
];

let database: TestDatabase;
let pool: Pool;
let sendhook: Sendhook;
const toClose: { close(): Promise<void> }[] = [];

beforeAll(async () => {
  database = await createTestDatabase({ template: migratedTemplate });
  pool = new Pool({ connectionString: database.url });
  await pool.query("create table public.invoices (id text primary key)");
  sendhook = new Sendhook({
    databaseUrl: database.url,
    encryptionKeys: [{ id: "test-1", key: randomBytes(32).toString("base64") }],
    allowPrivateUrls: true,
    project: "tx-helpers",
  });
});

afterEach(async () => {
  await Promise.all(toClose.splice(0).map((closable) => closable.close()));
});

afterAll(async () => {
  await sendhook.close();
  await pool.end();
  await database.drop();
});

/** A tenant with one active endpoint, pointing at a fresh receiver. */
async function createTenant(
  tenantId: string,
): Promise<{ endpointId: string; receiver: MockReceiver }> {
  const receiver = await startMockReceiver();
  toClose.push(receiver);
  await sendhook.tenants.upsert({ id: tenantId });
  const endpoint = await sendhook.endpoints.create(tenantId, {
    url: receiver.url,
  });
  return { endpointId: endpoint.id, receiver };
}

async function count(
  query: string,
  param: string,
): Promise<number | undefined> {
  const { rows } = await pool.query<{ n: number }>(query, [param]);
  return rows[0]?.n;
}

const invoices = (id: string) =>
  count("select count(*)::int as n from public.invoices where id = $1", id);
const messages = (tenantId: string) =>
  count(
    `select count(*)::int as n from sendhook.messages m
       join sendhook.tenants t on t.id = m.tenant_id
      where t.external_id = $1`,
    tenantId,
  );
const deliveriesTo = (endpointId: string) =>
  count(
    "select count(*)::int as n from sendhook.deliveries where endpoint_id = $1",
    endpointId,
  );

describe("send with the caller's own transaction", () => {
  it("delivers an event once its transaction has committed", async () => {
    const { receiver } = await createTenant("cus-delivered");
    const driver = nodePostgres(database.url);
    toClose.push(driver);
    let messageId = "";
    await driver.transaction(async ({ tx }) => {
      ({ messageId } = await sendhook.send(
        { tenantId: "cus-delivered", eventType: "invoice.paid", payload: {} },
        { tx },
      ));
    });

    const worker = await sendhook.startWorker();
    toClose.push({ close: () => worker.stop() });

    await waitFor(() => {
      expect(receiver.requests).toHaveLength(1);
      expect(receiver.requests[0]?.headers["webhook-id"]).toBe(messageId);
    });
  });

  describe.each(drivers)("through %s", (name, createDriver) => {
    const slug = name.replace(/\W+/g, "-").toLowerCase();

    it("stores the invoice, the message and the delivery when it commits", async () => {
      const tenantId = `cus-commit-${slug}`;
      const { endpointId } = await createTenant(tenantId);
      const driver = createDriver(database.url);
      toClose.push(driver);

      await driver.transaction(async ({ insertInvoice, tx }) => {
        await insertInvoice(`inv-commit-${tenantId}`);
        await sendhook.send(
          { tenantId, eventType: "invoice.paid", payload: { ok: true } },
          { tx },
        );
      });

      expect(await invoices(`inv-commit-${tenantId}`)).toBe(1);
      expect(await messages(tenantId)).toBe(1);
      expect(await deliveriesTo(endpointId)).toBe(1);
    });

    it("stores none of them when it rolls back", async () => {
      const tenantId = `cus-rollback-${slug}`;
      const { endpointId } = await createTenant(tenantId);
      const driver = createDriver(database.url);
      toClose.push(driver);

      await expect(
        driver.transaction(async ({ insertInvoice, tx }) => {
          await insertInvoice(`inv-rollback-${tenantId}`);
          await sendhook.send(
            { tenantId, eventType: "invoice.paid", payload: { ok: true } },
            { tx },
          );
          throw new Error("The caller's own failure.");
        }),
      ).rejects.toThrow("The caller's own failure.");

      expect(await invoices(`inv-rollback-${tenantId}`)).toBe(0);
      expect(await messages(tenantId)).toBe(0);
      expect(await deliveriesTo(endpointId)).toBe(0);
    });
  });
});
