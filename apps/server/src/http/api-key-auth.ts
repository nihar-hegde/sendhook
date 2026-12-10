import { SendhookError } from "@sendhook/core";
import type { onRequestAsyncHookHandler } from "fastify";
import type { Services } from "sendhook/internals";

// `Authorization: Bearer shk_…`. The scheme is case-insensitive (RFC 9110). The token
// itself is checked by `authenticate`.
const bearerPattern = /^Bearer +(\S+) *$/i;

/**
 * Authenticates every request in the scope it's added to, before the body is read, so an
 * unauthenticated client can't make the server parse a large body. Success sets
 * `request.caller`. Any failure is the same 401 `unauthorized`, whatever went wrong.
 */
export function apiKeyAuth(services: Services): onRequestAsyncHookHandler {
  return async (request) => {
    const header = request.headers.authorization;
    const token =
      header === undefined ? undefined : bearerPattern.exec(header)?.[1];
    if (token === undefined) {
      throw new SendhookError("unauthorized", "Unauthorized.");
    }
    request.caller = await services.apiKeys.authenticate(token);
  };
}
