// Public surface of @sendhook/db. Every export is listed by name.

export { createDatabase, createPool, pingDatabase } from "./client.ts";
export type { Database, PoolOptions } from "./client.ts";

export { summarizeDatabaseError } from "./loggable-error.ts";
export type { DatabaseErrorSummary } from "./loggable-error.ts";

export { forProject, forTenant } from "./scope.ts";
export type { ProjectScope, TenantScope } from "./scope.ts";
export type { Page, PageRequest } from "./pagination.ts";

// The two documented unscoped operations: they create or reveal the scope itself.
export { lookupApiKey } from "./repositories/api-keys.ts";
export { ensureProject } from "./repositories/projects.ts";

export type {
  ActiveApiKey,
  ApiKeyRepository,
  ApiKeyRow,
  NewApiKey,
} from "./repositories/api-keys.ts";
export type {
  EndpointChanges,
  EndpointRecord,
  NewEndpoint,
  ProjectEndpointRepository,
  TenantEndpointRepository,
  TenantKey,
} from "./repositories/endpoints.ts";
export type {
  EventTypeChanges,
  EventTypeRepository,
  EventTypeRow,
  NewEventType,
} from "./repositories/event-types.ts";
export type { NewProject, ProjectRow } from "./repositories/projects.ts";
export type {
  TenantChanges,
  TenantRepository,
  TenantRow,
} from "./repositories/tenants.ts";

export { migrate } from "./migrate.ts";
export type { MigrateOptions, MigrateResult } from "./migrate.ts";
export type { Migration } from "./migration.ts";
export { migrations } from "./migrations.generated.ts";

export {
  apiKeys,
  attempts,
  deliveries,
  endpoints,
  eventTypes,
  messages,
  projects,
  schema,
  sendhook,
  sessions,
  tenants,
} from "./schema/index.ts";
export type { PortalBranding } from "./schema/index.ts";
