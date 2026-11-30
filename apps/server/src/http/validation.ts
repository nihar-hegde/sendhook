import { validationFailed, type ValidationIssue } from "@sendhook/core";
import type { FastifySchemaCompiler } from "fastify";
import type { z } from "zod";

/**
 * Validates params, querystring and body with their Zod schemas (CLAUDE.md: parse, don't
 * validate). Handlers receive the parsed output: defaults applied, IDs branded.
 *
 * This is used instead of fastify-type-provider-zod's `validatorCompiler`, which does the
 * same `safeParse` but reports each problem as a `/`-joined path plus every other field
 * of the Zod issue. That loses the real path when a key contains `/`, and it would pass
 * along any `input` an issue carries. This version produces the API's own error,
 * `validation_failed` with `details.issues` (path and message, never the rejected
 * value), so the error handler treats it like any other `SendhookError`.
 */
export const validatorCompiler: FastifySchemaCompiler<z.ZodType> =
  ({ schema }) =>
  (data) => {
    const result = schema.safeParse(data);
    if (result.success) {
      return { value: result.data };
    }
    return { error: validationFailed(result.error.issues.map(toIssue)) };
  };

function toIssue(issue: z.core.$ZodIssue): ValidationIssue {
  return {
    // Keys are strings, and array positions numbers. A symbol can't come out of JSON
    // parsing, but the type allows one, so it's turned into a string.
    path: issue.path.map((key) =>
      typeof key === "symbol" ? String(key) : key,
    ),
    message: issue.message,
  };
}
