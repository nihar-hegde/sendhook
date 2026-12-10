import {
  deliverySchema,
  createdEndpointSchema,
  eventSchema,
  sentEventSchema,
} from "@sendhook/contracts";
import { parseId } from "@sendhook/core";
import { attempts, deliveries } from "@sendhook/db";
import {
  startMockReceiver,
  type MockReceiver,
} from "@sendhook/testing/mock-receiver";
import { waitFor } from "@sendhook/testing";
import { eq, sql } from "drizzle-orm";
import { Webhook } from "standardwebhooks";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  anyString,
  buildTestApp,
  createOperator,
  parseBody,
  type TestApp,
  type TestOperator,
} from "./build-test-app.ts";

// The happy path end to end (spec §8): an event goes in through REST, a worker delivers
// it to a real receiver over HTTP, and the result is read back through REST. A fresh app
// per test, because a worker serves every delivery in its database.

let t: TestApp;
let operator: TestOperator;
const receivers: MockReceiver[] = [];

beforeEach(async () => {
  t = await buildTestApp({ allowPrivateUrls: true });
  operator = await createOperator(t.services);
});

afterEach(async () => {
  await t.close();
  await Promise.all(receivers.splice(0).map((receiver) => receiver.close()));
});

async function createReceiver(): Promise<MockReceiver> {
  const receiver = await startMockReceiver();
  receivers.push(receiver);
  return receiver;
}

function request(
  method: "GET" | "POST" | "PATCH",
  url: string,
  payload?: unknown,
) {
  return t.app.inject({
    method,
    url,
    headers:
      payload === undefined
        ? operator.headers
        : { ...operator.headers, "content-type": "application/json" },
    ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }),
  });
}

/** A tenant with one endpoint at `receiver`. Returns the endpoint's ID and signing secret. */
async function createEndpoint(tenantId: string, receiver: MockReceiver) {
  await t.services.tenants.upsert(operator.caller, { id: tenantId });
  const response = await request("POST", `/v1/tenants/${tenantId}/endpoints`, {
    url: `${receiver.url}/hooks`,
  });
  expect(response.statusCode).toBe(201);
  const { id, secret } = parseBody(createdEndpointSchema, response);
  return { id, secret };
}

async function sendRaw(body: string): Promise<string> {
  const response = await t.app.inject({
    method: "POST",
    url: "/v1/events",
    headers: { ...operator.headers, "content-type": "application/json" },
    payload: body,
  });
  expect(response.statusCode).toBe(202);
  return parseBody(sentEventSchema, response).messageId;
}

function sendEvent(tenantId: string, eventType: string, payload: unknown) {
  return sendRaw(JSON.stringify({ tenantId, eventType, payload }));
}

/** The one delivery an event made. */
async function deliveryIdOf(messageId: string): Promise<string> {
  const response = await request("GET", `/v1/events/${messageId}`);
  const [only, ...others] = parseBody(eventSchema, response).deliveries;
  if (only === undefined || others.length > 0) {
    throw new Error("Expected the event to make exactly one delivery.");
  }
  return only.id;
}

async function readDelivery(deliveryId: string) {
  const response = await request("GET", `/v1/deliveries/${deliveryId}`);
  expect(response.statusCode).toBe(200);
  return parseBody(deliverySchema, response);
}

/** Waits until the delivery has left `pending`, and returns it. */
function settled(deliveryId: string) {
  return waitFor(async () => {
    const delivery = await readDelivery(deliveryId);
    expect(delivery.status).not.toBe("pending");
    return delivery;
  });
}

