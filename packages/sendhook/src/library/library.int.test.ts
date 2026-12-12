import { randomBytes } from "node:crypto";
import { isSendhookError, type SqlExecutor } from "@sendhook/core";
import { migratedTemplate } from "@sendhook/db/testing";
import {
  createTestDatabase,
  waitFor,
  type TestDatabase,
} from "@sendhook/testing";
import { rejectionOf } from "@sendhook/testing/errors";
import {
  startMockReceiver,
  type MockReceiver,
} from "@sendhook/testing/mock-receiver";
import { Pool } from "pg";
import { Webhook } from "standardwebhooks";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { Sendhook } from "./sendhook.ts";
import type { Logger, SendhookOptions } from "./types.ts";

// The library through its public class, on a real database and the real mock receiver.

let database: TestDatabase;
let pool: Pool;
const toClose: { close(): Promise<void> }[] = [];

beforeAll(async () => {
  database = await createTestDatabase({ template: migratedTemplate });
  pool = new Pool({ connectionString: database.url });
});

afterEach(async () => {
  await Promise.all(toClose.splice(0).map((closable) => closable.close()));
});

afterAll(async () => {
  await pool.end();
  await database.drop();
});

function createSendhook(
  options: Partial<SendhookOptions> & { project: string },
): Sendhook {
  const sendhook = new Sendhook({
    databaseUrl: database.url,
    encryptionKeys: [{ id: "test-1", key: randomBytes(32).toString("base64") }],
    allowPrivateUrls: true,
    ...options,
  });
  toClose.push(sendhook);
  return sendhook;
}

async function createReceiver(): Promise<MockReceiver> {
  const receiver = await startMockReceiver();
  toClose.push(receiver);
  return receiver;
}

/** The error a promise rejects with, which must be a `SendhookError`. */
async function failureCode(promise: Promise<unknown>): Promise<string> {
  const error = await rejectionOf(promise);
  if (!isSendhookError(error)) {
    throw new Error("Expected a SendhookError.", { cause: error });
  }
  return error.code;
}

// The JSON text of a string is the string plus two quotes, and "é" is 2 bytes and 1
// character, so this payload's JSON text is exactly `bytes` long in bytes.
const jsonOfBytes = (bytes: number): string => "é".repeat((bytes - 2) / 2);

interface LogLine {
  readonly fields: Record<string, unknown>;
  readonly message: string;
}

