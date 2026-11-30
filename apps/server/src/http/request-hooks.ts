import type { FastifyInstance } from "fastify";

/**
 * Headers on every response, set before routing so errors get them too:
 * - `x-request-id` echoes the ID this server generated. A client-sent request ID is
 *   ignored (`requestIdHeader: false`), so a client can't inject text into log lines.
 * - `x-content-type-options: nosniff`, so a browser never second-guesses a JSON response
 *   as HTML (CLAUDE.md → Misconfiguration).
 */
export function installRequestHooks(app: FastifyInstance): void {
  app.addHook("onRequest", (request, reply, done) => {
    reply.header("x-request-id", request.id);
    reply.header("x-content-type-options", "nosniff");
    done();
  });
}
