import { createHash } from "node:crypto";
import { crc32 } from "node:zlib";
import { base62Alphabet, bytesToBigInt, encodeBigInt } from "./encoding.ts";
import { SendhookError } from "./errors.ts";
import { secureRandomBytes, type RandomBytes } from "./random.ts";

export interface TokenOptions {
  readonly random?: RandomBytes;
}

// API key: `shk_` + 32 random bytes in base62 (43 chars) + a base62 CRC32 of that body
// (6 chars). The distinctive prefix lets secret scanners spot leaked keys. The checksum
// rejects typos and random strings before any database lookup (the GitHub token design).
const apiKeyPrefix = "shk_";
const apiKeyEntropyBytes = 32;
const apiKeyBodyLength = 43;
const apiKeyChecksumLength = 6;
const apiKeyPattern = /^shk_[0-9A-Za-z]{49}$/;
const apiKeyDisplayLength = 12;

export function generateApiKey(options: TokenOptions = {}): string {
  const entropy = (options.random ?? secureRandomBytes)(apiKeyEntropyBytes);
  const body = encodeBigInt(
    bytesToBigInt(entropy),
    base62Alphabet,
    apiKeyBodyLength,
  );
  return `${apiKeyPrefix}${body}${apiKeyChecksum(body)}`;
}

/**
 * True if `value` has the API key shape and a matching checksum. This is a cheap
 * pre-filter, not authentication: a well-formed key still has to exist and be active.
 */
export function isWellFormedApiKey(value: string): boolean {
  if (!apiKeyPattern.test(value)) {
    return false;
  }
  const bodyEnd = apiKeyPrefix.length + apiKeyBodyLength;
  return (
    apiKeyChecksum(value.slice(apiKeyPrefix.length, bodyEnd)) ===
    value.slice(bodyEnd)
  );
}

/** The non-secret start of a key (`shk_` + 8 chars), stored so people can tell keys apart. */
export function apiKeyDisplayPrefix(apiKey: string): string {
  return apiKey.slice(0, apiKeyDisplayLength);
}

/**
 * SHA-256 of a high-entropy token, in hex. API keys and session tokens are stored only
 * as this hash. A slow password hash isn't needed: 256 random bits can't be guessed, and
 * a fast hash lets the database look keys up by an indexed column.
 */
export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

// Endpoint signing secret, in the Standard Webhooks format: `whsec_` + base64 of the key bytes.
const endpointSecretPrefix = "whsec_";
const endpointSecretBytes = 24;

export function generateEndpointSecret(options: TokenOptions = {}): string {
  const key = (options.random ?? secureRandomBytes)(endpointSecretBytes);
  return `${endpointSecretPrefix}${Buffer.from(key).toString("base64")}`;
}

/**
 * The HMAC key bytes inside an endpoint secret. Only `generateEndpointSecret` writes
 * these, so anything that doesn't parse is corrupt data. It is refused rather than used:
 * signing with a short or empty key would make signatures forgeable. The message never
 * contains the secret.
 */
export function endpointSecretKey(secret: string): Uint8Array {
  const encoded = secret.slice(endpointSecretPrefix.length);
  const key = Buffer.from(encoded, "base64");
  // Node's decoder silently skips bad characters, so require a lossless round trip.
  const isCanonical = key.toString("base64") === encoded;
  if (
    !secret.startsWith(endpointSecretPrefix) ||
    !isCanonical ||
    key.length < endpointSecretBytes
  ) {
    throw new SendhookError(
      "internal_error",
      "The endpoint signing secret is malformed.",
    );
  }
  return key;
}

function apiKeyChecksum(body: string): string {
  return encodeBigInt(
    BigInt(crc32(body)),
    base62Alphabet,
    apiKeyChecksumLength,
  );
}
