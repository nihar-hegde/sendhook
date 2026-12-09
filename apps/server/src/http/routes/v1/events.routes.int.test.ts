import {
  errorResponseSchema,
  eventSchema,
  sentEventSchema,
  tenantListSchema,
} from "@sendhook/contracts";
import { newId, parseId } from "@sendhook/core";
import { deliveries, messages } from "@sendhook/db";
import { count, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildTestApp,
  createOperator,
  parseBody,
  type TestApp,
  type TestOperator,
} from "../../../test/build-test-app.ts";

let t: TestApp;
let operator: TestOperator;

beforeAll(async () => {
  t = await buildTestApp();
  operator = await createOperator(t.services);
});

afterAll(async () => {
  await t.close();
});

function request(
  who: TestOperator,
  method: "GET" | "POST" | "PATCH" | "DELETE",
  url: string,
  payload?: unknown,
) {
  return t.app.inject({
    method,
    url,
    headers:
      payload === undefined
        ? who.headers
        : { ...who.headers, "content-type": "application/json" },
    ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }),
  });
}

function postRaw(who: TestOperator, body: string) {
  return t.app.inject({
    method: "POST",
    url: "/v1/events",
    headers: { ...who.headers, "content-type": "application/json" },
    payload: body,
  });
}

async function createEndpoint(
  who: TestOperator,
  tenantId: string,
  eventTypes?: string[],
): Promise<string> {
  const { id } = await t.services.endpoints.create(who.caller, tenantId, {
    url: "https://example.com/hooks",
    ...(eventTypes === undefined ? {} : { eventTypes }),
  });
  return id;
}

async function readEvent(who: TestOperator, messageId: string) {
  const response = await request(who, "GET", `/v1/events/${messageId}`);
  expect(response.statusCode).toBe(200);
  return parseBody(eventSchema, response);
}

