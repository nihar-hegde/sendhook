import { errorResponseSchema } from "@sendhook/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  anyString,
  buildTestApp,
  createOperator,
  parseBody,
  type TestApp,
  type TestOperator,
} from "./build-test-app.ts";

// Every non-2xx response has the same envelope, `{ error: { code, message, details? } }`,
// including the errors Fastify raises itself (spec §6).

const maxPayloadBytes = 1024;

let t: TestApp;
let operator: TestOperator;

beforeAll(async () => {
  t = await buildTestApp({ maxPayloadBytes });
  operator = await createOperator(t.services);
});

afterAll(async () => {
  await t.close();
});

function post(
  payload: string,
  contentType = "application/json",
  url = "/v1/tenants",
) {
  return t.app.inject({
    method: "POST",
    url,
    headers: { ...operator.headers, "content-type": contentType },
    payload,
  });
}

describe("error responses", () => {
  it.each([
    [
      "an unknown route",
      () => t.app.inject({ method: "GET", url: "/v1/nope" }),
      404,
      "not_found",
    ],
    [
      "an unknown query parameter",
      () =>
        t.app.inject({
          method: "GET",
          url: "/v1/tenants?limit=10&sort=name",
          headers: operator.headers,
        }),
      400,
      "validation_failed",
    ],
    [
      "a page size over 200",
      () =>
        t.app.inject({
          method: "GET",
          url: "/v1/tenants?limit=201",
          headers: operator.headers,
        }),
      400,
      "validation_failed",
    ],
  ])("answers %s with the envelope", async (_case, send, status, code) => {
    const response = await send();
    expect(response.statusCode).toBe(status);
    expect(parseBody(errorResponseSchema, response).error.code).toBe(code);
    expect(response.headers["content-type"]).toMatch(/^application\/json/);
  });

  // The events route has its own JSON parser (it keeps the raw body), so each body case
  // must hold on it as well as on a route with the default parser.
  describe.each([
    {
      url: "/v1/tenants",
      valid: (extra: string) => `{"id":"cus_1"${extra}}`,
      oversized: () =>
        JSON.stringify({ id: "cus_1", name: "x".repeat(maxPayloadBytes) }),
    },
    {
      url: "/v1/events",
      valid: (extra: string) =>
        `{"tenantId":"cus_1","eventType":"a.b","payload":{}${extra}}`,
      // Padded with spaces around a small payload, so only the body limit can refuse it:
      // the events service checks the payload's own size too, and would answer the same
      // 413 for a large payload even if the body limit were gone.
      oversized: () =>
        `{"tenantId":"cus_1","eventType":"a.b","payload":{}}${" ".repeat(maxPayloadBytes)}`,
    },
  ])("a body sent to POST $url", ({ url, valid, oversized }) => {
    it.each([
      [
        "over SENDHOOK_MAX_PAYLOAD_BYTES",
        oversized,
        "application/json",
        413,
        "payload_too_large",
      ],
      [
        "malformed JSON",
        () => "{ not json",
        "application/json",
        400,
        "invalid_json",
      ],
      ["empty", () => "", "application/json", 400, "invalid_json"],
      [
        "with a __proto__ key (prototype poisoning)",
        () => valid(',"__proto__":{"admin":true}'),
        "application/json",
        400,
        "invalid_json",
      ],
      [
        "with a constructor.prototype key (prototype poisoning)",
        () => valid(',"constructor":{"prototype":{"admin":true}}'),
        "application/json",
        400,
        "invalid_json",
      ],
      [
        "that isn't JSON",
        () => "id=cus_1",
        "text/plain",
        415,
        "unsupported_media_type",
      ],
    ])(
      "%s is answered with the envelope",
      async (_case, body, type, status, code) => {
        const response = await post(body(), type, url);
        expect(response.statusCode).toBe(status);
        expect(parseBody(errorResponseSchema, response).error.code).toBe(code);
        expect(response.headers["content-type"]).toMatch(/^application\/json/);
      },
    );
  });

  it("names each invalid field without echoing the value", async () => {
    const response = await post(
      JSON.stringify({ id: "bad id!", metadata: { k: 42 } }),
    );
    expect(response.statusCode).toBe(400);
    const { error } = parseBody(errorResponseSchema, response);
    expect(error.details).toEqual({
      issues: [
        { path: ["id"], message: anyString },
        { path: ["metadata", "k"], message: anyString },
      ],
    });
    expect(response.body).not.toContain("bad id!");
  });

  it("sets its own request ID and ignores one the client sends", async () => {
    const response = await t.app.inject({
      method: "GET",
      url: "/healthz",
      headers: { "x-request-id": "injected\nfake log line" },
    });
    expect(response.headers["x-request-id"]).toMatch(/^req_[0-9A-Z]{26}$/);
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
  });
});
