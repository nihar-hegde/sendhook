import { maxEventTypeNameLength, newId } from "@sendhook/core";
import { fastify, LogController, type FastifyBaseLogger } from "fastify";
import {
  serializerCompiler,
  type ZodTypeProvider,
} from "fastify-type-provider-zod";
import type { Services } from "sendhook/internals";
import { installErrorHandling } from "./error-handler.ts";
import { registerOpenApi } from "./openapi.ts";
import { installRequestHooks } from "./request-hooks.ts";
import { healthRoutes } from "./routes/health.routes.ts";
import { v1Routes } from "./routes/v1/index.ts";
import { validatorCompiler } from "./validation.ts";

export interface AppOptions {
  /** The process logger (`createLogger`). Fastify gives each request a child of it. */
  readonly logger: FastifyBaseLogger;
  readonly services: Services;
  /** `SENDHOOK_MAX_PAYLOAD_BYTES`: the largest request body accepted. */
  readonly maxPayloadBytes: number;
  /** Throws if the database can't answer. Backs `/readyz`. */
  readonly checkReadiness: () => Promise<void>;
}

/**
 * Builds the HTTP app without listening, so `main.ts` and every HTTP test build exactly
 * the same thing. Tests call `app.inject()` instead of opening a port.
 *
 * Plugins are registered explicitly, in order, with no autoloading, so every route can
 * be found with a search and is fully typed.
 */
export async function buildApp(options: AppOptions) {
  const app = fastify({
    loggerInstance: options.logger,
    // Our own request IDs (`req_…`), echoed in `x-request-id`. A client-supplied ID is
    // ignored, so log lines can't carry text a client chose.
    genReqId: () => newId("req"),
    requestIdHeader: false,
    logController: new LogController({ requestIdLogLabel: "requestId" }),
    bodyLimit: options.maxPayloadBytes,
    // A client gets 30 s to send its whole request, so a slow-drip client (slowloris)
    // can't hold a connection open forever.
    requestTimeout: 30_000,
    // Path parameters can be as long as a tenant ID (256 characters). The router's
    // default limit is 100.
    routerOptions: { maxParamLength: Math.max(256, maxEventTypeNameLength) },
    // During shutdown, Fastify answers new requests with 503 and `connection: close`,
    // so load balancers move on. That one response has Fastify's body, not our error
    // envelope; clients must already cope with that from proxies.
    return503OnClosing: true,
    // On shutdown, idle keep-alive connections are closed immediately. Busy ones get to
    // finish their request.
    forceCloseConnections: "idle",
  }).withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  // The provider's serializer encodes each response with its Zod schema, so fields the
  // schema doesn't list are dropped and `Date`s become ISO strings.
  app.setSerializerCompiler(serializerCompiler);
  // JSON only (spec §6). With the text parser removed, `text/plain` is a 415 instead of a
  // string that fails validation later.
  app.removeContentTypeParser("text/plain");
  app.decorateRequest("caller", null);

  installRequestHooks(app);
  installErrorHandling(app);
  await registerOpenApi(app);
  await app.register(healthRoutes, { checkReadiness: options.checkReadiness });
  await app.register(v1Routes, { prefix: "/v1", services: options.services });
  return app;
}

export type App = Awaited<ReturnType<typeof buildApp>>;
