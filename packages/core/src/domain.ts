// Domain values shared by the database schema, the API contracts and the engine. Each
// list is the single source: Postgres CHECK constraints and Zod enums are built from it.

/** `disabled` is set by Sendhook (410 Gone, auto-disable). Operators set `active` or `paused`. */
export const endpointStatuses = ["active", "paused", "disabled"] as const;
export type EndpointStatus = (typeof endpointStatuses)[number];

export const deliveryStatuses = [
  "pending",
  "succeeded",
  "failed",
  "dead",
] as const;
export type DeliveryStatus = (typeof deliveryStatuses)[number];

export const sessionKinds = ["admin", "portal"] as const;
export type SessionKind = (typeof sessionKinds)[number];

/** `read` allows GET requests only. */
export const portalScopes = ["read", "read-write"] as const;
export type PortalScope = (typeof portalScopes)[number];

/** Any value that survives `JSON.stringify` / `JSON.parse` unchanged. */
export type JsonValue =
  | string
  | number
  | boolean
  | null
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };

/**
 * Why a try got no response. Stored in `attempts.error_code`.
 * - `ssrf_blocked`: the URL resolved to a blocked address, so nothing was sent.
 * - `timeout`: the connect or total time limit passed.
 * - `dns_error`: the name didn't resolve.
 * - `tls_error`: the TLS handshake failed.
 * - `connection_error`: any other failure before a full response (refused, reset, malformed).
 */
export const attemptErrorCodes = [
  "ssrf_blocked",
  "timeout",
  "dns_error",
  "tls_error",
  "connection_error",
] as const;
export type AttemptErrorCode = (typeof attemptErrorCodes)[number];
