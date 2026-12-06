import { inspect } from "node:util";
import { describe, expect, it } from "vitest";
import { Redacted } from "./redacted.ts";

describe("Redacted", () => {
  const secret = new Redacted("hunter2");

  it.each([
    ["String()", String(secret)],
    [
      "a template literal",
      // The point of the row: a template literal must not reach the value.
      // oxlint-disable-next-line typescript/restrict-template-expressions
      `${secret}`,
    ],
    ["JSON.stringify", JSON.stringify({ secret })],
    ["util.inspect", inspect(secret)],
  ])("never prints the value through %s", (_way, printed) => {
    expect(printed).not.toContain("hunter2");
    expect(printed).toContain("[redacted]");
  });
});
