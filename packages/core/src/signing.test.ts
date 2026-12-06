import { describe, expect, it } from "vitest";
import { signWebhook } from "./signing.ts";

// Known-answer vector for Standard Webhooks v1. Its secret is the one the official
// library's own tests use; the end-to-end test verifies our signatures with that library.
const secret = "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw";
const id = "msg_p5jXN8AQM9LWM0D4loKWxJek";
const body = '{"test": 2432232314}';
const seconds = 1614265330;

describe("signWebhook", () => {
  it("produces the Standard Webhooks v1 headers", () => {
    expect(signWebhook({ id, body, secret, now: seconds * 1000 })).toEqual({
      "webhook-id": id,
      "webhook-timestamp": "1614265330",
      "webhook-signature": "v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=",
    });
  });

  it("sends the timestamp in whole seconds, rounded down", () => {
    const headers = signWebhook({ id, body, secret, now: 1614265330999 });

    expect(headers["webhook-timestamp"]).toBe("1614265330");
  });

  it.each([
    ["has no whsec_ prefix", "MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw"],
    ["has invalid base64", "whsec_!!!not-base64!!!"],
    // Node's base64 decoder skips the stray character and still yields 24 bytes.
    ["has a stray character after a valid key", `${secret}!`],
    ["has no key", "whsec_"],
    [
      "has a key of only 8 bytes",
      `whsec_${Buffer.alloc(8, 1).toString("base64")}`,
    ],
  ])("refuses a secret that %s without echoing it", (_why, bad) => {
    const error = catchError(() => signWebhook({ id, body, secret: bad }));

    expect(error).toMatchObject({
      code: "internal_error",
      message: "The endpoint signing secret is malformed.",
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
