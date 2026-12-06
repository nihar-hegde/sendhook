import {
  createdEndpointSchema,
  endpointListSchema,
  endpointSchema,
  endpointSecretSchema,
  errorResponseSchema,
} from "@sendhook/contracts";
import { newId, parseId } from "@sendhook/core";
import { endpoints } from "@sendhook/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  anyString,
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
  await t.services.tenants.upsert(operator.caller, { id: "cus_1" });
});

afterAll(async () => {
  await t.close();
});

function request(
  method: "GET" | "POST" | "PATCH" | "DELETE",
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

async function createEndpoint(body: object = {}) {
  const response = await request("POST", "/v1/tenants/cus_1/endpoints", {
    url: "https://example.com/hooks",
    ...body,
  });
  expect(response.statusCode).toBe(201);
  return parseBody(createdEndpointSchema, response);
}

describe("endpoints", () => {
  it("returns the signing secret on create, and never again from a read", async () => {
    const response = await request("POST", "/v1/tenants/cus_1/endpoints", {
      url: "https://example.com/hooks",
      eventTypes: ["invoice.paid"],
    });
    expect(response.statusCode).toBe(201);
    expect(response.headers["cache-control"]).toBe("no-store");
    const created = parseBody(createdEndpointSchema, response);
    expect(created).toMatchObject({
      tenantId: "cus_1",
      url: "https://example.com/hooks",
      description: null,
      eventTypes: ["invoice.paid"],
      status: "active",
    });
    expect(created.secret).toMatch(/^whsec_[A-Za-z0-9+/]{32}$/);

    const read = await request("GET", `/v1/endpoints/${created.id}`);
    expect(read.json<object>()).not.toHaveProperty("secret");
    const list = await request("GET", "/v1/tenants/cus_1/endpoints");
    expect(JSON.stringify(list.json<unknown>())).not.toContain(created.secret);
    expect(
      parseBody(endpointListSchema, list).data.map((endpoint) => endpoint.id),
    ).toContain(created.id);
  });

  it("stores the secret encrypted, bound to the endpoint's ID", async () => {
    const created = await createEndpoint();
    const [row] = await t.db
      .select({ secretEncrypted: endpoints.secretEncrypted })
      .from(endpoints)
      .where(eq(endpoints.id, parseId("ep", created.id)));
    const stored = row?.secretEncrypted ?? "";
    expect(stored).toMatch(/^v1\.test\./);
    expect(stored).not.toContain(created.secret.slice("whsec_".length));
    expect(t.secretBox.decrypt(stored, created.id)).toBe(created.secret);
    // Copied to another row, the ciphertext no longer decrypts.
    expect(() => t.secretBox.decrypt(stored, newId("ep"))).toThrow(
      expect.objectContaining({ code: "decryption_failed" }),
    );
  });

  it("reveals the same secret again, and records it in the audit log", async () => {
    const created = await createEndpoint();
    const response = await request(
      "POST",
      `/v1/endpoints/${created.id}/reveal-secret`,
    );
    expect(response.statusCode).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(parseBody(endpointSecretSchema, response)).toEqual({
      secret: created.secret,
    });
    expect(t.audit.at(-1)).toEqual({
      action: "endpoint.reveal_secret",
      actor: operator.caller.actor,
      projectId: operator.caller.projectId,
      targetId: created.id,
    });
  });

  it("patches an endpoint: missing fields stay, null clears, status pauses", async () => {
    const created = await createEndpoint({ description: "Billing" });
    const response = await request("PATCH", `/v1/endpoints/${created.id}`, {
      url: "https://example.org/new",
      description: null,
      status: "paused",
    });
    expect(response.statusCode).toBe(200);
    expect(parseBody(endpointSchema, response)).toMatchObject({
      url: "https://example.org/new",
      description: null,
      eventTypes: [],
      status: "paused",
    });
  });

  it("deletes an endpoint", async () => {
    const created = await createEndpoint();
    const deleted = await request("DELETE", `/v1/endpoints/${created.id}`);
    expect(deleted.statusCode).toBe(204);
    for (const [method, url] of [
      ["GET", `/v1/endpoints/${created.id}`],
      ["DELETE", `/v1/endpoints/${created.id}`],
      ["POST", `/v1/endpoints/${created.id}/reveal-secret`],
    ] as const) {
      const response = await request(method, url);
      expect(response.statusCode).toBe(404);
      expect(parseBody(errorResponseSchema, response).error.code).toBe(
        "endpoint_not_found",
      );
    }
  });

  it("answers 404 tenant_not_found when creating for an unknown tenant", async () => {
    const response = await request("POST", "/v1/tenants/cus_nope/endpoints", {
      url: "https://example.com/hooks",
    });
    expect(response.statusCode).toBe(404);
    expect(parseBody(errorResponseSchema, response).error.code).toBe(
      "tenant_not_found",
    );
  });

  it.each([
    ["an unknown field", { url: "https://example.com", secret: "x" }, []],
    ["a plain-http URL", { url: "http://example.com/hooks" }, ["url"]],
    ["a private IP literal", { url: "https://10.0.0.7/hooks" }, ["url"]],
    [
      "the cloud metadata address",
      { url: "https://169.254.169.254/" },
      ["url"],
    ],
    ["localhost", { url: "https://localhost:8080/hooks" }, ["url"]],
    ["credentials in the URL", { url: "https://user:pw@example.com" }, ["url"]],
    ["a URL that isn't one", { url: "not a url" }, ["url"]],
    [
      "more than 100 event types",
      {
        url: "https://example.com",
        eventTypes: Array.from({ length: 101 }, (_, i) => `event.n${i}`),
      },
      ["eventTypes"],
    ],
    [
      "a repeated event type",
      { url: "https://example.com", eventTypes: ["a.b", "a.b"] },
      ["eventTypes"],
    ],
    [
      "a malformed event type",
      { url: "https://example.com", eventTypes: ["Invoice Paid"] },
      ["eventTypes", 0],
    ],
  ] as const)(
    "refuses %s with 400 validation_failed",
    async (_case, body, path) => {
      const response = await request(
        "POST",
        "/v1/tenants/cus_1/endpoints",
        body,
      );
      expect(response.statusCode).toBe(400);
      const { error } = parseBody(errorResponseSchema, response);
      expect(error.code).toBe("validation_failed");
      expect(error.details).toEqual({
        issues: [{ path, message: anyString }],
      });
    },
  );

  it("refuses a status only Sendhook may set, and a malformed endpoint ID", async () => {
    const created = await createEndpoint();
    const disabled = await request("PATCH", `/v1/endpoints/${created.id}`, {
      status: "disabled",
    });
    expect(disabled.statusCode).toBe(400);

    const malformed = await request("GET", "/v1/endpoints/tenant_123");
    expect(malformed.statusCode).toBe(400);
    expect(parseBody(errorResponseSchema, malformed).error).toMatchObject({
      code: "validation_failed",
      details: { issues: [{ path: ["endpointId"] }] },
    });
  });
});
