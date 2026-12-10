import {
  createEventTypeBodySchema,
  eventTypeListSchema,
  eventTypeParamsSchema,
  eventTypeSchema,
  paginationQuerySchema,
  updateEventTypeBodySchema,
} from "@sendhook/contracts";
import type { FastifyPluginCallbackZod } from "fastify-type-provider-zod";
import type { Services } from "sendhook/internals";
import { requireCaller } from "../../request-context.ts";
import {
  bodyErrors,
  conflictError,
  notFoundError,
  v1Errors,
} from "../responses.ts";

const tags = ["Event types"];

export const eventTypeRoutes: FastifyPluginCallbackZod<{
  readonly services: Services;
}> = (app, { services }, done) => {
  app.get(
    "/event-types",
    {
      schema: {
        tags,
        summary: "List the event-type catalog",
        description: "Alphabetical by name. Archived event types are included.",
        querystring: paginationQuerySchema,
        response: { 200: eventTypeListSchema, ...v1Errors },
      },
    },
    async (request) =>
      services.eventTypes.list(requireCaller(request), request.query),
  );

  app.post(
    "/event-types",
    {
      schema: {
        tags,
        summary: "Add an event type to the catalog",
        body: createEventTypeBodySchema,
        response: {
          201: eventTypeSchema,
          ...v1Errors,
          ...bodyErrors,
          ...conflictError,
        },
      },
    },
    async (request, reply) => {
      const eventType = await services.eventTypes.create(
        requireCaller(request),
        request.body,
      );
      return reply.code(201).send(eventType);
    },
  );

  app.patch(
    "/event-types/:name",
    {
      schema: {
        tags,
        summary: "Update an event type",
        description:
          "A missing field is left as it is; `null` clears `description` and `examplePayload`.",
        params: eventTypeParamsSchema,
        body: updateEventTypeBodySchema,
        response: {
          200: eventTypeSchema,
          ...v1Errors,
          ...bodyErrors,
          ...notFoundError,
        },
      },
    },
    async (request) =>
      services.eventTypes.update(
        requireCaller(request),
        request.params.name,
        request.body,
      ),
  );

  done();
};
