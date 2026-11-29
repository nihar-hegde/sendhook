import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { SendhookError } from "./errors.ts";
import { SecretBox, type EncryptionKey } from "./secret-box.ts";

const oldKey: EncryptionKey = {
  id: "2026-01",
  key: new Uint8Array(32).fill(1),
};
const newKey: EncryptionKey = {
  id: "2026-11",
  key: new Uint8Array(32).fill(2),
};
// `grapheme` strings are valid Unicode. Lone surrogates can't round-trip through UTF-8,
// and secrets are never built from them.
const text = fc.string({ unit: "grapheme" });

describe("SecretBox", () => {
  it("decrypts what it encrypted, for any text and context", () => {
    const box = SecretBox.create([newKey]);
    fc.assert(
      fc.property(text, text, (plaintext, context) => {
        expect(box.decrypt(box.encrypt(plaintext, context), context)).toBe(
          plaintext,
        );
      }),
    );
  });

  it("never produces the same ciphertext twice, because every value gets a fresh IV", () => {
    const box = SecretBox.create([newKey]);
    const ciphertexts = new Set(
      Array.from({ length: 100 }, () => box.encrypt("secret", "ep_1")),
    );

    expect(ciphertexts.size).toBe(100);
  });

  it("rejects a ciphertext with any byte changed", () => {
    const box = SecretBox.create([newKey]);
    const ciphertext = box.encrypt("whsec_c2VjcmV0", "ep_1");
    const [version, keyId, payload = ""] = ciphertext.split(".");
    const bytes = Buffer.from(payload, "base64url");
    fc.assert(
      fc.property(
        fc.nat({ max: bytes.length - 1 }),
        fc.integer({ min: 1, max: 255 }),
        (index, flip) => {
          const tampered = Buffer.from(bytes);
          tampered.writeUInt8((tampered.readUInt8(index) ^ flip) & 0xff, index);

          const error = catchError(() =>
            box.decrypt(
              `${version}.${keyId}.${tampered.toString("base64url")}`,
              "ep_1",
            ),
          );
          expect(error).toMatchObject({ code: "decryption_failed" });
        },
      ),
    );
  });

  it("rejects a ciphertext moved to another row", () => {
    const box = SecretBox.create([newKey]);
    const ciphertext = box.encrypt("whsec_c2VjcmV0", "ep_1");

    expect(catchError(() => box.decrypt(ciphertext, "ep_2"))).toMatchObject({
      code: "decryption_failed",
    });
  });

  it("keeps decrypting old values after a new key is put first, and encrypts with the new key", () => {
    const before = SecretBox.create([oldKey]);
    const ciphertext = before.encrypt("whsec_c2VjcmV0", "ep_1");
    const after = SecretBox.create([newKey, oldKey]);

    expect(after.decrypt(ciphertext, "ep_1")).toBe("whsec_c2VjcmV0");
    expect(after.encrypt("x", "ep_1").startsWith("v1.2026-11.")).toBe(true);
  });

  it("names a missing key ID so the operator can fix their configuration", () => {
    const ciphertext = SecretBox.create([oldKey]).encrypt("x", "ep_1");

    expect(
      catchError(() => SecretBox.create([newKey]).decrypt(ciphertext, "ep_1")),
    ).toMatchObject({
      code: "encryption_key_not_found",
      details: { keyId: "2026-01" },
    });
  });

  it.each([
    ["an empty string", ""],
    ["no key ID or payload", "v1"],
    ["an unknown format version", "v2.2026-11.AAAA"],
    ["an empty payload", "v1.2026-11."],
    ["non-base64url characters", "v1.2026-11.!!!!"],
    ["a payload shorter than IV + tag", "v1.2026-11.AAAAAAAAAAAAAAAA"],
    ["extra segments", "v1.2026-11.AAAA.AAAA"],
  ])("rejects %s as decryption_failed", (_case, ciphertext) => {
    const box = SecretBox.create([newKey]);

    expect(catchError(() => box.decrypt(ciphertext, "ep_1"))).toMatchObject({
      code: "decryption_failed",
    });
  });

  it.each<[string, EncryptionKey[]]>([
    ["no keys", []],
    ["an upper-case key ID", [{ id: "Prod", key: newKey.key }]],
    [
      "a key ID with a dot (it would break the format)",
      [{ id: "2026.11", key: newKey.key }],
    ],
    ["a 31-byte key", [{ id: "short", key: new Uint8Array(31) }]],
    ["a duplicate key ID", [newKey, { ...oldKey, id: newKey.id }]],
  ])("refuses a key ring with %s", (_case, keys) => {
    const error = catchError(() => SecretBox.create(keys));

    expect(error).toBeInstanceOf(SendhookError);
    expect(error).toMatchObject({ code: "encryption_keys_invalid" });
  });
});

function catchError(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  throw new Error("Expected the function to throw.");
}
