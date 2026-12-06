import type { ApiKeyId, EndpointId, ProjectId, TenantId } from "@sendhook/core";
import type { Actor } from "./caller.ts";

/** The changes CLAUDE.md (Logging and alerting) requires an audit line for. */
export type AuditAction =
  | "api_key.create"
  | "api_key.revoke"
  | "endpoint.create"
  | "endpoint.update"
  | "endpoint.delete"
  | "endpoint.reveal_secret"
  | "tenant.delete";

/**
 * One security-relevant change: who did what to which resource. It holds IDs only, never
 * secrets or the values that changed.
 */
export interface AuditEvent {
  readonly action: AuditAction;
  readonly actor: Actor;
  readonly projectId: ProjectId;
  /** The resource acted on. Its prefix (`ep_`, `key_`, `ten_`) says what kind it is. */
  readonly targetId: EndpointId | ApiKeyId | TenantId;
  /**
   * Set only on tenant actions: the operator's own ID for the tenant (e.g. `cus_123`).
   * The `ten_` ID is internal and never appears in the API, and after a delete it can't
   * be looked up, so this is what tells an operator which customer it was.
   */
  readonly externalId?: string;
}

/**
 * Receives audit events. Services emit them, so a change is audited the same way whether
 * it came over HTTP, from the CLI or (in M2) from the library. The server writes them as
 * pino lines with `audit: true`. It's called after the change has been committed.
 */
export type AuditSink = (event: AuditEvent) => void;
