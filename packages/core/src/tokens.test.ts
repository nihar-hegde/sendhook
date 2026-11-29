import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { base62Alphabet } from "./encoding.ts";
import {
  generateApiKey,
  generateEndpointSecret,
  isWellFormedApiKey,
} from "./tokens.ts";

const keyEntropy = fc.uint8Array({ minLength: 32, maxLength: 32 });

describe("API keys", () => {
  it("generates keys that pass the format and checksum check", () => {
    fc.assert(
      fc.property(keyEntropy, (bytes) => {
        const key = generateApiKey({ random: () => bytes });

        expect(key).toMatch(/^shk_[0-9A-Za-z]{49}$/);
        expect(isWellFormedApiKey(key)).toBe(true);
      }),
    );
  });

  it("rejects a key with any single character changed", () => {
    fc.assert(
      fc.property(
        keyEntropy,
        fc.nat(),
        fc.constantFrom(...base62Alphabet.split("")),
        (bytes, position, replacement) => {
          const key = generateApiKey({ random: () => bytes });
          // Change one character after the `shk_` prefix to a different base62 character,
          // so the shape stays valid and only the checksum can catch it.
          const index = 4 + (position % (key.length - 4));
          fc.pre(key.charAt(index) !== replacement);
          const tampered =
            key.slice(0, index) + replacement + key.slice(index + 1);

          expect(isWellFormedApiKey(tampered)).toBe(false);
        },
      ),
    );
  });

  it.each([
    ["an empty string", ""],
    // Built at runtime: a Stripe-shaped literal in the repo would trip secret scanners.
    ["another vendor's prefix", `sk_live_${"a".repeat(49)}`],
    ["a key that is too short", "shk_abc123"],
    ["a non-base62 character", `shk_${"A".repeat(48)}-`],
    ["surrounding whitespace", ` ${generateApiKey()} `],
  ])("rejects %s", (_case, value) => {
    expect(isWellFormedApiKey(value)).toBe(false);
  });
});

describe("endpoint secrets", () => {
  it("uses the Standard Webhooks format: whsec_ + base64 of 24 random bytes", () => {
    fc.assert(
      fc.property(fc.uint8Array({ minLength: 24, maxLength: 24 }), (bytes) => {
        const secret = generateEndpointSecret({ random: () => bytes });

        expect(secret.startsWith("whsec_")).toBe(true);
        expect(Buffer.from(secret.slice("whsec_".length), "base64")).toEqual(
          Buffer.from(bytes),
        );
      }),
    );
  });
});
