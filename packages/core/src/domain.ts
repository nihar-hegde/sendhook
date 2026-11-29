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
