import {
  paginationQuerySchema,
  tenantListSchema,
  tenantParamsSchema,
  tenantSchema,
  updateTenantBodySchema,
  upsertTenantBodySchema,
} from "@sendhook/contracts";
import type { FastifyPluginCallbackZod } from "fastify-type-provider-zod";
import type { Services } from "sendhook/internals";
import { requireCaller } from "../../request-context.ts";
import {
  bodyErrors,
  noContent,
  notFoundError,
  v1Errors,
} from "../responses.ts";

const tags = ["Tenants"];

export const tenantRoutes: FastifyPluginCallbackZod<{
  readonly services: Services;
}> = (app, { services }, done) => {
  app.post(
    "/tenants",
    {
      schema: {
        tags,
        summary: "Create or update a tenant",
        description:
          "Creates the tenant (201), or updates it if the ID exists (200). On update, missing fields are left as they are.",
        body: upsertTenantBodySchema,
        response: {
          200: tenantSchema,
          201: tenantSchema,
          ...v1Errors,
          ...bodyErrors,
        },
      },
    },
    async (request, reply) => {
      const { tenant, created } = await services.tenants.upsert(
        requireCaller(request),
        request.body,
      );
      return reply.code(created ? 201 : 200).send(tenant);
    },
  );

  app.get(
    "/tenants",
    {
      schema: {
        tags,
        summary: "List tenants",
        description: "Newest first.",
        querystring: paginationQuerySchema,
        response: { 200: tenantListSchema, ...v1Errors },
      },
    },
    async (request) =>
      services.tenants.list(requireCaller(request), request.query),
  );

  app.get(
    "/tenants/:tenantId",
    {
      schema: {
        tags,
        summary: "Get a tenant",
        params: tenantParamsSchema,
        response: { 200: tenantSchema, ...v1Errors, ...notFoundError },
      },
    },
    async (request) =>
      services.tenants.get(requireCaller(request), request.params.tenantId),
  );

  app.patch(
    "/tenants/:tenantId",
    {
      schema: {
        tags,
        summary: "Update a tenant",
        description:
          "A missing field is left as it is; `null` clears `name`. `metadata` is replaced whole.",
        params: tenantParamsSchema,
        body: updateTenantBodySchema,
        response: {
          200: tenantSchema,
          ...v1Errors,
          ...bodyErrors,
          ...notFoundError,
        },
      },
    },
    async (request) =>
      services.tenants.update(
        requireCaller(request),
        request.params.tenantId,
        request.body,
      ),
  );

  app.delete(
    "/tenants/:tenantId",
    {
      schema: {
        tags,
        summary: "Delete a tenant",
        description:
          "Also deletes its endpoints, messages, deliveries and portal sessions.",
        params: tenantParamsSchema,
        response: { ...noContent, ...v1Errors, ...notFoundError },
      },
    },
    async (request, reply) => {
      await services.tenants.delete(
        requireCaller(request),
        request.params.tenantId,
      );
      return reply.code(204).send(null);
    },
  );

  done();
};
