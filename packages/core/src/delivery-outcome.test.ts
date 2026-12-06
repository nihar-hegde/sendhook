import { describe, expect, it } from "vitest";
import type { AttemptErrorCode, DeliveryStatus } from "./domain.ts";
import { nextDeliveryStatus, type AttemptResult } from "./delivery-outcome.ts";

type Row = [string, number, DeliveryStatus, AttemptResult];

const response = (status: number): AttemptResult => ({
  kind: "response",
  status,
});
const failure = (code: AttemptErrorCode): AttemptResult => ({
  kind: "error",
  code,
});

const label = (result: AttemptResult): string =>
  result.kind === "response"
    ? `status ${result.status}`
    : `error ${result.code}`;

/** Two rows per result: one with tries left, one with none. */
const rows = (
  results: readonly AttemptResult[],
  withTriesLeft: DeliveryStatus,
  withNoneLeft: DeliveryStatus,
): Row[] =>
  results.flatMap((result): Row[] => [
    [label(result), 3, withTriesLeft, result],
    [label(result), 0, withNoneLeft, result],
  ]);

const otherStatuses = [199, 300, 302, 400, 404, 429, 500, 503];
const networkErrors = [
  "timeout",
  "dns_error",
  "tls_error",
  "connection_error",
] as const;

const cases: Row[] = [
  ...rows([200, 204, 299].map(response), "succeeded", "succeeded"),
  ...rows([response(410), failure("ssrf_blocked")], "failed", "failed"),
  ...rows(otherStatuses.map(response), "pending", "dead"),
  ...rows(networkErrors.map(failure), "pending", "dead"),
];

describe("nextDeliveryStatus", () => {
  it.each(cases)(
    "%s with %i tries left becomes %s",
    (_name, attemptsLeft, expected, result) => {
      expect(nextDeliveryStatus(result, attemptsLeft)).toBe(expected);
    },
  );
});
