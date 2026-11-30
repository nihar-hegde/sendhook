import {
  errorResponseSchema,
  eventTypeListSchema,
  eventTypeSchema,
} from "@sendhook/contracts";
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

describe("event types", () => {
  it("creates an event type, and answers 409 for a name that's taken", async () => {
    const created = await request("POST", "/v1/event-types", {
      name: "invoice.paid",
      description: "An invoice was paid.",
      examplePayload: { invoiceId: "inv_1", amount: 1200, lines: [] },
    });
    expect(created.statusCode).toBe(201);
    expect(parseBody(eventTypeSchema, created)).toMatchObject({
      name: "invoice.paid",
      description: "An invoice was paid.",
      examplePayload: { invoiceId: "inv_1", amount: 1200, lines: [] },
      archived: false,
    });

    const again = await request("POST", "/v1/event-types", {
      name: "invoice.paid",
    });
    expect(again.statusCode).toBe(409);
    expect(parseBody(errorResponseSchema, again).error.code).toBe(
      "event_type_exists",
    );
  });

  it("patches an event type addressed by its dotted name, and archives it", async () => {
    await request("POST", "/v1/event-types", {
      name: "user.created",
      examplePayload: { id: "u_1" },
    });
    const response = await request("PATCH", "/v1/event-types/user.created", {
      description: "A user signed up.",
      examplePayload: null,
      archived: true,
    });
    expect(response.statusCode).toBe(200);
    expect(parseBody(eventTypeSchema, response)).toMatchObject({
      name: "user.created",
      description: "A user signed up.",
      examplePayload: null,
      archived: true,
    });
  });

  it("answers 404 event_type_not_found for a name that isn't in the catalog", async () => {
    const response = await request("PATCH", "/v1/event-types/no.such", {
      archived: true,
    });
    expect(response.statusCode).toBe(404);
    expect(parseBody(errorResponseSchema, response).error.code).toBe(
      "event_type_not_found",
    );
  });

  it("lists the catalog alphabetically, a page at a time", async () => {
    const lister = await createOperator(t.services);
    for (const name of ["zeta.last", "alpha.first", "mid.dle"]) {
      await t.services.eventTypes.create(lister.caller, { name });
    }
    const list = (url: string) =>
      t.app.inject({ method: "GET", url, headers: lister.headers });

    const first = parseBody(
      eventTypeListSchema,
      await list("/v1/event-types?limit=2"),
    );
    const second = parseBody(
      eventTypeListSchema,
      await list(
        `/v1/event-types?limit=2&cursor=${encodeURIComponent(first.nextCursor ?? "")}`,
      ),
    );
    expect([...first.data, ...second.data].map((type) => type.name)).toEqual([
      "alpha.first",
      "mid.dle",
      "zeta.last",
    ]);
    expect(second.nextCursor).toBeNull();
  });

  it("refuses a name that isn't lowercase dotted segments", async () => {
    for (const name of ["Invoice.Paid", "invoice", "invoice..paid", "1.a"]) {
      const response = await request("POST", "/v1/event-types", { name });
      expect(response.statusCode).toBe(400);
    }
  });
});
