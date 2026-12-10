import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import type { Services } from "sendhook/internals";
import { apiKeyAuth } from "../../api-key-auth.ts";
import { apiKeySecurity } from "../../openapi.ts";
import { deliveryRoutes } from "./deliveries.routes.ts";
import { endpointRoutes } from "./endpoints.routes.ts";
import { eventTypeRoutes } from "./event-types.routes.ts";
import { eventRoutes } from "./events.routes.ts";
import { tenantRoutes } from "./tenants.routes.ts";

/**
 * The operator API, mounted at `/v1`. Its hooks are encapsulated: they apply to the
 * routes registered here and to no others, which is the guarantee that every `/v1` route
 * is authenticated. There's no per-route opt-in to forget.
 */
export const v1Routes: FastifyPluginAsyncZod<{
  readonly services: Services;
}> = async (app, { services }) => {
  // Documents the auth requirement on every route in this scope.
  app.addHook("onRoute", (route) => {
    route.schema = { ...route.schema, security: apiKeySecurity };
  });

  app.addHook("onRequest", (_request, reply, done) => {
    // Responses carry tenant data and, on two routes, a signing secret. Nothing between
    // the server and the client should keep a copy.
    reply.header("cache-control", "no-store");
    done();
  });
  app.addHook("onRequest", apiKeyAuth(services));

  await app.register(tenantRoutes, { services });
  await app.register(endpointRoutes, { services });
  await app.register(eventTypeRoutes, { services });
  await app.register(eventRoutes, { services });
  await app.register(deliveryRoutes, { services });
};
