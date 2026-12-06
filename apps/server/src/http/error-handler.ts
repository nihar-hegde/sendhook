import type { ErrorResponse } from "@sendhook/contracts";
import { errorCodes, isSendhookError, type ErrorCode } from "@sendhook/core";
import type { FastifyInstance } from "fastify";
import { ResponseSerializationError } from "fastify-type-provider-zod";

/** What goes back to the client. Always an `ErrorResponse` envelope (spec §6). */
interface Failure {
  readonly code: ErrorCode;
  readonly status: number;
  readonly message: string;
  readonly details?: Readonly<Record<string, unknown>>;
}

const internalError: Failure = {
  code: "internal_error",
  status: errorCodes.internal_error,
  message: "Something went wrong on our side. The error has been logged.",
};

/** Fastify's own client errors, by their `code`, mapped to ours. */
const fastifyClientErrors = new Map<string, Failure>([
  [
    "FST_ERR_CTP_BODY_TOO_LARGE",
    failure("payload_too_large", "The request body is too large."),
  ],
  [
    "FST_ERR_CTP_INVALID_MEDIA_TYPE",
    failure("unsupported_media_type", "Send the body as application/json."),
  ],
  [
    "FST_ERR_CTP_INVALID_JSON_BODY",
    failure("invalid_json", "The request body is not valid JSON."),
  ],
  [
    "FST_ERR_CTP_EMPTY_JSON_BODY",
    failure(
      "invalid_json",
      "The request body is empty, but the content type says JSON.",
    ),
  ],
]);

function failure(code: ErrorCode, message: string): Failure {
  return { code, status: errorCodes[code], message };
}

/**
 * Decides what the client sees for any error. The rule: say exactly what's wrong with
 * the request, and nothing about what's wrong with the server.
 */
function toFailure(error: unknown): Failure {
  if (isSendhookError(error)) {
    // Every 500 goes out as internal_error. Its real code (config, encryption, …) is
    // logged, never sent (spec §6).
    if (error.status === errorCodes.internal_error) {
      return internalError;
    }
    return {
      code: error.code,
      status: error.status,
      message: error.message,
      ...(error.details === undefined ? {} : { details: error.details }),
    };
  }
  if (error instanceof ResponseSerializationError) {
    // A handler returned something its response schema refuses: a bug, never the client's.
    return internalError;
  }
  if (
    error instanceof Error &&
    "code" in error &&
    typeof error.code === "string"
  ) {
    const known = fastifyClientErrors.get(error.code);
    if (known !== undefined) {
      return known;
    }
  }
  if (
    error instanceof Error &&
    "statusCode" in error &&
    typeof error.statusCode === "number" &&
    error.statusCode >= 400 &&
    error.statusCode < 500
  ) {
    // Some other problem Fastify found with the request (a bad URL, a Content-Length that
    // doesn't match the body, …). Fastify's message can quote the input, so a generic one
    // is sent instead.
    return failure("invalid_request", "The request could not be read.");
  }
  return internalError;
}

function envelope(problem: Failure): ErrorResponse {
  return {
    error: {
      code: problem.code,
      message: problem.message,
      ...(problem.details === undefined ? {} : { details: problem.details }),
    },
  };
}

/**
 * Every error and every unknown route ends here, so every non-2xx response has the same
 * envelope. 500s are logged with the full error (through the safe serializer in
 * `logger.ts`). 4xx responses aren't: the request-completed line already records the
 * status.
 */
export function installErrorHandling(app: FastifyInstance): void {
  app.setErrorHandler((error, request, reply) => {
    const result = toFailure(error);
    if (result.status === errorCodes.internal_error) {
      request.log.error({ err: error }, "Request failed.");
    } else if (result.status >= 500) {
      request.log.warn({ err: error }, "Request refused: service unavailable.");
    }
    if (result.code === "unauthorized") {
      reply.header("www-authenticate", "Bearer");
    }
    return reply.code(result.status).send(envelope(result));
  });

  app.setNotFoundHandler((_request, reply) =>
    reply
      .code(errorCodes.not_found)
      .send(
        envelope(
          failure("not_found", "No route matches this method and path."),
        ),
      ),
  );
}
