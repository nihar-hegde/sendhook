import { fastifySwagger } from "@fastify/swagger";
import { fastifySwaggerUi } from "@fastify/swagger-ui";
import type { FastifyInstance } from "fastify";
import {
  jsonSchemaTransform,
  jsonSchemaTransformObject,
} from "fastify-type-provider-zod";

/** The security scheme `/v1` routes declare (see `routes/v1/index.ts`). */
export const apiKeySecurity = [{ apiKey: [] }];

/**
 * The OpenAPI 3.1 document at `/docs/json`, with Swagger UI at `/docs`. It's generated
 * from the routes' Zod schemas, so it can't drift from what the server validates and
 * sends. Schemas with a `.meta({ id })` become named components (`#/components/schemas/…`).
 * A snapshot test fails on any unplanned change (`openapi.int.test.ts`).
 *
 * It must be registered before the routes, because it collects them as they're added.
 */
export async function registerOpenApi(app: FastifyInstance): Promise<void> {
  await app.register(fastifySwagger, {
    openapi: {
      openapi: "3.1.0",
      info: {
        title: "Sendhook API",
        description:
          "Outbound webhook delivery. Every `/v1` route needs `Authorization: Bearer shk_…`.",
        version: "v1",
      },
      components: {
        securitySchemes: {
          apiKey: {
            type: "http",
            scheme: "bearer",
            description: "An operator API key (`shk_…`).",
          },
        },
      },
    },
    transform: jsonSchemaTransform,
    transformObject: (document) =>
      withoutUnusedSchemas(jsonSchemaTransformObject(document)),
  });
  await app.register(fastifySwaggerUi, { routePrefix: "/docs" });
}

const schemaRefPrefix = "#/components/schemas/";

/**
 * Drops the component schemas nothing refers to. The type provider writes every named
 * schema twice, an input and an output variant (`Tenant` and `TenantInput`), but most
 * appear only in requests or only in responses. Unused components would still show up in
 * Swagger UI and in every client generated from the document.
 *
 * Starting from `paths`, it follows `$ref`s, including references between components.
 */
function withoutUnusedSchemas<
  T extends {
    readonly paths?: unknown;
    readonly components?: { readonly schemas?: Record<string, unknown> };
  },
>(document: T): T {
  const schemas = document.components?.schemas;
  if (schemas === undefined) {
    return document;
  }
  const used = new Set<string>();
  const pending: unknown[] = [document.paths];
  while (pending.length > 0) {
    const value = pending.pop();
    if (typeof value !== "object" || value === null) {
      continue;
    }
    for (const key of Object.keys(value)) {
      const child: unknown = Reflect.get(value, key);
      if (
        key === "$ref" &&
        typeof child === "string" &&
        child.startsWith(schemaRefPrefix)
      ) {
        const name = child.slice(schemaRefPrefix.length);
        if (!used.has(name)) {
          used.add(name);
          pending.push(schemas[name]);
        }
      } else {
        pending.push(child);
      }
    }
  }
  return {
    ...document,
    components: {
      ...document.components,
      schemas: Object.fromEntries(
        Object.entries(schemas).filter(([name]) => used.has(name)),
      ),
    },
  };
}
