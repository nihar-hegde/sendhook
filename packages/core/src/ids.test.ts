import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { SendhookError } from "./errors.ts";
import { idPrefixes, isId, newId, parseId } from "./ids.ts";

const prefix = fc.constantFrom(...idPrefixes);
const timestamp = fc.integer({ min: 0, max: 2 ** 48 - 1 });
const entropy = fc.uint8Array({ minLength: 10, maxLength: 10 });

describe("ids", () => {
  it("creates IDs that parse back with their own prefix and no other", () => {
    fc.assert(
      fc.property(prefix, timestamp, entropy, (own, now, bytes) => {
        const id = newId(own, { now, random: () => bytes });

        expect(parseId(own, id)).toBe(id);
        expect(
          idPrefixes.filter((other) => other !== own && isId(other, id)),
        ).toEqual([]);
      }),
    );
  });

  it("orders IDs of one kind by creation time", () => {
    fc.assert(
      fc.property(timestamp, timestamp, entropy, entropy, (t1, t2, b1, b2) => {
        fc.pre(t1 !== t2);
        const first = newId("msg", { now: t1, random: () => b1 });
        const second = newId("msg", { now: t2, random: () => b2 });

        expect(first < second).toBe(t1 < t2);
      }),
    );
  });

  it.each([
    ["the wrong prefix", "ten_01JD8X3Z4N5P6Q7R8S9T0V1W2X"],
    ["no prefix", "01JD8X3Z4N5P6Q7R8S9T0V1W2X"],
    ["a lowercase ULID", "ep_01jd8x3z4n5p6q7r8s9t0v1w2x"],
    [
      "letters Crockford excludes (I, L, O, U)",
      "ep_01JD8X3Z4N5P6Q7R8S9T0V1WIL",
    ],
    ["a ULID that is too short", "ep_01JD8X3Z4N5P6Q7R8S9T0V1W2"],
    ["a ULID that is too long", "ep_01JD8X3Z4N5P6Q7R8S9T0V1W2XY"],
    ["a timestamp beyond 48 bits", "ep_81JD8X3Z4N5P6Q7R8S9T0V1W2X"],
    ["an empty string", ""],
  ])("rejects %s without echoing the input", (_case, value) => {
    const error = catchError(() => parseId("ep", value));

    expect(error).toBeInstanceOf(SendhookError);
    // An exact, fixed message proves the input isn't echoed back.
    expect(error).toMatchObject({
      code: "invalid_id",
      message: 'Expected an ID starting with "ep_".',
      details: { expectedPrefix: "ep" },
    });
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
