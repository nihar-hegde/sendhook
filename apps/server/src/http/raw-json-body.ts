import { SendhookError } from "@sendhook/core";
import type { FastifyInstance, FastifyRequest } from "fastify";

declare module "fastify" {
  interface FastifyRequest {
    /**
     * The JSON body as the client sent it, in a scope that called `keepRawJsonBody`.
     * `null` everywhere else.
     */
    rawBody: string | null;
  }
}

const byteOrderMark = "﻿";

/**
 * Keeps the text of each JSON request body in `request.rawBody`, for the routes of the
 * scope it's called in. `POST /v1/events` stores its payload from that text, so every
 * number keeps the digits the operator wrote (ADR 0013).
 *
 * The body is still parsed by Fastify's own JSON parser, so these routes refuse what every
 * other route refuses: a `__proto__` or `constructor.prototype` key (CLAUDE.md, A05) is
 * 400 `invalid_json`. "error" is Fastify's default for both, and the one CLAUDE.md
 * requires. A parser added without a `bodyLimit` gets the server's, so the 413 is
 * unchanged too.
 */
export function keepRawJsonBody(app: FastifyInstance): void {
  const parseJson = app.getDefaultJsonParser("error", "error");
  app.decorateRequest("rawBody", null);
  app.addContentTypeParser<string>(
    "application/json",
    { parseAs: "string" },
    (request, body, done) => {
      // Fastify's parser skips a leading byte order mark, so the kept copy does too.
      // Otherwise a body every other route accepts would fail to parse a second time.
      request.rawBody = body.startsWith(byteOrderMark) ? body.slice(1) : body;
      // The default parser answers through `done` and returns nothing. Its type also
      // allows the promise-returning style, which is why lint sees a promise here.
      void parseJson(request, body, done);
    },
  );
}

/**
 * The raw body kept by `keepRawJsonBody`. `null` means a route asked for it outside such
 * a scope: a bug, so it fails closed with a 500.
 */
export function requireRawBody(request: FastifyRequest): string {
  if (request.rawBody === null) {
    throw new SendhookError(
      "internal_error",
      "A route that needs the raw body ran without keepRawJsonBody.",
    );
  }
  return request.rawBody;
}
