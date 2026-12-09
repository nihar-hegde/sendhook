import { errorResponseSchema, tenantSchema } from "@sendhook/contracts";
import { newId, parseId } from "@sendhook/core";
import { attempts, endpoints, eventTypes } from "@sendhook/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  buildTestApp,
  createOperator,
  parseBody,
  type TestApp,
  type TestOperator,
} from "./build-test-app.ts";

// Guarantee 3, tenant isolation, through the API: a key for project A must not reach
// anything in project B. Every `/v1` route that names a resource is called with A's key
// and B's identifiers, and must answer 404, exactly as if the resource didn't exist.
//
// The route list comes from the OpenAPI document, so a new route is covered as soon as
// it exists. A new route that needs a request body fails here until it gets one in
// `bodies`.

let t: TestApp;
let projectA: TestOperator;
let projectB: TestOperator;
const tenantOfB = "cus_of_b";
const eventTypeOfB = "secret.event";
let endpointOfB: string;
let messageOfB: string;
let deliveryOfB: string;

beforeAll(async () => {
  t = await buildTestApp();
  projectA = await createOperator(t.services);
  projectB = await createOperator(t.services);
  await t.services.tenants.upsert(projectB.caller, {
    id: tenantOfB,
    name: "B's customer",
  });
  endpointOfB = (
    await t.services.endpoints.create(projectB.caller, tenantOfB, {
      url: "https://b.example.com/hooks",
    })
  ).id;
  await t.services.eventTypes.create(projectB.caller, { name: eventTypeOfB });
  messageOfB = (
    await t.services.events.send(projectB.caller, {
      tenantId: tenantOfB,
      eventType: eventTypeOfB,
      payload: "{}",
    })
  ).messageId;
  const delivery = (
    await t.services.events.get(projectB.caller, parseId("msg", messageOfB))
  ).deliveries[0];
  if (delivery === undefined) {
    throw new Error("The event for project B made no delivery.");
  }
  deliveryOfB = delivery.id;
  // So the 404 for the delivery also covers its attempts.
  await t.db.insert(attempts).values({
    id: newId("att"),
    deliveryId: parseId("del", deliveryOfB),
    attemptNo: 1,
    startedAt: new Date(),
    durationMs: 5,
    requestHeaders: {},
    responseStatus: 200,
    responseBody: "ok",
  });
});

afterAll(async () => {
  await t.close();
});

/** A valid body for each route that needs one, so validation can't answer before scoping does. */
const bodies: Readonly<Record<string, unknown>> = {
  "POST /v1/tenants/{tenantId}/endpoints": { url: "https://a.example.com" },
  "PATCH /v1/tenants/{tenantId}": { name: "taken over" },
  "PATCH /v1/endpoints/{endpointId}": { url: "https://a.example.com/stolen" },
  "PATCH /v1/event-types/{name}": { description: "taken over" },
};

const openApiDocument = z.object({
  paths: z.record(
    z.string(),
    z.record(z.string(), z.object({ requestBody: z.unknown().optional() })),
  ),
});

interface Route {
  readonly method: string;
  readonly path: string;
  /** `METHOD /path`, the key into `bodies`. */
  readonly name: string;
  readonly takesBody: boolean;
}

function routesNamingAResource(): Route[] {
  const document = openApiDocument.parse(t.app.swagger());
  return Object.entries(document.paths)
    .filter(([path]) => path.startsWith("/v1/") && path.includes("{"))
    .flatMap(([path, operations]) =>
      Object.entries(operations).map(([method, operation]) => ({
        method: method.toUpperCase(),
        path,
        name: `${method.toUpperCase()} ${path}`,
        takesBody: operation.requestBody !== undefined,
      })),
    );
}

describe("tenant isolation", () => {
  it("finds the routes to check, with a body for each one that takes one", () => {
    const routes = routesNamingAResource();
    // Guards the test itself: if route discovery broke, every check below would pass
    // vacuously.
    expect(routes.length).toBeGreaterThanOrEqual(12);
    expect(
      routes
        .filter((route) => route.takesBody && bodies[route.name] === undefined)
        .map((route) => route.name),
    ).toEqual([]);
  });

  it("answers 404 to project A's key on every route that names project B's resources", async () => {
    for (const { method, path, name } of routesNamingAResource()) {
      const url = path
        .replace("{tenantId}", tenantOfB)
        .replace("{endpointId}", endpointOfB)
        .replace("{name}", eventTypeOfB)
        .replace("{messageId}", messageOfB)
        .replace("{deliveryId}", deliveryOfB);
      const body = bodies[name];
      const response = await t.app.inject({
        method: z.enum(["GET", "POST", "PATCH", "DELETE"]).parse(method),
        url,
        headers:
          body === undefined
            ? projectA.headers
            : { ...projectA.headers, "content-type": "application/json" },
        ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
      });
      // The route is part of what's compared, so a failure names it.
      expect({
        route: name,
        status: response.statusCode,
        notFound: parseBody(errorResponseSchema, response).error.code.endsWith(
          "_not_found",
        ),
      }).toEqual({ route: name, status: 404, notFound: true });
    }
  });

  it("left project B's data untouched", async () => {
    const tenant = await t.app.inject({
      method: "GET",
      url: `/v1/tenants/${tenantOfB}`,
      headers: projectB.headers,
    });
    expect(parseBody(tenantSchema, tenant).name).toBe("B's customer");
    const [endpoint] = await t.db
      .select({ url: endpoints.url })
      .from(endpoints)
      .where(eq(endpoints.id, parseId("ep", endpointOfB)));
    expect(endpoint?.url).toBe("https://b.example.com/hooks");
    const [eventType] = await t.db
      .select({ description: eventTypes.description })
      .from(eventTypes)
      .where(eq(eventTypes.name, eventTypeOfB));
    expect(eventType?.description).toBeNull();
  });

  it("keeps project B's resources out of project A's lists", async () => {
    for (const url of ["/v1/tenants", "/v1/event-types"]) {
      const response = await t.app.inject({
        method: "GET",
        url,
        headers: projectA.headers,
      });
      expect(response.statusCode).toBe(200);
      expect(response.json<{ data: unknown[] }>().data).toEqual([]);
    }
  });
});
