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

function post(payload: string, contentType = "application/json") {
  return t.app.inject({
    method: "POST",
    url: "/v1/tenants",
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
      "a body over SENDHOOK_MAX_PAYLOAD_BYTES",
      () =>
        post(
          JSON.stringify({ id: "cus_1", name: "x".repeat(maxPayloadBytes) }),
        ),
      413,
      "payload_too_large",
    ],
    ["malformed JSON", () => post("{ not json"), 400, "invalid_json"],
    ["an empty JSON body", () => post(""), 400, "invalid_json"],
    [
      "a __proto__ key (prototype poisoning)",
      () => post('{"id":"cus_1","__proto__":{"admin":true}}'),
      400,
      "invalid_json",
    ],
    [
      "a body that isn't JSON",
      () => post("id=cus_1", "text/plain"),
      415,
      "unsupported_media_type",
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
