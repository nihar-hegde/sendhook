import { errorResponseSchema } from "@sendhook/contracts";
import { z } from "zod";

// Responses that many routes declare. Declaring error responses puts them in the OpenAPI
// document, and makes the serializer check the error envelope against its schema too.

/**
 * 204: a `null` schema documents a response with no body (@fastify/swagger omits
 * `content` for it), and Fastify never sends a body with a 204.
 */
export const noContent = {
  204: z.null().meta({ description: "No content." }),
};

/** Every `/v1` route: bad input, a missing or bad API key, or a fault on our side. */
export const v1Errors = {
  400: errorResponseSchema,
  401: errorResponseSchema,
  500: errorResponseSchema,
};

/** Routes that read a JSON body: too large, or not JSON. */
export const bodyErrors = {
  413: errorResponseSchema,
  415: errorResponseSchema,
};

/** Routes that name a resource that may not exist (in the caller's project). */
export const notFoundError = { 404: errorResponseSchema };

/** Routes that create something with a unique name. */
export const conflictError = { 409: errorResponseSchema };
