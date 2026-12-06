import {
  createdEndpointSchema,
  errorResponseSchema,
  tenantListSchema,
  tenantSchema,
} from "@sendhook/contracts";
import { parseId } from "@sendhook/core";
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
    headers: operator.headers,
    ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }),
    ...(payload === undefined
      ? {}
      : {
          headers: { ...operator.headers, "content-type": "application/json" },
        }),
  });
}

describe("tenants", () => {
  it("creates a tenant with 201, then updates it with 200, leaving missing fields alone", async () => {
    const created = await request("POST", "/v1/tenants", {
      id: "cus_upsert",
      metadata: { plan: "pro" },
    });
    expect(created.statusCode).toBe(201);
    expect(parseBody(tenantSchema, created)).toMatchObject({
      id: "cus_upsert",
      name: null,
      metadata: { plan: "pro" },
    });

    const updated = await request("POST", "/v1/tenants", {
      id: "cus_upsert",
      name: "Acme",
    });
    expect(updated.statusCode).toBe(200);
    expect(parseBody(tenantSchema, updated)).toMatchObject({
      id: "cus_upsert",
      name: "Acme",
      metadata: { plan: "pro" },
    });
  });

  it("sends timestamps as ISO 8601 in UTC with milliseconds", async () => {
    const response = await request("POST", "/v1/tenants", { id: "cus_time" });
    const body = response.json<{ createdAt: unknown; updatedAt: unknown }>();
    expect(body.createdAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    expect(body.updatedAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  });

  it("lists tenants a page at a time, without skipping or repeating any", async () => {
    const lister = await createOperator(t.services);
    for (const id of ["cus_a", "cus_b", "cus_c"]) {
      await t.services.tenants.upsert(lister.caller, { id });
    }
    const list = (url: string) =>
      t.app.inject({ method: "GET", url, headers: lister.headers });

    const first = parseBody(
      tenantListSchema,
      await list("/v1/tenants?limit=2"),
    );
    expect(first.data).toHaveLength(2);
    expect(first.nextCursor).not.toBeNull();
    const second = parseBody(
      tenantListSchema,
      await list(
        `/v1/tenants?limit=2&cursor=${encodeURIComponent(first.nextCursor ?? "")}`,
      ),
    );
    expect(second.nextCursor).toBeNull();
    expect(
      [...first.data, ...second.data].map((tenant) => tenant.id).toSorted(),
    ).toEqual(["cus_a", "cus_b", "cus_c"]);
  });

  it("refuses a cursor it didn't issue with 400 invalid_cursor", async () => {
    const response = await request("GET", "/v1/tenants?cursor=bm9wZQ");
    expect(response.statusCode).toBe(400);
    expect(parseBody(errorResponseSchema, response).error.code).toBe(
      "invalid_cursor",
    );
  });

  it("patches a tenant: null clears the name and metadata is replaced whole", async () => {
    await request("POST", "/v1/tenants", {
      id: "cus_patch",
      name: "Old",
      metadata: { a: "1", b: "2" },
    });
    const response = await request("PATCH", "/v1/tenants/cus_patch", {
      name: null,
      metadata: { c: "3" },
    });
    expect(response.statusCode).toBe(200);
    expect(parseBody(tenantSchema, response)).toMatchObject({
      name: null,
      metadata: { c: "3" },
    });
  });

  it("answers 404 tenant_not_found for a tenant that doesn't exist", async () => {
    for (const [method, payload] of [
      ["GET", undefined],
      ["PATCH", { name: "x" }],
      ["DELETE", undefined],
    ] as const) {
      const response = await request(
        method,
        "/v1/tenants/cus_missing",
        payload,
      );
      expect(response.statusCode).toBe(404);
      expect(parseBody(errorResponseSchema, response).error.code).toBe(
        "tenant_not_found",
      );
    }
  });

  it("deletes a tenant together with its endpoints", async () => {
    await request("POST", "/v1/tenants", { id: "cus_delete" });
    const endpoint = parseBody(
      createdEndpointSchema,
      await request("POST", "/v1/tenants/cus_delete/endpoints", {
        url: "https://example.com/hooks",
      }),
    );

    const deleted = await request("DELETE", "/v1/tenants/cus_delete");
    expect(deleted.statusCode).toBe(204);
    expect(deleted.body).toBe("");

    expect((await request("GET", "/v1/tenants/cus_delete")).statusCode).toBe(
      404,
    );
    expect(
      await t.db
        .select()
        .from(endpoints)
        .where(eq(endpoints.id, parseId("ep", endpoint.id))),
    ).toEqual([]);
  });

  it("records one tenant.delete audit event when a tenant is deleted", async () => {
    await request("POST", "/v1/tenants", { id: "cus_audited_delete" });
    await request("POST", "/v1/tenants/cus_audited_delete/endpoints", {
      url: "https://example.com/hooks",
    });

    await request("DELETE", "/v1/tenants/cus_audited_delete");

    const event = t.audit.at(-1);
    expect(event?.targetId.startsWith("ten_")).toBe(true);
    expect(event).toEqual({
      action: "tenant.delete",
      actor: operator.caller.actor,
      projectId: operator.caller.projectId,
      targetId: anyString,
      externalId: "cus_audited_delete",
    });
  });

  it("accepts a tenant ID of the maximum length, 256 characters, in the path", async () => {
    const id = `c${"x".repeat(255)}`;
    expect((await request("POST", "/v1/tenants", { id })).statusCode).toBe(201);
    const response = await request("GET", `/v1/tenants/${id}`);
    expect(response.statusCode).toBe(200);
    expect(parseBody(tenantSchema, response).id).toBe(id);
  });

  it("refuses the NUL character with 400, which Postgres can't store", async () => {
    // Bug: a NUL reached the database and failed there, answering 500.
    for (const [payload, path] of [
      [{ id: "cus_nul", name: "a\u0000b" }, ["name"]],
      [{ id: "cus_nul", metadata: { key: "a\u0000b" } }, ["metadata", "key"]],
    ] as const) {
      const response = await request("POST", "/v1/tenants", payload);
      expect(response.statusCode).toBe(400);
      expect(parseBody(errorResponseSchema, response).error).toMatchObject({
        code: "validation_failed",
        details: { issues: [{ path, message: anyString }] },
      });
    }
  });
});
