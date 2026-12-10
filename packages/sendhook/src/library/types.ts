import type { EndpointStatus, JsonValue, SqlExecutor } from "@sendhook/core";

// The library's public types (spec §5, ADR 0018). They are written by hand, so the
// published declarations mention neither Zod nor an internal package. Each one that
// mirrors a REST resource is checked against it at compile time
// (`contract-types.test.ts`). Arrays are plain, not `readonly`: the check runs in both
// directions, and a readonly array can't be assigned to a mutable one.

/** One key of the ring that encrypts endpoint signing secrets (spec §4). */
export interface EncryptionKey {
  /** Stored inside each ciphertext, so the right key is found when decrypting. */
  readonly id: string;
  /** 32 random bytes, base64. */
  readonly key: string;
}

/** The logging Sendhook does. A pino logger fits. */
export interface Logger {
  child(bindings: Readonly<Record<string, unknown>>): Logger;
  debug(fields: object, message: string): void;
  info(fields: object, message: string): void;
  warn(fields: object, message: string): void;
  error(fields: object, message: string): void;
}

export interface SendhookOptions {
  /** A `postgres://` URL. Sendhook opens its own connection pool on it. */
  readonly databaseUrl: string;
  /** The first key encrypts and every key decrypts, so a new key goes first. */
  readonly encryptionKeys: readonly EncryptionKey[];
  /** The project your tenants belong to, by slug. Created on first use. Default `default`. */
  readonly project?: string | undefined;
  /**
   * A direct connection, not through a transaction-mode pooler, for LISTEN: workers then
   * wake as soon as an event is sent. Without it they poll (spec §8).
   */
  readonly directDatabaseUrl?: string | undefined;
  /** The largest payload accepted, in bytes of JSON text. Default 256 KB. */
  readonly maxPayloadBytes?: number | undefined;
  /**
   * Development only: lets endpoints point at private and loopback addresses, which the
   * SSRF guard otherwise refuses. Refused when `NODE_ENV` is `production`.
   */
  readonly allowPrivateUrls?: boolean | undefined;
  /**
   * Where Sendhook logs. Errors are logged without query values or payloads. Without a
   * logger, warnings and errors go to stderr as JSON lines.
   */
  readonly logger?: Logger | undefined;
}

export interface StartWorkerOptions {
  /** Deliveries in flight at once. Default 20. */
  readonly concurrency?: number | undefined;
}

export interface Worker {
  /** Stops claiming, waits for the sends in flight, then resolves. */
  stop(): Promise<void>;
}

// Events

export interface EventInput {
  /** Your own ID for the customer. The tenant is created on its first event. */
  readonly tenantId: string;
  /** Lowercase words joined by dots, such as `invoice.paid`. */
  readonly eventType: string;
  /**
   * Any JSON value. It is serialized once and delivered byte for byte on every try, so
   * large integers keep their digits (ADR 0013).
   */
  readonly payload: unknown;
}

export interface SendOptions {
  /**
   * Your own open transaction: the event commits with it, or not at all. Adapt it with
   * `fromDrizzle`, `fromKysely` or `fromPostgresJs`; a node-postgres client in
   * `BEGIN … COMMIT` works as it is.
   */
  readonly tx?: SqlExecutor | undefined;
}

export interface SentEvent {
  /** The `msg_` ID. Receivers get it as `webhook-id` and dedupe on it. */
  readonly messageId: string;
}

// Lists

export interface PageRequest {
  /** 1 to 200. Default 50. */
  readonly limit?: number | undefined;
  /** The `nextCursor` of the previous page. */
  readonly cursor?: string | undefined;
}

export interface Page<T> {
  readonly data: T[];
  /** `null` on the last page. */
  readonly nextCursor: string | null;
}

// Tenants

export interface Tenant {
  /** Your own ID for the customer. */
  readonly id: string;
  readonly name: string | null;
  readonly metadata: Record<string, string>;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface TenantInput {
  readonly id: string;
  readonly name?: string | null | undefined;
  /** Up to 50 string values; keys up to 40 characters, values up to 500. */
  readonly metadata?: Record<string, string> | undefined;
}

/** A missing field is left as it is. */
export interface TenantChanges {
  readonly name?: string | null | undefined;
  readonly metadata?: Record<string, string> | undefined;
}

export interface Tenants {
  /** Creates the tenant, or updates it if the ID exists. */
  upsert(tenant: TenantInput): Promise<{ tenant: Tenant; created: boolean }>;
  get(tenantId: string): Promise<Tenant>;
  list(page?: PageRequest): Promise<Page<Tenant>>;
  update(tenantId: string, changes: TenantChanges): Promise<Tenant>;
  /** Also deletes its endpoints, events, deliveries and attempts. */
  delete(tenantId: string): Promise<void>;
}

// Endpoints

export interface Endpoint {
  /** The `ep_` ID. */
  readonly id: string;
  /** Your own ID for the tenant. */
  readonly tenantId: string;
  readonly url: string;
  readonly description: string | null;
  /** The event types it receives. Empty means all of them. */
  readonly eventTypes: string[];
  readonly status: EndpointStatus;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** The endpoint with its signing secret, which only creating it returns. */
export interface CreatedEndpoint extends Endpoint {
  /** `whsec_…`. Give it to the receiver; get it again with `revealSecret`. */
  readonly secret: string;
}

export interface EndpointSecret {
  readonly secret: string;
}

export interface EndpointInput {
  readonly url: string;
  readonly description?: string | undefined;
  readonly eventTypes?: string[] | undefined;
}

/** A missing field is left as it is. */
export interface EndpointChanges {
  readonly url?: string | undefined;
  readonly description?: string | null | undefined;
  readonly eventTypes?: string[] | undefined;
  /** `disabled` is Sendhook's to set; setting `active` re-enables an endpoint. */
  readonly status?: "active" | "paused" | undefined;
}

export interface Endpoints {
  create(tenantId: string, endpoint: EndpointInput): Promise<CreatedEndpoint>;
  /** Newest first. */
  list(tenantId: string, page?: PageRequest): Promise<Page<Endpoint>>;
  get(endpointId: string): Promise<Endpoint>;
  update(endpointId: string, changes: EndpointChanges): Promise<Endpoint>;
  /** Also deletes its deliveries and attempts. */
  delete(endpointId: string): Promise<void>;
  revealSecret(endpointId: string): Promise<EndpointSecret>;
}

// Event types: the catalog the portal shows. Sending doesn't require one (D4).

export interface EventType {
  readonly name: string;
  readonly description: string | null;
  /** `null` when there's no example. */
  readonly examplePayload: JsonValue;
  /** Hidden from the portal's catalog. */
  readonly archived: boolean;
  readonly createdAt: Date;
}

export interface EventTypeInput {
  readonly name: string;
  readonly description?: string | undefined;
  readonly examplePayload?: JsonValue | undefined;
}

/** A missing field is left as it is. */
export interface EventTypeChanges {
  readonly description?: string | null | undefined;
  readonly examplePayload?: JsonValue | undefined;
  readonly archived?: boolean | undefined;
}

export interface EventTypes {
  /** Alphabetical, archived ones included. */
  list(page?: PageRequest): Promise<Page<EventType>>;
  create(eventType: EventTypeInput): Promise<EventType>;
  update(name: string, changes: EventTypeChanges): Promise<EventType>;
}
