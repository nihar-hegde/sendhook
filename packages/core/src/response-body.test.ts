import { describe, expect, it } from "vitest";
import { maxResponseBodyBytes, toStoredResponseBody } from "./response-body.ts";

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);
const byteLength = (text: string): number => encode(text).length;

describe("toStoredResponseBody", () => {
  it.each<[string, Uint8Array, string]>([
    ["an empty body stays empty", new Uint8Array(), ""],
    ["short ASCII is unchanged", encode("hello"), "hello"],
    [
      "multi-byte text under the limit is unchanged",
      encode("héllo wörld ✓ 日本語 😀"),
      "héllo wörld ✓ 日本語 😀",
    ],
    [
      "5000 ASCII bytes are cut to 4096",
      encode("a".repeat(5000)),
      "a".repeat(maxResponseBodyBytes),
    ],
    [
      "a 4-byte character straddling the limit is dropped whole",
      encode("a".repeat(maxResponseBodyBytes - 2) + "😀"),
      "a".repeat(maxResponseBodyBytes - 2),
    ],
    [
      // Each invalid byte decodes to a 3-byte U+FFFD, so only 1365 of them fit.
      "invalid bytes that grow when decoded still fit in 4096 bytes",
      new Uint8Array(maxResponseBodyBytes).fill(0xff),
      "\uFFFD".repeat(Math.floor(maxResponseBodyBytes / 3)),
    ],
    ["NUL bytes are removed", Uint8Array.from([0x61, 0x00, 0x62, 0x00]), "ab"],
  ])("%s", (_name, bytes, expected) => {
    const stored = toStoredResponseBody(bytes);

    expect(stored).toBe(expected);
    expect(byteLength(stored)).toBeLessThanOrEqual(maxResponseBodyBytes);
  });
});
