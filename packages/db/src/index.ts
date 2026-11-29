// Public surface of @sendhook/db. Every export is listed by name.

export { createDatabase, createPool } from "./client.ts";
export type { Database, PoolOptions } from "./client.ts";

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