describe("the library", () => {
  it("delivers an event end to end with a signature the official library verifies", async () => {
    const receiver = await createReceiver();
    const sendhook = createSendhook({ project: "e2e" });
    await sendhook.migrate();
    await sendhook.tenants.upsert({ id: "cus_1" });
    const endpoint = await sendhook.endpoints.create("cus_1", {
      url: receiver.url,
    });
    const payload = {
      invoiceId: "inv_1",
      amount: "12345678901234567890",
    };

    const { messageId } = await sendhook.send({
      tenantId: "cus_1",
      eventType: "invoice.paid",
      payload,
    });
    const worker = await sendhook.startWorker();

    const received = await waitFor(() => {
      expect(receiver.requests).toHaveLength(1);
      return receiver.requests[0];
    });
    expect(received?.headers["webhook-id"]).toBe(messageId);
    const verified: unknown = new Webhook(endpoint.secret).verify(
      received?.body ?? "",
      received?.headers ?? {},
    );
    expect(verified).toMatchObject({ type: "invoice.paid", data: payload });
    expect(received?.body).toContain(JSON.stringify(payload));

    await worker.stop();
    await sendhook.close();
  });

  it("keeps one project's tenants and endpoints out of another's", async () => {
    const alpha = createSendhook({ project: "alpha" });
    const beta = createSendhook({ project: "beta" });
    const receiver = await createReceiver();
    await alpha.tenants.upsert({ id: "cus_shared" });
    const endpoint = await alpha.endpoints.create("cus_shared", {
      url: receiver.url,
    });

    const tenantCode = await failureCode(beta.tenants.get("cus_shared"));
    const endpointCode = await failureCode(beta.endpoints.get(endpoint.id));
    await beta.send({
      tenantId: "cus_shared",
      eventType: "invoice.paid",
      payload: {},
    });

    expect(tenantCode).toBe("tenant_not_found");
    expect(endpointCode).toBe("endpoint_not_found");
    expect((await beta.tenants.get("cus_shared")).id).toBe("cus_shared");
    const { rows } = await pool.query<{ n: number }>(
      "select count(*)::int as n from sendhook.deliveries where endpoint_id = $1",
      [endpoint.id],
    );
    expect(rows[0]?.n).toBe(0);
  });

  describe("the payload limit", () => {
    const limit = 1024;
    it("accepts a payload whose JSON text is exactly the limit in bytes", async () => {
      const sendhook = createSendhook({
        project: "limit-ok",
        maxPayloadBytes: limit,
      });

      const sent = await sendhook.send({
        tenantId: "cus_1",
        eventType: "invoice.paid",
        payload: jsonOfBytes(limit),
      });

      expect(sent.messageId).toMatch(/^msg_/);
    });

    it("refuses a payload one character over the limit in bytes though it has fewer characters", async () => {
      const sendhook = createSendhook({
        project: "limit-over",
        maxPayloadBytes: limit,
      });
      const payload = jsonOfBytes(limit + 2);
      expect(JSON.stringify(payload).length).toBeLessThan(limit);

      const code = await failureCode(
        sendhook.send({
          tenantId: "cus_1",
          eventType: "invoice.paid",
          payload,
        }),
      );

      expect(code).toBe("payload_too_large");
    });
  });

  it.each<[string, unknown]>([
    ["a row with the wrong column", { rows: [{ wrong: "ten_x" }] }],
    ["an ID with the wrong prefix", { rows: [{ id: "xyz_123" }] }],
    ["a result with no rows", {}],
    ["no result at all", undefined],
  ])(
    "refuses to trust a transaction that returns %s",
    async (_name, result) => {
      const sendhook = createSendhook({ project: "broken-executor" });
      const broken: SqlExecutor = {
        // @ts-expect-error The test is a driver that breaks the `SqlExecutor` contract.
        query: () => Promise.resolve(result),
      };

      const code = await failureCode(
        sendhook.send(
          { tenantId: "cus_1", eventType: "invoice.paid", payload: {} },
          { tx: broken },
        ),
      );

      expect(code).toBe("internal_error");
    },
  );

  it.each<[string, (sendhook: Sendhook) => Promise<unknown>]>([
    [
      "a bad event type name",
      (s) =>
        s.send({ tenantId: "cus_1", eventType: "Not A Name", payload: {} }),
    ],
    [
      "an unknown key on an event",
      (s) =>
        s.send({
          tenantId: "cus_1",
          eventType: "invoice.paid",
          payload: {},
          // @ts-expect-error Idempotency keys arrive in milestone 3.
          idempotencyKey: "k",
        }),
    ],
    ["a malformed endpoint ID", (s) => s.endpoints.get("nope")],
    [
      "a transaction without a query method",
      (s) =>
        s.send(
          { tenantId: "cus_1", eventType: "invoice.paid", payload: {} },
          // @ts-expect-error The test is a caller that bypasses the types.
          { tx: {} },
        ),
    ],
    ["a page size above 200", (s) => s.tenants.list({ limit: 500 })],
  ])("rejects %s as validation_failed", async (_name, call) => {
    const sendhook = createSendhook({ project: "validation" });

    expect(await failureCode(call(sendhook))).toBe("validation_failed");
  });

  it("logs a failing claim without query values or payloads", async () => {
    const lines: LogLine[] = [];
    const logger = recordingLogger(lines);
    const sendhook = createSendhook({ project: "logging", logger });
    await sendhook.send({
      tenantId: "cus_1",
      eventType: "invoice.paid",
      payload: { secretValue: "do-not-log-this" },
    });
    await pool.query("alter table sendhook.deliveries rename to deliveries_x");

    try {
      const worker = await sendhook.startWorker();
      const line = await waitFor(() => {
        const found = lines.find((entry) =>
          entry.message.startsWith("Claiming deliveries failed"),
        );
        expect(found).toBeDefined();
        return found;
      });
      await worker.stop();

      expect(line?.fields["err"]).toMatchObject({ cause: { code: "42P01" } });
      const text = JSON.stringify(line);
      expect(text).not.toContain("params");
      expect(text).not.toContain("Failed query");
      expect(text).not.toContain("do-not-log-this");
    } finally {
      await pool.query(
        "alter table sendhook.deliveries_x rename to deliveries",
      );
    }
  });

  it("manages tenants, endpoints and event types, and audits each change as the library", async () => {
    const lines: LogLine[] = [];
    const sendhook = createSendhook({
      project: "manage",
      logger: recordingLogger(lines),
    });

    await sendhook.tenants.upsert({ id: "cus_m", name: "Acme" });
    const renamed = await sendhook.tenants.update("cus_m", {
      name: "Acme Ltd",
    });
    const endpoint = await sendhook.endpoints.create("cus_m", {
      url: "https://example.com/hook",
    });
    const paused = await sendhook.endpoints.update(endpoint.id, {
      status: "paused",
    });
    const revealed = await sendhook.endpoints.revealSecret(endpoint.id);
    const listed = await sendhook.endpoints.list("cus_m");
    await sendhook.eventTypes.create({ name: "invoice.paid" });
    await sendhook.eventTypes.create({ name: "invoice.void" });
    const archived = await sendhook.eventTypes.update("invoice.void", {
      archived: true,
    });
    const types = await sendhook.eventTypes.list();
    await sendhook.endpoints.delete(endpoint.id);
    await sendhook.tenants.delete("cus_m");

    expect(renamed.name).toBe("Acme Ltd");
    expect(paused.status).toBe("paused");
    expect(revealed.secret).toBe(endpoint.secret);
    expect(listed.data.map(({ id }) => id)).toEqual([endpoint.id]);
    expect(archived).toMatchObject({ name: "invoice.void", archived: true });
    expect(types.data.map((type) => [type.name, type.archived])).toEqual([
      ["invoice.paid", false],
      ["invoice.void", true],
    ]);
    expect(await failureCode(sendhook.tenants.get("cus_m"))).toBe(
      "tenant_not_found",
    );
    const audited = lines
      .filter(({ fields }) => fields["audit"] === true)
      .map(({ fields }) => [fields["action"], fields["actor"]]);
    const library = { kind: "library" };
    expect(audited).toEqual([
      ["endpoint.create", library],
      ["endpoint.update", library],
      ["endpoint.reveal_secret", library],
      ["endpoint.delete", library],
      ["tenant.delete", library],
    ]);
  });

  it("reads secrets written under an older key once a new key is put first", async () => {
    const oldKey = { id: "old", key: randomBytes(32).toString("base64") };
    const newKey = { id: "new", key: randomBytes(32).toString("base64") };
    const before = createSendhook({
      project: "rotation",
      encryptionKeys: [oldKey],
    });
    await before.tenants.upsert({ id: "cus_r" });
    const endpoint = await before.endpoints.create("cus_r", {
      url: "https://example.com/hook",
    });

    const after = createSendhook({
      project: "rotation",
      encryptionKeys: [newKey, oldKey],
    });
    const revealed = await after.endpoints.revealSecret(endpoint.id);

    expect(revealed.secret).toBe(endpoint.secret);
  });

  it("works once migrate() has run, even after a call that failed before it", async () => {
    const fresh = await createTestDatabase();
    try {
      const sendhook = createSendhook({
        project: "fresh",
        databaseUrl: fresh.url,
      });

      const early = await rejectionOf(sendhook.tenants.upsert({ id: "cus_1" }));
      await sendhook.migrate();
      const { created } = await sendhook.tenants.upsert({ id: "cus_1" });
      await sendhook.close();

      expect(early).toBeInstanceOf(Error);
      expect(created).toBe(true);
    } finally {
      await fresh.drop();
    }
  });

  it("stops the workers it started when it closes", async () => {
    const lines: LogLine[] = [];
    const sendhook = createSendhook({
      project: "closing",
      logger: recordingLogger(lines),
    });
    await sendhook.startWorker();

    await sendhook.close();

    expect(lines.map(({ message }) => message)).toContain("Worker stopped.");
  });

  it("refuses to start a worker once it is closed", async () => {
    const lines: LogLine[] = [];
    const sendhook = createSendhook({
      project: "closed-first",
      logger: recordingLogger(lines),
    });
    await sendhook.close();

    const code = await failureCode(sendhook.startWorker());

    expect(code).toBe("instance_closed");
    expect(lines.map(({ message }) => message)).not.toContain(
      "Worker started.",
    );
  });

  it("stops a worker that was still starting when it closed", async () => {
    const lines: LogLine[] = [];
    const sendhook = createSendhook({
      project: "closed-while-starting",
      logger: recordingLogger(lines),
    });
    const refused = failureCode(sendhook.startWorker());

    await sendhook.close();

    expect(await refused).toBe("instance_closed");
    expect(lines.map(({ message }) => message)).toContain("Worker stopped.");
  });

  it("closes the pool only after a stopping worker has recorded its send", async () => {
    const receiver = await createReceiver();
    receiver.respondWith("hang");
    const sendhook = createSendhook({ project: "stop-then-close" });
    await sendhook.migrate();
    await sendhook.tenants.upsert({ id: "cus_1" });
    await sendhook.endpoints.create("cus_1", { url: receiver.url });
    const { messageId } = await sendhook.send({
      tenantId: "cus_1",
      eventType: "invoice.paid",
      payload: {},
    });
    const worker = await sendhook.startWorker();
    await waitFor(() => {
      expect(receiver.requests).toHaveLength(1);
    });

    const stopping = worker.stop();
    const closing = sendhook.close();
    // Dropping the hung connection ends the send, which the worker must still record.
    await receiver.close();
    await Promise.all([stopping, closing]);

    const { rows } = await pool.query<{ attempts: number; recorded: number }>(
      `select d.attempt_count as attempts, count(a.id)::int as recorded
         from sendhook.deliveries d
         left join sendhook.attempts a on a.delivery_id = d.id
        where d.message_id = $1
        group by d.id`,
      [messageId],
    );
    expect(rows).toEqual([{ attempts: 1, recorded: 1 }]);
  });

  it("closes cleanly when a worker fails to start", async () => {
    const sendhook = createSendhook({
      project: "start-fails",
      // Port 1 refuses at once, so the queue's LISTEN connection fails.
      directDatabaseUrl: "postgres://sendhook:sendhook@127.0.0.1:1/sendhook",
    });
    const refused = rejectionOf(sendhook.startWorker());

    await expect(sendhook.close()).resolves.toBeUndefined();

    expect(await refused).toBeInstanceOf(Error);
  });
});

function recordingLogger(lines: LogLine[]): Logger {
  const record = (fields: object, message: string): void => {
    lines.push({ fields: { ...fields }, message });
  };
  const logger: Logger = {
    child: () => logger,
    debug: record,
    info: record,
    warn: record,
    error: record,
  };
  return logger;
}
