import {
  createdEndpointSchema,
  createEndpointBodySchema,
  endpointListSchema,
  endpointParamsSchema,
  endpointSchema,
  endpointSecretSchema,
  paginationQuerySchema,
  tenantParamsSchema,
  updateEndpointBodySchema,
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

const tags = ["Endpoints"];

export const endpointRoutes: FastifyPluginCallbackZod<{
  readonly services: Services;
}> = (app, { services }, done) => {
  app.post(
    "/tenants/:tenantId/endpoints",
    {
      schema: {
        tags,
        summary: "Create an endpoint",
        description:
          "Returns the endpoint with its signing secret. This is the only response that includes the secret; `reveal-secret` gets it again.",
        params: tenantParamsSchema,
        body: createEndpointBodySchema,
        response: {
          201: createdEndpointSchema,
          ...v1Errors,
          ...bodyErrors,
          ...notFoundError,
        },
      },
    },
    async (request, reply) => {
      const endpoint = await services.endpoints.create(
        requireCaller(request),
        request.params.tenantId,
        request.body,
      );
      return reply.code(201).send(endpoint);
    },
  );

  app.get(
    "/tenants/:tenantId/endpoints",
    {
      schema: {
        tags,
        summary: "List a tenant's endpoints",
        description: "Newest first.",
        params: tenantParamsSchema,
        querystring: paginationQuerySchema,
        response: { 200: endpointListSchema, ...v1Errors, ...notFoundError },
      },
    },
    async (request) =>
      services.endpoints.list(
        requireCaller(request),
        request.params.tenantId,
        request.query,
      ),
  );

  app.get(
    "/endpoints/:endpointId",
    {
      schema: {
        tags,
        summary: "Get an endpoint",
        params: endpointParamsSchema,
        response: { 200: endpointSchema, ...v1Errors, ...notFoundError },
      },
    },
    async (request) =>
      services.endpoints.get(requireCaller(request), request.params.endpointId),
  );

  app.patch(
    "/endpoints/:endpointId",
    {
      schema: {
        tags,
        summary: "Update an endpoint",
        description:
          "A missing field is left as it is; `null` clears `description`. `status` can be `active` or `paused`: `active` also re-enables an endpoint Sendhook disabled.",
        params: endpointParamsSchema,
        body: updateEndpointBodySchema,
        response: {
          200: endpointSchema,
          ...v1Errors,
          ...bodyErrors,
          ...notFoundError,
        },
      },
    },
    async (request) =>
      services.endpoints.update(
        requireCaller(request),
        request.params.endpointId,
        request.body,
      ),
  );

  app.delete(
    "/endpoints/:endpointId",
    {
      schema: {
        tags,
        summary: "Delete an endpoint",
        description: "Also deletes its deliveries and their attempts.",
        params: endpointParamsSchema,
        response: { ...noContent, ...v1Errors, ...notFoundError },
      },
    },
    async (request, reply) => {
      await services.endpoints.delete(
        requireCaller(request),
        request.params.endpointId,
      );
      return reply.code(204).send(null);
    },
  );

  app.post(
    "/endpoints/:endpointId/reveal-secret",
    {
      schema: {
        tags,
        summary: "Reveal an endpoint's signing secret",
        description: "Every call is recorded in the audit log.",
        params: endpointParamsSchema,
        response: { 200: endpointSecretSchema, ...v1Errors, ...notFoundError },
      },
    },
    async (request) =>
      services.endpoints.revealSecret(
        requireCaller(request),
        request.params.endpointId,
      ),
  );

  done();
};
