import { errorResponseSchema, healthSchema } from "@sendhook/contracts";
import { hashToken } from "@sendhook/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildTestApp,
  createOperator,
  parseBody,
  type TestApp,
  type TestOperator,
} from "./build-test-app.ts";

// The database goes away halfway through this file, so it gets its own app.

const logLines: string[] = [];
let t: TestApp;
let operator: TestOperator;

beforeAll(async () => {
  t = await buildTestApp({
    logDestination: { write: (line: string) => logLines.push(line) },
  });
  operator = await createOperator(t.services);
});

afterAll(async () => {
  await t.close();
});

describe("health and failure", () => {
  it("is live and ready while the database is up", async () => {
    for (const url of ["/healthz", "/readyz"]) {
      const response = await t.app.inject({ method: "GET", url });
      expect(response.statusCode).toBe(200);
      expect(parseBody(healthSchema, response)).toEqual({ status: "ok" });
    }
  });

  it("stays live but stops being ready when the database is gone", async () => {
    await t.endPool();

    expect(
      (await t.app.inject({ method: "GET", url: "/healthz" })).statusCode,
    ).toBe(200);
    const ready = await t.app.inject({ method: "GET", url: "/readyz" });
    expect(ready.statusCode).toBe(503);
    expect(parseBody(errorResponseSchema, ready).error.code).toBe(
      "service_unavailable",
    );
  });

  it("fails closed with a generic 500 when auth can't be checked, and logs no query values", async () => {
    // The database is still gone, so the API key lookup fails. The request must be
    // refused, never let through.
    logLines.length = 0;
    const response = await t.app.inject({
      method: "GET",
      url: "/v1/tenants",
      headers: operator.headers,
    });
    expect(response.statusCode).toBe(500);
    expect(parseBody(errorResponseSchema, response)).toEqual({
      error: {
        code: "internal_error",
        message: "Something went wrong on our side. The error has been logged.",
      },
    });

    // The failed query's parameter is the key's hash. Drizzle's error message includes
    // its parameters, so this proves the log goes through the safe serializer, even when
    // Fastify's request logger writes it.
    const failure = logLines.find((line) => line.includes('"Request failed."'));
    expect(failure).toBeDefined();
    expect(failure).toContain("DrizzleQueryError");
    expect(failure).toContain("Cannot use a pool after calling end");
    for (const line of logLines) {
      expect(line).not.toContain("params:");
      expect(line).not.toContain(hashToken(operator.apiKey));
      expect(line).not.toContain(operator.apiKey);
    }
  });
});