describe("events", () => {
  it("makes a delivery for each active endpoint of its own tenant that subscribes to the type, and for no other", async () => {
    const other = await createOperator(t.services);
    for (const [who, tenantId] of [
      [operator, "cus_a"],
      [operator, "cus_other"],
      [other, "cus_a"],
    ] as const) {
      await t.services.tenants.upsert(who.caller, { id: tenantId });
    }
    const everything = await createEndpoint(operator, "cus_a");
    const invoices = await createEndpoint(operator, "cus_a", ["invoice.paid"]);
    await createEndpoint(operator, "cus_a", ["other.type"]);
    const paused = await createEndpoint(operator, "cus_a");
    const pause = await request(operator, "PATCH", `/v1/endpoints/${paused}`, {
      status: "paused",
    });
    expect(pause.statusCode).toBe(200);
    await createEndpoint(operator, "cus_other");
    await createEndpoint(other, "cus_a");

    const sent = await request(operator, "POST", "/v1/events", {
      tenantId: "cus_a",
      eventType: "invoice.paid",
      payload: { invoiceId: "inv_1" },
    });

    expect(sent.statusCode).toBe(202);
    const { messageId } = parseBody(sentEventSchema, sent);
    const event = await readEvent(operator, messageId);
    expect(event).toMatchObject({
      id: messageId,
      tenantId: "cus_a",
      eventType: "invoice.paid",
    });
    expect(event.deliveries.map((d) => d.endpointId).toSorted()).toEqual(
      [everything, invoices].toSorted(),
    );
    for (const delivery of event.deliveries) {
      expect(delivery).toMatchObject({ status: "pending", attemptCount: 0 });
    }
  });

  it("creates an unknown tenant and never reaches a tenant with the same ID in another project", async () => {
    // Project B has `cus_only_in_b`; project A has never seen it. If the tenant lookup
    // lacked the project filter, A's event would find B's tenant and fan out to B's
    // endpoint. Every other test missed this.
    const projectB = await createOperator(t.services);
    await t.services.tenants.upsert(projectB.caller, { id: "cus_only_in_b" });
    const endpointOfB = await createEndpoint(projectB, "cus_only_in_b");

    const sent = await request(operator, "POST", "/v1/events", {
      tenantId: "cus_only_in_b",
      eventType: "invoice.paid",
      payload: {},
    });

    expect(sent.statusCode).toBe(202);
    const { messageId } = parseBody(sentEventSchema, sent);
    expect(
      (await request(operator, "GET", "/v1/tenants/cus_only_in_b")).statusCode,
    ).toBe(200);
    expect((await readEvent(operator, messageId)).deliveries).toEqual([]);
    const [deliveriesToB] = await t.db
      .select({ rows: count() })
      .from(deliveries)
      .where(eq(deliveries.endpointId, parseId("ep", endpointOfB)));
    expect(deliveriesToB?.rows).toBe(0);
  });

  it("stores the payload exactly as sent", async () => {
    const body = `{ "tenantId": "cus_raw",
      "eventType": "raw.sent",
      "payload": { "big": 9007199254740993, "one": 1.0, "exp": 1e2, "neg": -0,
                   "list": [ 1, [ 2.50, { "k": "v" } ] ], "text": "héllo ✓" } }`;

    const sent = await postRaw(operator, body);

    expect(sent.statusCode).toBe(202);
    const { messageId } = parseBody(sentEventSchema, sent);
    expect(await storedPayload(messageId)).toBe(
      '{"big":9007199254740993,"one":1.0,"exp":1e2,"neg":-0,"list":[1,[2.50,{"k":"v"}]],"text":"héllo ✓"}',
    );
  });

  it("accepts a body that starts with a byte order mark and stores its payload the same way", async () => {
    const body = `\uFEFF{"tenantId":"cus_bom","eventType":"raw.sent","payload": { "big": 9007199254740993, "one": 1.0 } }`;

    const sent = await postRaw(operator, body);

    expect(sent.statusCode).toBe(202);
    const { messageId } = parseBody(sentEventSchema, sent);
    expect(await storedPayload(messageId)).toBe(
      '{"big":9007199254740993,"one":1.0}',
    );
  });

  it("refuses a malformed event type with 400 naming the field", async () => {
    const response = await request(operator, "POST", "/v1/events", {
      tenantId: "cus_bad_type",
      eventType: "Invoice Paid!",
      payload: {},
    });

    expect(response.statusCode).toBe(400);
    const { error } = parseBody(errorResponseSchema, response);
    expect(error.code).toBe("validation_failed");
    expect(error.details).toMatchObject({
      issues: [expect.objectContaining({ path: ["eventType"] })],
    });
  });

  it("makes one tenant from twenty simultaneous first events", async () => {
    const fresh = await createOperator(t.services);

    const responses = await Promise.all(
      Array.from({ length: 20 }, () =>
        request(fresh, "POST", "/v1/events", {
          tenantId: "cus_new",
          eventType: "first.event",
          payload: {},
        }),
      ),
    );

    expect(responses.map((r) => r.statusCode)).toEqual(Array(20).fill(202));
    const list = parseBody(
      tenantListSchema,
      await request(fresh, "GET", "/v1/tenants"),
    );
    expect(list.data.map((tenant) => tenant.id)).toEqual(["cus_new"]);
  });

  it("fails no send when the tenant and its endpoints are deleted meanwhile", async () => {
    // Ingest locks the tenant and the picked endpoints FOR KEY SHARE, so a delete waits
    // for the insert instead of breaking it. A delete can still lose the race to the
    // tenant delete's cascade, which is a 404.
    for (let round = 0; round < 5; round++) {
      const tenantId = `cus_delete_${round}`;
      await t.services.tenants.upsert(operator.caller, { id: tenantId });
      const first = await createEndpoint(operator, tenantId);
      const second = await createEndpoint(operator, tenantId);

      const sends = Array.from({ length: 30 }, () =>
        request(operator, "POST", "/v1/events", {
          tenantId,
          eventType: "race.event",
          payload: {},
        }),
      );
      const deletes = [
        request(operator, "DELETE", `/v1/endpoints/${first}`),
        request(operator, "DELETE", `/v1/endpoints/${second}`),
        request(operator, "DELETE", `/v1/tenants/${tenantId}`),
      ];
      const [sendResponses, deleteResponses] = await Promise.all([
        Promise.all(sends),
        Promise.all(deletes),
      ]);

      expect(sendResponses.map((r) => r.statusCode)).toEqual(
        Array(30).fill(202),
      );
      for (const response of deleteResponses) {
        expect([204, 404]).toContain(response.statusCode);
      }
    }
  });

  it("makes 2,001 deliveries for a tenant with 2,001 endpoints", async () => {
    // Ingest inserts deliveries 1,000 rows at a time, so 2,001 crosses two batch
    // boundaries with one row over.
    const fresh = await createOperator(t.services);
    await t.services.tenants.upsert(fresh.caller, { id: "cus_many" });
    const endpointIds: string[] = [];
    let next = 1;
    while (next <= 2001) {
      const chunk = await Promise.all(
        Array.from({ length: Math.min(100, 2002 - next) }, (_, i) =>
          t.services.endpoints.create(fresh.caller, "cus_many", {
            url: `https://example.com/hooks/${next + i}`,
          }),
        ),
      );
      endpointIds.push(...chunk.map((endpoint) => endpoint.id));
      next += chunk.length;
    }

    const sent = await request(fresh, "POST", "/v1/events", {
      tenantId: "cus_many",
      eventType: "many.event",
      payload: {},
    });

    expect(sent.statusCode).toBe(202);
    const event = await readEvent(
      fresh,
      parseBody(sentEventSchema, sent).messageId,
    );
    expect(event.deliveries).toHaveLength(2001);
    expect(event.deliveries.map((d) => d.endpointId).toSorted()).toEqual(
      endpointIds.toSorted(),
    );
  }, 120_000);

  it("answers 404 message_not_found for an unknown message", async () => {
    const response = await request(
      operator,
      "GET",
      `/v1/events/${newId("msg")}`,
    );

    expect(response.statusCode).toBe(404);
    expect(parseBody(errorResponseSchema, response).error.code).toBe(
      "message_not_found",
    );
  });
});

/** No route returns the payload, so the stored text is read from the table. */
async function storedPayload(messageId: string): Promise<string | undefined> {
  const [row] = await t.db
    .select({ payload: messages.payload })
    .from(messages)
    .where(eq(messages.id, parseId("msg", messageId)));
  return row?.payload;
}