describe("delivery", () => {
  it("delivers a signed event that verifies with the Standard Webhooks library", async () => {
    const receiver = await createReceiver();
    const { secret } = await createEndpoint("cus_signed", receiver);
    const messageId = await sendEvent("cus_signed", "invoice.paid", {
      invoiceId: "inv_1",
    });
    const deliveryId = await deliveryIdOf(messageId);

    await t.startWorker();
    const delivery = await settled(deliveryId);

    expect(receiver.requests).toHaveLength(1);
    const [received] = receiver.requests;
    expect(received).toMatchObject({ method: "POST", path: "/hooks" });
    expect(received?.headers["webhook-id"]).toBe(messageId);
    // The secret signs the request; it never travels in it.
    expect(JSON.stringify(received)).not.toContain(secret);
    const verified: unknown = new Webhook(secret).verify(
      received?.body ?? "",
      received?.headers ?? {},
    );
    expect(verified).toEqual({
      type: "invoice.paid",
      timestamp: anyString,
      data: { invoiceId: "inv_1" },
    });
    expect(delivery).toMatchObject({ status: "succeeded", attemptCount: 1 });
    expect(delivery.attempts).toHaveLength(1);
    expect(delivery.attempts[0]).toMatchObject({
      attemptNo: 1,
      responseStatus: 200,
    });
  });

  it("delivers each tenant's event only to its own endpoint", async () => {
    const receiverA = await createReceiver();
    const receiverB = await createReceiver();
    await createEndpoint("cus_a", receiverA);
    await createEndpoint("cus_b", receiverB);
    const messageA = await sendEvent("cus_a", "invoice.paid", { who: "a" });
    const messageB = await sendEvent("cus_b", "invoice.paid", { who: "b" });
    const deliveryA = await deliveryIdOf(messageA);
    const deliveryB = await deliveryIdOf(messageB);

    await t.startWorker();
    await settled(deliveryA);
    await settled(deliveryB);

    expect(receiverA.requests).toHaveLength(1);
    expect(receiverB.requests).toHaveLength(1);
    expect(receiverA.requests[0]?.headers["webhook-id"]).toBe(messageA);
    expect(receiverA.requests[0]?.body).toContain('"who":"a"');
    expect(receiverB.requests[0]?.headers["webhook-id"]).toBe(messageB);
    expect(receiverB.requests[0]?.body).toContain('"who":"b"');
  });

  it("delivers a large integer in the payload unchanged", async () => {
    const receiver = await createReceiver();
    await createEndpoint("cus_big", receiver);
    const messageId = await sendRaw(
      '{"tenantId":"cus_big","eventType":"big.number","payload":{"n":9007199254740993}}',
    );
    const deliveryId = await deliveryIdOf(messageId);

    await t.startWorker();
    await settled(deliveryId);

    expect(receiver.requests[0]?.body).toContain(
      '"data":{"n":9007199254740993}',
    );
  });

  it("marks a delivery dead after one attempt when the receiver answers 500, and records the attempt", async () => {
    const receiver = await createReceiver();
    receiver.respondWith({ status: 500, body: "boom" });
    await createEndpoint("cus_fail", receiver);
    const messageId = await sendEvent("cus_fail", "invoice.paid", {});
    const deliveryId = await deliveryIdOf(messageId);

    await t.startWorker();
    const delivery = await settled(deliveryId);

    expect(delivery).toMatchObject({ status: "dead", attemptCount: 1 });
    expect(delivery.attempts).toHaveLength(1);
    expect(delivery.attempts[0]).toMatchObject({
      responseStatus: 500,
      responseBody: "boom",
    });
    expect(receiver.requests).toHaveLength(1);
  });

  it("pushes back a delivery whose endpoint was paused after the event was accepted, without an attempt", async () => {
    const receiver = await createReceiver();
    const { id: endpointId } = await createEndpoint("cus_paused", receiver);
    const messageId = await sendEvent("cus_paused", "invoice.paid", {});
    const deliveryId = parseId("del", await deliveryIdOf(messageId));
    const pause = await request("PATCH", `/v1/endpoints/${endpointId}`, {
      status: "paused",
    });
    expect(pause.statusCode).toBe(200);

    await t.startWorker();

    // `next_attempt_at` moved well past `now()` (D8 pushes back by 60 s) and the lease
    // is released, so the delivery is neither stuck nor busy.
    const row = await waitFor(async () => {
      const [found] = await t.db
        .select({
          status: deliveries.status,
          attemptCount: deliveries.attemptCount,
          lockToken: deliveries.lockToken,
          lockedUntil: deliveries.lockedUntil,
          pushedBack: sql<boolean>`${deliveries.nextAttemptAt} > now() + interval '30 seconds'`,
        })
        .from(deliveries)
        .where(eq(deliveries.id, deliveryId));
      expect(found?.pushedBack).toBe(true);
      return found;
    });
    expect(row).toMatchObject({
      status: "pending",
      attemptCount: 0,
      lockToken: null,
      lockedUntil: null,
    });
    const stored = await t.db
      .select({ id: attempts.id })
      .from(attempts)
      .where(eq(attempts.deliveryId, deliveryId));
    expect(stored).toEqual([]);
    expect(receiver.requests).toEqual([]);
  });
});
