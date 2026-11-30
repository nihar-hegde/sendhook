import { errorResponseSchema } from "@sendhook/contracts";
import { generateApiKey } from "@sendhook/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildTestApp,
  createOperator,
  parseBody,
  type TestApp,
  type TestOperator,
} from "./build-test-app.ts";

// Every /v1 route sits behind one onRequest hook, so one route stands in for all of them.
// The isolation suite covers what an authenticated key can reach.

let t: TestApp;
let operator: TestOperator;
let revokedKey: string;

beforeAll(async () => {
  t = await buildTestApp();
  operator = await createOperator(t.services);
  const revoked = await createOperator(t.services);
  if (revoked.caller.actor.kind !== "api_key") {
    throw new Error("createOperator should return an API key caller");
  }
  await t.services.apiKeys.revoke(
    revoked.caller,
    revoked.caller.actor.apiKeyId,
  );
  revokedKey = revoked.apiKey;
});

afterAll(async () => {
  await t.close();
});

function listTenants(authorization?: string) {
  return t.app.inject({
    method: "GET",
    url: "/v1/tenants",
    headers: authorization === undefined ? {} : { authorization },
  });
}

describe("API key authentication", () => {
  it.each([
    ["no Authorization header", () => undefined],
    ["another scheme", () => `Basic ${operator.apiKey}`],
    ["a scheme without a token", () => "Bearer"],
    ["a token that isn't an API key", () => "Bearer not-a-key"],
    [
      "a key with a bad checksum",
      () =>
        `Bearer ${operator.apiKey.slice(0, -1)}${operator.apiKey.endsWith("a") ? "b" : "a"}`,
    ],
    [
      "a well-formed key that doesn't exist",
      () => `Bearer ${generateApiKey()}`,
    ],
    ["a revoked key", () => `Bearer ${revokedKey}`],
  ])("answers 401 unauthorized for %s", async (_case, authorization) => {
    const response = await listTenants(authorization());
    expect(response.statusCode).toBe(401);
    expect(response.headers["www-authenticate"]).toBe("Bearer");
    // The same answer for every failure, so it reveals nothing about which keys exist.
    expect(parseBody(errorResponseSchema, response)).toEqual({
      error: { code: "unauthorized", message: "Unauthorized." },
    });
  });

  it("accepts a valid key, with the scheme in any case", async () => {
    expect((await listTenants(operator.headers.authorization)).statusCode).toBe(
      200,
    );
    expect((await listTenants(`bearer ${operator.apiKey}`)).statusCode).toBe(
      200,
    );
  });

  it("refuses an unauthenticated request before reading its body", async () => {
    // Auth runs before body parsing, so broken JSON from a stranger is still a 401, not
    // a 400: the server does no work for a client it doesn't know.
    const response = await t.app.inject({
      method: "POST",
      url: "/v1/tenants",
      headers: { "content-type": "application/json" },
      payload: "{ not json",
    });
    expect(response.statusCode).toBe(401);
  });
});
