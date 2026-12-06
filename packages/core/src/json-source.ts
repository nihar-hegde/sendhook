import { SendhookError } from "./errors.ts";

// TypeScript's `es2024` lib has no types for JSON source access, so this describes the
// part we use.
interface JsonWithSourceAccess {
  parse(
    text: string,
    reviver: (
      key: string,
      value: unknown,
      context: { readonly source?: string },
    ) => unknown,
  ): unknown;
  rawJSON(text: string): unknown;
}

function hasSourceAccess(json: object): json is JsonWithSourceAccess {
  return "rawJSON" in json && typeof json.rawJSON === "function";
}

/** Parses JSON text like `JSON.parse`, but keeps every number exactly as it was written. */
export function parseJsonKeepingNumbers(text: string): unknown {
  // Failing loudly beats silently rounding a customer's number on an old runtime.
  if (!hasSourceAccess(JSON)) {
    throw new SendhookError(
      "internal_error",
      "This runtime has no JSON source access (Node 22.12 or newer is required).",
    );
  }
  const json: JsonWithSourceAccess = JSON;
  try {
    return json.parse(text, (_key, value, context) =>
      // `JSON.rawJSON` makes a value that `JSON.stringify` writes back verbatim.
      typeof value === "number" && context.source !== undefined
        ? json.rawJSON(context.source)
        : value,
    );
  } catch (cause) {
    if (cause instanceof SyntaxError) {
      throw new SendhookError(
        "invalid_json",
        "The request body isn't valid JSON.",
        { cause },
      );
    }
    throw cause;
  }
}
