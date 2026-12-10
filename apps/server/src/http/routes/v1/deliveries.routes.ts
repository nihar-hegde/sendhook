import { deliveryParamsSchema, deliverySchema } from "@sendhook/contracts";
import type { FastifyPluginCallbackZod } from "fastify-type-provider-zod";
import type { Services } from "sendhook/internals";
import { requireCaller } from "../../request-context.ts";
import { notFoundError, v1Errors } from "../responses.ts";

const tags = ["Deliveries"];

export const deliveryRoutes: FastifyPluginCallbackZod<{
  readonly services: Services;
}> = (app, { services }, done) => {
  app.get(
    "/deliveries/:deliveryId",
    {
      schema: {
        tags,
        summary: "Get a delivery",
        description: "The delivery and every attempt so far, oldest first.",
        params: deliveryParamsSchema,
        response: { 200: deliverySchema, ...v1Errors, ...notFoundError },
      },
    },
    async (request) =>
      services.deliveries.get(
        requireCaller(request),
        request.params.deliveryId,
      ),
  );

  done();
};
