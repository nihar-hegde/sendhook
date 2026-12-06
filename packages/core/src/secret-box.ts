import {
  createCipheriv,
  createDecipheriv,
  createSecretKey,
  type KeyObject,
} from "node:crypto";
import { SendhookError } from "./errors.ts";
import { secureRandomBytes, type RandomBytes } from "./random.ts";

export interface EncryptionKey {
  /** Short, non-secret name stored in each ciphertext, e.g. `2026-11`. */
  readonly id: string;
  /** 32 random bytes (AES-256). */
  readonly key: Uint8Array;
}

export interface SecretBoxOptions {
  readonly random?: RandomBytes;
}

const algorithm = "aes-256-gcm";
const formatVersion = "v1";
const keyLength = 32;
const ivLength = 12;
const tagLength = 16;
const keyIdPattern = /^[a-z0-9-]{1,32}$/;
const base64UrlPattern = /^[A-Za-z0-9_-]+$/;

/**
 * Encrypts secrets that must be readable again, such as endpoint signing secrets
 * (spec §4, ADR 0009).
 *
 * - AES-256-GCM with a fresh random 12-byte IV for every value. Reusing an IV under
 *   the same key would break GCM, so the IV is never derived or counted.
 * - The caller's context string (the row ID) is bound in as additional authenticated
 *   data, so a ciphertext copied into another row fails to decrypt.
 * - Ciphertext format: `v1.<keyId>.<base64url(iv ‖ ciphertext ‖ tag)>`. The key ID lets a
 *   key ring hold several keys: the first one encrypts, all of them decrypt, so keys
 *   can be rotated without downtime.
 */
export class SecretBox {
  readonly #activeKeyId: string;
  readonly #activeKey: KeyObject;
  readonly #keys: ReadonlyMap<string, KeyObject>;
  readonly #random: RandomBytes;

  private constructor(
    activeKeyId: string,
    activeKey: KeyObject,
    keys: ReadonlyMap<string, KeyObject>,
    random: RandomBytes,
  ) {
    this.#activeKeyId = activeKeyId;
    this.#activeKey = activeKey;
    this.#keys = keys;
    this.#random = random;
  }

  /**
   * Builds a key ring. The first key encrypts new values. Error messages may name key
   * IDs, which aren't secret, but never key material.
   */
  static create(
    keys: readonly EncryptionKey[],
    options: SecretBoxOptions = {},
  ): SecretBox {
    const [first] = keys;
    if (first === undefined) {
      throw invalidKeys("At least one encryption key is required.");
    }
    const byId = new Map<string, KeyObject>();
    for (const { id, key } of keys) {
      if (!keyIdPattern.test(id)) {
        throw invalidKeys(
          `Encryption key ID "${id}" must match ${keyIdPattern.source}.`,
        );
      }
      if (key.length !== keyLength) {
        throw invalidKeys(
          `Encryption key "${id}" must be exactly ${keyLength} bytes.`,
        );
      }
      if (byId.has(id)) {
        throw invalidKeys(`Encryption key ID "${id}" is listed twice.`);
      }
      byId.set(id, createSecretKey(key));
    }
    const activeKey = byId.get(first.id);
    if (activeKey === undefined) {
      throw new SendhookError(
        "internal_error",
        "The active encryption key is missing.",
      );
    }
    return new SecretBox(
      first.id,
      activeKey,
      byId,
      options.random ?? secureRandomBytes,
    );
  }

  get activeKeyId(): string {
    return this.#activeKeyId;
  }

  encrypt(plaintext: string, context: string): string {
    const iv = this.#random(ivLength);
    if (iv.length !== ivLength) {
      throw new SendhookError(
        "internal_error",
        `The IV must be ${ivLength} bytes.`,
      );
    }
    const cipher = createCipheriv(algorithm, this.#activeKey, iv, {
      authTagLength: tagLength,
    });
    cipher.setAAD(Buffer.from(context, "utf8"));
    const body = Buffer.concat([
      cipher.update(plaintext, "utf8"),
      cipher.final(),
    ]);
    const payload = Buffer.concat([iv, body, cipher.getAuthTag()]).toString(
      "base64url",
    );
    return `${formatVersion}.${this.#activeKeyId}.${payload}`;
  }

  /**
   * Decrypts a value produced by `encrypt` with the same `context`. Every failure
   * (wrong context, tampering, a malformed value) is the same `decryption_failed`, so
   * the error doesn't reveal which check failed. The one exception is an unknown key ID,
   * which is an operator configuration problem and is named so it can be fixed.
   */
  decrypt(ciphertext: string, context: string): string {
    const [version, keyId, payload, ...extra] = ciphertext.split(".");
    if (
      version !== formatVersion ||
      keyId === undefined ||
      payload === undefined ||
      extra.length > 0 ||
      !base64UrlPattern.test(payload)
    ) {
      throw decryptionFailed();
    }
    const key = this.#keys.get(keyId);
    if (key === undefined) {
      throw new SendhookError(
        "encryption_key_not_found",
        `No encryption key with ID "${keyId}" is configured.`,
        { details: { keyId } },
      );
    }
    const bytes = Buffer.from(payload, "base64url");
    if (bytes.length < ivLength + tagLength) {
      throw decryptionFailed();
    }
    try {
      const decipher = createDecipheriv(
        algorithm,
        key,
        bytes.subarray(0, ivLength),
        {
          authTagLength: tagLength,
        },
      );
      decipher.setAAD(Buffer.from(context, "utf8"));
      decipher.setAuthTag(bytes.subarray(bytes.length - tagLength));
      const body = bytes.subarray(ivLength, bytes.length - tagLength);
      return Buffer.concat([decipher.update(body), decipher.final()]).toString(
        "utf8",
      );
    } catch (error) {
      throw decryptionFailed(error);
    }
  }
}

function invalidKeys(message: string): SendhookError {
  return new SendhookError("encryption_keys_invalid", message);
}

function decryptionFailed(cause?: unknown): SendhookError {
  return new SendhookError(
    "decryption_failed",
    "The value could not be decrypted.",
    { cause },
  );
}
