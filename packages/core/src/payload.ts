import { validationFailed } from "./errors.ts";
import { parseJsonKeepingNumbers } from "./json-source.ts";

const unrepresentable = [
  {
    path: ["payload"],
    message: "The payload must be a value JSON can represent.",
  },
] as const;

/**
 * Library path: turns the caller's value into the JSON text that is stored and delivered
 * (ADR 0013).
 */
export function serializePayload(payload: unknown): string {
  const text = stringify(payload);
  // `JSON.stringify` returns `undefined` for a top-level undefined, function or symbol.
  if (text === undefined) {
    throw validationFailed(unrepresentable);
  }
  return text;
}

function stringify(payload: unknown): string | undefined {
  try {
    return JSON.stringify(payload);
  } catch (cause) {
    // A BigInt, a cycle or a throwing `toJSON`.
    throw validationFailed(unrepresentable, cause);
  }
}

/**
 * REST path: takes the raw `POST /v1/events` body and returns its `payload` member as JSON
 * text, with every number spelled as the operator sent it (ADR 0013).
 */
export function serializeRequestPayload(rawBody: string): string {
  const body = parseJsonKeepingNumbers(rawBody);
  const member =
    typeof body === "object" && body !== null && "payload" in body
      ? body.payload
      : undefined;
  return serializePayload(member);
}

export interface WebhookBodyInput {
  readonly eventType: string;
  /** When the event was accepted (`messages.created_at`). */
  readonly timestamp: Date;
  /** The stored payload text (`messages.payload`). */
  readonly payload: string;
}

/**
 * The request body a receiver gets (spec §7). The payload text is spliced in as is and
 * never parsed, so the body is byte-identical on every retry and the operator's numbers
 * are untouched.
 */
export function buildWebhookBody(input: WebhookBodyInput): string {
  const type = JSON.stringify(input.eventType);
  const timestamp = JSON.stringify(input.timestamp.toISOString());
  return `{"type":${type},"timestamp":${timestamp},"data":${input.payload}}`;
}
