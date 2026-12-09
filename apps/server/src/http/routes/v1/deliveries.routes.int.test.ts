import {
  deliverySchema,
  errorResponseSchema,
  eventSchema,
  sentEventSchema,
} from "@sendhook/contracts";
import { newId, parseId } from "@sendhook/core";
import { attempts } from "@sendhook/db";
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

describe("deliveries", () => {
  it("returns a delivery with its attempts, oldest first", async () => {
    await t.services.tenants.upsert(operator.caller, { id: "cus_d" });
    const endpoint = await t.services.endpoints.create(
      operator.caller,
      "cus_d",
      { url: "https://example.com/hooks" },
    );
    const sent = await t.app.inject({
      method: "POST",
      url: "/v1/events",
      headers: { ...operator.headers, "content-type": "application/json" },
      payload: JSON.stringify({
        tenantId: "cus_d",
        eventType: "invoice.paid",
        payload: {},
      }),
    });
    expect(sent.statusCode).toBe(202);
    const { messageId } = parseBody(sentEventSchema, sent);
    const event = parseBody(
      eventSchema,
      await t.app.inject({
        method: "GET",
        url: `/v1/events/${messageId}`,
        headers: operator.headers,
      }),
    );
    const [only] = event.deliveries;
    if (only === undefined) {
      throw new Error("The event made no delivery.");
    }
    const deliveryId = only.id;

    // Nothing writes attempts until the worker exists (step 8), so they're inserted
    // directly, the later one first to show the read orders them itself.
    const second = newId("att");
    const first = newId("att");
    const firstStartedAt = new Date("2026-01-01T00:00:00.000Z");
    const secondStartedAt = new Date("2026-01-01T00:01:00.000Z");
    await t.db.insert(attempts).values({
      id: second,
      deliveryId: parseId("del", deliveryId),
      attemptNo: 2,
      startedAt: secondStartedAt,
      durationMs: 10_000,
      requestHeaders: {},
      responseStatus: null,
      responseBody: null,
      errorCode: "timeout",
      errorMessage: "The receiver did not answer in time.",
    });
    await t.db.insert(attempts).values({
      id: first,
      deliveryId: parseId("del", deliveryId),
      attemptNo: 1,
      startedAt: firstStartedAt,
      durationMs: 42,
      requestHeaders: {},
      responseStatus: 500,
      responseBody: "boom",
      errorCode: null,
      errorMessage: null,
    });

    const response = await t.app.inject({
      method: "GET",
      url: `/v1/deliveries/${deliveryId}`,
      headers: operator.headers,
    });

    expect(response.statusCode).toBe(200);
    const delivery = parseBody(deliverySchema, response);
    expect(delivery).toMatchObject({
      id: deliveryId,
      messageId,
      endpointId: endpoint.id,
      tenantId: "cus_d",
      status: "pending",
    });
    expect(delivery.attempts).toEqual([
      {
        id: first,
        attemptNo: 1,
        startedAt: firstStartedAt,
        durationMs: 42,
        responseStatus: 500,
        responseBody: "boom",
        errorCode: null,
        errorMessage: null,
      },
      {
        id: second,
        attemptNo: 2,
        startedAt: secondStartedAt,
        durationMs: 10_000,
        responseStatus: null,
        responseBody: null,
        errorCode: "timeout",
        errorMessage: "The receiver did not answer in time.",
      },
    ]);
  });

  it("answers 404 delivery_not_found for an unknown delivery", async () => {
    const response = await t.app.inject({
      method: "GET",
      url: `/v1/deliveries/${newId("del")}`,
      headers: operator.headers,
    });

    expect(response.statusCode).toBe(404);
    expect(parseBody(errorResponseSchema, response).error.code).toBe(
      "delivery_not_found",
    );
  });
});
