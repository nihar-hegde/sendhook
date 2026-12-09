import type { SecretBox } from "@sendhook/core";
import type { Database } from "@sendhook/db";
import type { AuditSink } from "./audit.ts";
import {
  createApiKeyService,
  type ApiKeyService,
} from "./services/api-keys.ts";
import {
  createDeliveryService,
  type DeliveryService,
} from "./services/deliveries.ts";
import {
  createEndpointService,
  type EndpointService,
} from "./services/endpoints.ts";
import { createEventService, type EventService } from "./services/events.ts";
import {
  createEventTypeService,
  type EventTypeService,
} from "./services/event-types.ts";
import {
  createProjectService,
  type ProjectService,
} from "./services/projects.ts";
import { createTenantService, type TenantService } from "./services/tenants.ts";

export interface ServicesOptions {
  readonly db: Database;
  /** Encrypts and decrypts endpoint signing secrets. */
  readonly secretBox: SecretBox;
  /** `SENDHOOK_ALLOW_PRIVATE_URLS`: development only. */
  readonly allowPrivateUrls: boolean;
  /** `SENDHOOK_MAX_PAYLOAD_BYTES`: the largest event payload accepted. */
  readonly maxPayloadBytes: number;
  readonly audit: AuditSink;
}

/**
 * The management operations, shared by every entry point: the REST API, the CLI and (in
 * M2) the library. Services hold the business rules: they generate IDs and secrets, check
 * endpoint URLs, turn "not found" into errors, emit audit events and map rows to the API
 * resource types. They reach the database only through the scoped access in
 * `@sendhook/db`.
 *
 * Inputs are already parsed: routes validate them with the schemas in
 * `@sendhook/contracts`, and services take the resulting types.
 */
export interface Services {
  readonly projects: ProjectService;
  readonly apiKeys: ApiKeyService;
  readonly tenants: TenantService;
  readonly eventTypes: EventTypeService;
  readonly endpoints: EndpointService;
  readonly events: EventService;
  readonly deliveries: DeliveryService;
}

export function createServices(options: ServicesOptions): Services {
  return {
    projects: createProjectService(options.db),
    apiKeys: createApiKeyService(options.db, options.audit),
    tenants: createTenantService(options.db, options.audit),
    eventTypes: createEventTypeService(options.db),
    endpoints: createEndpointService(options),
    events: createEventService(options),
    deliveries: createDeliveryService(options.db),
  };
}
