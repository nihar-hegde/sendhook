import {
  bytesToBigInt,
  crockfordBase32Alphabet,
  encodeBigInt,
} from "./encoding.ts";
import { SendhookError } from "./errors.ts";
import { secureRandomBytes, type RandomBytes } from "./random.ts";

/** One prefix per resource (spec §4), plus `req` for request IDs in logs. */
export const idPrefixes = [
  "prj",
  "key",
  "ten",
  "evt",
  "ep",
  "msg",
  "del",
  "att",
  "ses",
  "req",
] as const;
export type IdPrefix = (typeof idPrefixes)[number];

declare const idBrand: unique symbol;

/**
 * An ID such as `ep_01JD8X3Z4N5P6Q7R8S9T0V1W2X`: a resource prefix and a ULID.
 *
 * The brand makes `Id<"ten">` and `Id<"ep">` different types, so passing a tenant ID
 * where an endpoint ID is expected fails to compile. The only ways to get one are
 * `newId()` and the `isId()` / `parseId()` checks, so every branded value really has the
 * right shape.
 */
export type Id<P extends IdPrefix> = string & { readonly [idBrand]: P };

export type ProjectId = Id<"prj">;
export type ApiKeyId = Id<"key">;
export type TenantId = Id<"ten">;
export type EventTypeId = Id<"evt">;
export type EndpointId = Id<"ep">;
export type MessageId = Id<"msg">;
export type DeliveryId = Id<"del">;
export type AttemptId = Id<"att">;
export type SessionId = Id<"ses">;
export type RequestId = Id<"req">;

export interface NewIdOptions {
  /** Creation time in Unix milliseconds. Defaults to the current time. */
  readonly now?: number;
  readonly random?: RandomBytes;
}

const ulidLength = 26;
const ulidRandomBytes = 10;
const maxUlidTimestamp = 2 ** 48 - 1;
// The first character can only be 0-7: a ULID is 128 bits in 26 base32 digits (130 bits).
const ulidPattern = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/;

/**
 * Creates a new ID. The ULID part is a 48-bit millisecond timestamp followed by 80
 * random bits, so IDs of one kind sort by creation time, to the millisecond: IDs made in
 * the same millisecond sort by their random bits. Lists use that for keyset pagination
 * on `id` alone. The order is total and stable, so paging never skips or repeats a row.
 */
export function newId<P extends IdPrefix>(
  prefix: P,
  options: NewIdOptions = {},
): Id<P> {
  const now = options.now ?? Date.now();
  if (!Number.isSafeInteger(now) || now < 0 || now > maxUlidTimestamp) {
    throw new SendhookError(
      "internal_error",
      "ID timestamp is outside the ULID range.",
    );
  }
  const entropy = (options.random ?? secureRandomBytes)(ulidRandomBytes);
  if (entropy.length !== ulidRandomBytes) {
    throw new SendhookError(
      "internal_error",
      `ID entropy must be ${ulidRandomBytes} bytes.`,
    );
  }
  const ulid = encodeBigInt(
    (BigInt(now) << 80n) | bytesToBigInt(entropy),
    crockfordBase32Alphabet,
    ulidLength,
  );
  const id = `${prefix}_${ulid}`;
  // Always true. The check narrows the string to Id<P> without a type assertion.
  if (!isId(prefix, id)) {
    throw new SendhookError(
      "internal_error",
      "Generated an ID with an invalid shape.",
    );
  }
  return id;
}

/** True if `value` is a well-formed ID with exactly this prefix. */
export function isId<P extends IdPrefix>(
  prefix: P,
  value: string,
): value is Id<P> {
  return (
    value.length === prefix.length + 1 + ulidLength &&
    value.startsWith(`${prefix}_`) &&
    ulidPattern.test(value.slice(prefix.length + 1))
  );
}

/** Returns `value` as a typed ID, or throws `invalid_id`. The input is never echoed back. */
export function parseId<P extends IdPrefix>(prefix: P, value: string): Id<P> {
  if (isId(prefix, value)) {
    return value;
  }
  throw new SendhookError(
    "invalid_id",
    `Expected an ID starting with "${prefix}_".`,
    {
      details: { expectedPrefix: prefix },
    },
  );
}
