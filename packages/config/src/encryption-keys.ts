import { isSendhookError, SecretBox, type EncryptionKey } from "@sendhook/core";

const expectedShape = '"<keyId>:<base64 of 32 bytes>", comma-separated';

/**
 * Parses `SENDHOOK_ENCRYPTION_KEYS` (spec §10, ADR 0009) into a `SecretBox`. The first
 * key encrypts and every key decrypts.
 *
 * Returns the box, or a problem description. A problem may name key IDs, which aren't
 * secret, but never contains key material or the raw value.
 */
export function parseEncryptionKeys(
  value: string,
): { readonly box: SecretBox } | { readonly problem: string } {
  const keys: EncryptionKey[] = [];
  const entries = value.split(",");
  for (const [index, entry] of entries.entries()) {
    const separator = entry.indexOf(":");
    if (separator <= 0) {
      return { problem: `entry ${index + 1} must look like ${expectedShape}` };
    }
    const encoded = entry.slice(separator + 1);
    const key = Buffer.from(encoded, "base64");
    // Node's base64 decoder skips invalid characters silently. A round trip catches them.
    if (encoded === "" || key.toString("base64") !== encoded) {
      return { problem: `entry ${index + 1} must look like ${expectedShape}` };
    }
    keys.push({ id: entry.slice(0, separator), key });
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
