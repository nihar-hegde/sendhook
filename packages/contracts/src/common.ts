import {
  errorCodes,
  isId,
  type ErrorCode,
  type IdPrefix,
  type JsonValue,
} from "@sendhook/core";
import { z } from "zod";

// Conventions shared by every resource (spec §6):
// - Request schemas are `z.strictObject`, so an unknown field is a 400, never silently
//   ignored or mass-assigned. Response schemas are `z.object`, which drops any field
//   they don't list, so an internal column can't leak even if a mapper passes it.
// - A single resource is a bare object; a list is `{ data, nextCursor }`.
// - JSON field names are camelCase.
// - In PATCH bodies, a missing field means "unchanged" and `null` means "clear".
// - `.meta({ id })` names a schema as an OpenAPI component (`#/components/schemas/<id>`).

/**
 * A string that will be stored in Postgres. Postgres can't store the NUL character
 * (U+0000) in `text` or `jsonb`, so a string with one would fail at the database and
 * come back as a 500. Refusing it here makes it a 400, like any other bad input. Every
 * request string that reaches the database is built from this.
 */
export const storableString = z
  .string()
  .refine((value) => !value.includes("\u0000"), {
    message: "Must not contain the NUL character (U+0000).",
  });

/**
 * An ISO 8601 timestamp on the wire, a `Date` in code. Handlers return `Date`s, and the
 * response serializer encodes them with `toISOString()`, so every timestamp the API
 * sends is UTC with millisecond precision.
 */
export const isoDateTime = z.codec(z.iso.datetime({ offset: true }), z.date(), {
  decode: (value) => new Date(value),
  encode: (date) => date.toISOString(),
});

/**
 * Any JSON value. Numbers must be finite, so `NaN` and `Infinity` can't sneak in from
 * library callers, and strings and keys must be storable (no NUL).
 *
 * Written out instead of `z.json()`: the recursion has to point at this named instance,
 * so OpenAPI gets one `JsonValue` component that refers to itself. `z.json()` recurses
 * into an unnamed copy, which renders as a broken `$ref`.
 */
export const jsonValue: z.ZodType<JsonValue> = z
  .union([
    storableString,
    z.number(),
    z.boolean(),
    z.null(),
    z.array(z.lazy(() => jsonValue)),
    z.record(
      storableString,
      z.lazy(() => jsonValue),
    ),
  ])
  .meta({ id: "JsonValue" });

/**
 * A path parameter holding one of our prefixed IDs. A malformed ID is a 400 rather than
 * a 404: the check is purely syntactic, so the answer reveals nothing about what exists.
 *
 * The transform is how the parsed value gets its brand (`EndpointId`, …) without a type
 * assertion: `isId` narrows it.
 */
export function idParam<P extends IdPrefix>(prefix: P, description: string) {
  return z
    .string()
    .transform((value, context) => {
      if (isId(prefix, value)) {
        return value;
      }
      context.issues.push({
        code: "custom",
        message: `Expected an ID starting with "${prefix}_".`,
        input: value,
      });
      return z.NEVER;
    })
    .meta({ description, example: `${prefix}_01JD8X3Z4N5P6Q7R8S9T0V1W2X` });
}

export const maxPageSize = 200;
export const defaultPageSize = 50;

/** `?limit=&cursor=` on every list route. The cursor is opaque to clients. */
export const paginationQuerySchema = z.strictObject({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(maxPageSize)
    .default(defaultPageSize),
  cursor: z
    .string()
    .min(1)
    .max(256)
    .optional()
    .meta({ description: "The `nextCursor` of the previous page." }),
});
export type PaginationQuery = z.output<typeof paginationQuerySchema>;

/** A page of `item`. `nextCursor` is `null` on the last page. */
export function listOf<T extends z.ZodType>(item: T) {
  return z.object({
    data: z.array(item),
    nextCursor: z.string().nullable(),
  });
}

/**
 * The codes a client can receive: everything except the 500s, which all go out as
 * `internal_error` (see `errorCodes` in @sendhook/core). Listing them makes the codes
 * part of the OpenAPI document.
 *
 * The first `filter` is always true. It narrows `Object.keys`' `string[]` to `ErrorCode`
 * without a type assertion.
 */
const apiErrorCodes = Object.keys(errorCodes)
  .filter((code): code is ErrorCode => Object.hasOwn(errorCodes, code))
  .filter((code) => errorCodes[code] !== 500 || code === "internal_error");

/** Every error response: `{ "error": { "code", "message", "details"? } }`. */
export const errorResponseSchema = z
  .object({
    error: z.object({
      code: z.enum(apiErrorCodes),
      message: z.string(),
      details: z.record(z.string(), z.unknown()).optional(),
    }),
  })
  .meta({ id: "Error" });
export type ErrorResponse = z.output<typeof errorResponseSchema>;
