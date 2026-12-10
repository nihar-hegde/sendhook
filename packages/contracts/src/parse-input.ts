import { validationFailed, type ValidationIssue } from "@sendhook/core";
import type { z } from "zod";

/**
 * One Zod issue as the API reports it: the path and the message, never the rejected
 * value (Zod's own issue can carry an `input`).
 */
export function toValidationIssue(issue: z.core.$ZodIssue): ValidationIssue {
  return {
    // Keys are strings, and array positions numbers. A symbol can't come out of JSON
    // parsing, but the type allows one, so it's turned into a string.
    path: issue.path.map((key) =>
      typeof key === "symbol" ? String(key) : key,
    ),
    message: issue.message,
  };
}

/**
 * Parses `input` with a contract schema, or throws `validation_failed` listing every
 * problem. The library uses it for its arguments (spec §5), so a call that bypasses
 * TypeScript gets the same error as a bad REST request.
 */
export function parseInput<T extends z.ZodType>(
  schema: T,
  input: unknown,
): z.output<T> {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw validationFailed(result.error.issues.map(toValidationIssue));
  }
  return result.data;
}
