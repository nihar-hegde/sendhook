import { errorResponseSchema, healthSchema } from "@sendhook/contracts";
import { SendhookError } from "@sendhook/core";
import type { FastifyPluginCallbackZod } from "fastify-type-provider-zod";

const tags = ["Health"];

/**
 * Probes for orchestrators, without authentication:
 * - `/healthz` (liveness) answers whenever the process can serve HTTP. It doesn't touch
 *   the database, so a database outage doesn't get every pod restarted.
 * - `/readyz` (readiness) also checks the database, so traffic only goes to pods that can
 *   serve it. During shutdown Fastify answers every request, this one included, with 503.
 */
export const healthRoutes: FastifyPluginCallbackZod<{
  /** Throws if the database can't answer (`pingDatabase`). */
  readonly checkReadiness: () => Promise<void>;
}> = (app, { checkReadiness }, done) => {
  app.get(
    "/healthz",
    {
      schema: {
        tags,
        summary: "Liveness",
        response: { 200: healthSchema },
      },
    },
    () => ({ status: "ok" as const }),
  );

  app.get(
    "/readyz",
    {
      schema: {
        tags,
        summary: "Readiness",
        response: { 200: healthSchema, 503: errorResponseSchema },
      },
    },
    async () => {
      try {
        await checkReadiness();
      } catch (error) {
        throw new SendhookError(
          "service_unavailable",
          "The database is not reachable.",
          { cause: error },
        );
      }
      return { status: "ok" as const };
    },
  );

  done();
};
