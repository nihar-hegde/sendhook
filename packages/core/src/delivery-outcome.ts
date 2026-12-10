import { assertNever } from "./assert-never.ts";
import type { AttemptErrorCode, DeliveryStatus } from "./domain.ts";

/** What one try produced: the response's status, or why no response came back. */
export type AttemptResult =
  | { readonly kind: "response"; readonly status: number }
  | { readonly kind: "error"; readonly code: AttemptErrorCode };

/**
 * What one try produced, in full: the receiver's answer (body already cut to what is
 * stored, see `toStoredResponseBody`), or why no answer came back. The sender returns it
 * and the record step stores it. It is an `AttemptResult`, so it can be classified as is.
 */
export type AttemptOutcome =
  | {
      readonly kind: "response";
      readonly status: number;
      readonly headers: Readonly<Record<string, string>>;
      readonly body: string;
    }
  | {
      readonly kind: "error";
      readonly code: AttemptErrorCode;
      /** A fixed sentence and an error code: never a hostname, an address or raw text. */
      readonly message: string;
    };

/**
 * The delivery's status after a try (spec §8, "Classify").
 * `attemptsLeft` is how many more tries the delivery may make after this one.
 */
export function nextDeliveryStatus(
  result: AttemptResult,
  attemptsLeft: number,
): DeliveryStatus {
  switch (result.kind) {
    case "response":
      return statusAfterResponse(result.status, attemptsLeft);
    case "error":
      return statusAfterError(result.code, attemptsLeft);
    default:
      return assertNever(result);
  }
}

function statusAfterResponse(
  status: number,
  attemptsLeft: number,
): DeliveryStatus {
  if (status >= 200 && status <= 299) {
    return "succeeded";
  }
  // 410 Gone: the receiver says the URL is gone for good.
  if (status === 410) {
    return "failed";
  }
  return retryOrDead(attemptsLeft);
}

function statusAfterError(
  code: AttemptErrorCode,
  attemptsLeft: number,
): DeliveryStatus {
  switch (code) {
    case "ssrf_blocked":
      // Nothing was sent, and retrying can't change where the name resolves to.
      return "failed";
    case "timeout":
    case "dns_error":
    case "tls_error":
    case "connection_error":
      return retryOrDead(attemptsLeft);
    default:
      return assertNever(code);
  }
}

function retryOrDead(attemptsLeft: number): DeliveryStatus {
  return attemptsLeft > 0 ? "pending" : "dead";
}
