import {
  eventParamsSchema,
  eventSchema,
  sendEventBodySchema,
  sentEventSchema,
} from "@sendhook/contracts";
import { serializeRequestPayload } from "@sendhook/core";
import type { FastifyPluginCallbackZod } from "fastify-type-provider-zod";
import type { Services } from "sendhook/internals";
import { keepRawJsonBody, requireRawBody } from "../../raw-json-body.ts";
import { requireCaller } from "../../request-context.ts";
import { bodyErrors, notFoundError, v1Errors } from "../responses.ts";

const tags = ["Events"];

export const eventRoutes: FastifyPluginCallbackZod<{
  readonly services: Services;
}> = (app, { services }, done) => {
  // Scoped to this plugin: the stored payload is made from the raw body text (ADR 0013).
  keepRawJsonBody(app);

  app.post(
    "/events",
    {
      schema: {
        tags,
        summary: "Send an event",
        description:
          "Stores the event, and one delivery for each of the tenant's active endpoints that subscribes to its type. A tenant seen for the first time is created. Answers once the event is committed.",
        body: sendEventBodySchema,
        response: {
          202: sentEventSchema,
          ...v1Errors,
          ...bodyErrors,
        },
      },
    },
    async (request, reply) => {
      const sent = await services.events.send(requireCaller(request), {
        tenantId: request.body.tenantId,
        eventType: request.body.eventType,
        payload: serializeRequestPayload(requireRawBody(request)),
      });
      return reply.code(202).send(sent);
    },
  );

  app.get(
    "/events/:messageId",
    {
      schema: {
        tags,
        summary: "Get an event",
        description:
          "The event and the status of each delivery it made. The payload isn't returned.",
        params: eventParamsSchema,
        response: { 200: eventSchema, ...v1Errors, ...notFoundError },
      },
    },
    async (request) =>
      services.events.get(requireCaller(request), request.params.messageId),
  );

  done();
};
