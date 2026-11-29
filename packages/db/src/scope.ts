import type { ProjectId } from "@sendhook/core";
import type { Database } from "./client.ts";
import {
  projectApiKeys,
  type ApiKeyRepository,
} from "./repositories/api-keys.ts";
import {
  projectEndpoints,
  tenantEndpoints,
  type ProjectEndpointRepository,
  type TenantEndpointRepository,
  type TenantKey,
} from "./repositories/endpoints.ts";
import {
  projectEventTypes,
  type EventTypeRepository,
} from "./repositories/event-types.ts";
import {
  projectTenants,
  type TenantRepository,
} from "./repositories/tenants.ts";

// Scope by construction (CLAUDE.md → Access control and tenant isolation). Project and
// tenant data is reachable only through these objects, and every query they run filters
// on the scope they were built with. The package exports these two functions, never the
// repositories on their own, so code outside `db` can't build an unscoped query.
//
// Callers build a scope from credentials (the API key's project, later the portal
// session's tenant), never from request input. The composite foreign keys are a second
// line of defence: even a wrongly built scope can't write a row that crosses projects.

/** Everything one project owns. */
export interface ProjectScope {
  readonly projectId: ProjectId;
  readonly apiKeys: ApiKeyRepository;
  readonly tenants: TenantRepository;
  readonly eventTypes: EventTypeRepository;
  /** Endpoints by ID, across the project's tenants. */
  readonly endpoints: ProjectEndpointRepository;
}

export function forProject(db: Database, projectId: ProjectId): ProjectScope {
  return {
    projectId,
    apiKeys: projectApiKeys(db, projectId),
    tenants: projectTenants(db, projectId),
    eventTypes: projectEventTypes(db, projectId),
    endpoints: projectEndpoints(db, projectId),
  };
}

/** Everything one tenant owns. Built from a tenant row that a project scope returned. */
export interface TenantScope {
  readonly tenant: TenantKey;
  readonly endpoints: TenantEndpointRepository;
}

export function forTenant(db: Database, tenant: TenantKey): TenantScope {
  return { tenant, endpoints: tenantEndpoints(db, tenant) };
}
