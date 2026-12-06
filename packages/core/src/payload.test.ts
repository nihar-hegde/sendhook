import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  buildWebhookBody,
  serializePayload,
  serializeRequestPayload,
} from "./payload.ts";

const cyclic: Record<string, unknown> = {};
cyclic["self"] = cyclic;

describe("serializeRequestPayload", () => {
  it.each([
    [
      "a number above 2^53",
      '{"tenantId":"t","payload":9007199254740993}',
      "9007199254740993",
    ],
    ["a trailing zero", '{"tenantId":"t","payload":1.0}', "1.0"],
    ["an exponent", '{"tenantId":"t","payload":1e2}', "1e2"],
    ["negative zero", '{"tenantId":"t","payload":-0}', "-0"],
    [
      "a number nested in an array in an object",
      '{"tenantId":"t","payload":{"ids":[9007199254740993,1.50]}}',
      '{"ids":[9007199254740993,1.50]}',
    ],
    [
      "a string that looks like a number",
      '{"tenantId":"t","payload":"1.0"}',
      '"1.0"',
    ],
  ])("keeps %s as written", (_what, rawBody, expected) => {
    expect(serializeRequestPayload(rawBody)).toBe(expected);
  });

  it("returns any JSON number literal exactly as written", () => {
    const literal = fc.stringMatching(
      /^-?(0|[1-9][0-9]{0,30})(\.[0-9]{1,20})?([eE][+-]?[0-9]{1,3})?$/,
    );

    fc.assert(
      fc.property(literal, (number) => {
        expect(serializeRequestPayload(`{"payload":${number}}`)).toBe(number);
      }),
    );
  });

  it("returns a payload that reads back as the same JSON value", () => {
    fc.assert(
      fc.property(fc.jsonValue(), (value) => {
        const text = serializeRequestPayload(
          JSON.stringify({ payload: value }),
        );

        expect(JSON.parse(text)).toEqual(JSON.parse(JSON.stringify(value)));
      }),
    );
  });

  it.each([
    ["has no payload", '{"tenantId":"t"}'],
    ["is an array", "[1,2]"],
  ])("refuses a body that %s", (_why, rawBody) => {
    expect(catchError(() => serializeRequestPayload(rawBody))).toMatchObject({
      code: "validation_failed",
    });
  });

  it("refuses text that isn't JSON", () => {
    expect(catchError(() => serializeRequestPayload("{nope"))).toMatchObject({
      code: "invalid_json",
    });
  });
});

describe("serializePayload", () => {
  it("writes an ordinary object as JSON.stringify does", () => {
    expect(serializePayload({ a: 1, b: ["x", null] })).toBe(
      '{"a":1,"b":["x",null]}',
    );
  });

  it.each([
    ["a BigInt", 1n],
    ["a cycle", cyclic],
    ["a top-level undefined", undefined],
    ["a function", () => 1],
  ])("refuses %s", (_what, value) => {
    expect(catchError(() => serializePayload(value))).toMatchObject({
      code: "validation_failed",
    });
  });

  it("keeps the underlying error as the cause", () => {
    expect(catchError(() => serializePayload(1n))).toHaveProperty(
      "cause",
      expect.any(TypeError),
    );
  });
});

describe("buildWebhookBody", () => {
  const timestamp = new Date("2026-12-06T10:00:00.000Z");

  it("puts the stored payload text into the body untouched", () => {
    const body = buildWebhookBody({
      eventType: "invoice.paid",
      timestamp,
      payload: '{"id": 9007199254740993}',
    });

    expect(body).toBe(
      '{"type":"invoice.paid","timestamp":"2026-12-06T10:00:00.000Z","data":{"id": 9007199254740993}}',
    );
    expect(Object.keys(parseObject(body))).toEqual([
      "type",
      "timestamp",
      "data",
    ]);
  });

  it("escapes an event type that contains a quote", () => {
    const body = buildWebhookBody({
      eventType: 'a"b',
      timestamp,
      payload: "1",
    });

    expect(parseObject(body)).toMatchObject({ type: 'a"b' });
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

function parseObject(text: string): object {
  const parsed: unknown = JSON.parse(text);
  if (typeof parsed !== "object" || parsed === null) {
    throw new Error("Expected a JSON object.");
  }
  return parsed;
}
