import { SendhookError } from "@sendhook/core";
import type { FastifyRequest } from "fastify";
import type { Caller } from "sendhook/internals";

declare module "fastify" {
  interface FastifyRequest {
    /**
     * Who is calling, set by API key auth on every `/v1` route (`api-key-auth.ts`). It's
     * `null` outside `/v1` and before auth has run.
     */
    caller: Caller | null;
  }
}

/**
 * The authenticated caller. Only `/v1` handlers call this, and the auth hook has always
 * run by then. A `null` here means a route was registered outside the authenticated
 * scope: that's a bug, so it fails closed with a 500 rather than going on without a
 * caller.
 */
export function requireCaller(request: FastifyRequest): Caller {
  if (request.caller === null) {
    throw new SendhookError(
      "internal_error",
      "A route that needs a caller ran without API key auth.",
    );
  }
  return request.caller;
}
