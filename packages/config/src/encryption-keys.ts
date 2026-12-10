import { isSendhookError, SecretBox, type EncryptionKey } from "@sendhook/core";

const expectedShape = '"<keyId>:<base64 of 32 bytes>", comma-separated';

/** A key as an operator writes it: its ID and the base64 of its 32 bytes. */
interface EncodedKey {
  readonly id: string;
  readonly key: string;
}

type KeyRing = { readonly box: SecretBox } | { readonly problem: string };

/**
 * Parses `SENDHOOK_ENCRYPTION_KEYS` (spec §10, ADR 0009) into a `SecretBox`. The first
 * key encrypts and every key decrypts.
 *
 * Returns the box, or a problem description. A problem may name key IDs, which aren't
 * secret, but never contains key material or the raw value.
 */
export function parseEncryptionKeys(value: string): KeyRing {
  const keys: EncodedKey[] = [];
  const entries = value.split(",");
  for (const [index, entry] of entries.entries()) {
    const separator = entry.indexOf(":");
    if (separator <= 0) {
      return { problem: `entry ${index + 1} must look like ${expectedShape}` };
    }
    keys.push({
      id: entry.slice(0, separator),
      key: entry.slice(separator + 1),
    });
  }
  return toKeyRing(
    keys,
    (position) => `entry ${position} must look like ${expectedShape}`,
  );
}

/** The library's `encryptionKeys` option: the same rules as the env var, as a list. */
export function parseEncryptionKeyList(keys: readonly EncodedKey[]): KeyRing {
  return toKeyRing(
    keys,
    (position) => `key ${position} must be base64 (standard alphabet, padded)`,
  );
}

function toKeyRing(
  encoded: readonly EncodedKey[],
  notBase64: (position: number) => string,
): KeyRing {
  const keys: EncryptionKey[] = [];
  for (const [index, { id, key: text }] of encoded.entries()) {
    const key = Buffer.from(text, "base64");
    // Node's base64 decoder skips invalid characters silently. A round trip catches them.
    if (text === "" || key.toString("base64") !== text) {
      return { problem: notBase64(index + 1) };
    }
    keys.push({ id, key });
  }
  try {
    return { box: SecretBox.create(keys) };
  } catch (error) {
    if (isSendhookError(error) && error.code === "encryption_keys_invalid") {
      return { problem: error.message };
    }
    throw error;
  }
}
