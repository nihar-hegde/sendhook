import { SendhookError } from "./errors.ts";

/** Digits, then upper case, then lower case: the ASCII order, so encoded values sort numerically. */
export const base62Alphabet =
  "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

/**
 * Crockford's base32 (used by ULIDs): no I, L, O or U, so IDs can't be misread or
 * spell words. Its characters are in ASCII order, so encoded values sort numerically.
 */
export const crockfordBase32Alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** Reads bytes as one big-endian unsigned integer. */
export function bytesToBigInt(bytes: Uint8Array): bigint {
  let value = 0n;
  for (const byte of bytes) {
    value = (value << 8n) | BigInt(byte);
  }
  return value;
}

/**
 * Writes a non-negative integer in the given alphabet, left-padded with the alphabet's
 * zero digit to exactly `width` characters. Fixed width keeps tokens a constant length
 * and keeps string order equal to numeric order.
 */
export function encodeBigInt(
  value: bigint,
  alphabet: string,
  width: number,
): string {
  if (value < 0n) {
    throw new SendhookError(
      "internal_error",
      "Only non-negative integers can be encoded.",
    );
  }
  const base = BigInt(alphabet.length);
  let digits = "";
  let rest = value;
  while (rest > 0n) {
    digits = alphabet.charAt(Number(rest % base)) + digits;
    rest /= base;
  }
  if (digits.length > width) {
    throw new SendhookError(
      "internal_error",
      `Value needs more than ${width} digits.`,
    );
  }
  return digits.padStart(width, alphabet.charAt(0));
}
