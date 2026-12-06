import { newId, SendhookError } from "@sendhook/core";
import type {
  PaginationQuery,
  Tenant,
  TenantList,
  UpdateTenantBody,
  UpsertTenantBody,
} from "@sendhook/contracts";
import {
  forProject,
  type Database,
  type ProjectScope,
  type TenantRow,
} from "@sendhook/db";
import type { AuditSink } from "../audit.ts";
import type { Caller } from "../caller.ts";

// In the API a tenant's `id` is the operator's own ID for that customer (`cus_123`), so
// every `tenantId` here is that external ID. Sendhook's `ten_` ID stays internal.

export interface TenantService {
  /** Creates the tenant, or updates it if the ID exists. A missing field is left alone. */
  upsert(
    caller: Caller,
    body: UpsertTenantBody,
  ): Promise<{ tenant: Tenant; created: boolean }>;
  get(caller: Caller, tenantId: string): Promise<Tenant>;
  list(caller: Caller, page: PaginationQuery): Promise<TenantList>;
  update(
    caller: Caller,
    tenantId: string,
    body: UpdateTenantBody,
  ): Promise<Tenant>;
  /**
   * Also deletes the tenant's endpoints, messages, deliveries and portal sessions. It is
   * recorded in the audit log as one `tenant.delete` event that stands for the endpoints
   * deleted with it.
   */
  delete(caller: Caller, tenantId: string): Promise<void>;
}

export function createTenantService(
  db: Database,
  audit: AuditSink,
): TenantService {
  return {
    async upsert(caller, body) {
      const { row, created } = await forProject(
        db,
        caller.projectId,
      ).tenants.upsert({
        id: newId("ten"),
        externalId: body.id,
        name: body.name,
        metadata: body.metadata,
      });
      return { tenant: toTenant(row), created };
    },

    async get(caller, tenantId) {
      return toTenant(
        await requireTenant(forProject(db, caller.projectId), tenantId),
      );
    },

    async list(caller, page) {
      const result = await forProject(db, caller.projectId).tenants.list(page);
      return {
        data: result.items.map(toTenant),
        nextCursor: result.nextCursor,
      };
    },

    async update(caller, tenantId, body) {
      const row = await forProject(db, caller.projectId).tenants.update(
        tenantId,
        { name: body.name, metadata: body.metadata },
      );
      if (row === undefined) {
        throw tenantNotFound();
      }
      return toTenant(row);
    },

    async delete(caller, tenantId) {
      const deletedId = await forProject(db, caller.projectId).tenants.delete(
        tenantId,
      );
      if (deletedId === undefined) {
        throw tenantNotFound();
      }
      audit({
        action: "tenant.delete",
        actor: caller.actor,
        projectId: caller.projectId,
        targetId: deletedId,
        externalId: tenantId,
      });
    },
  };
}

/** The tenant with this external ID in the scope's project, or `tenant_not_found`. */
export async function requireTenant(
  scope: ProjectScope,
  tenantId: string,
): Promise<TenantRow> {
  const row = await scope.tenants.findByExternalId(tenantId);
  if (row === undefined) {
    throw tenantNotFound();
  }
  return row;
}

export function tenantNotFound(): SendhookError {
  return new SendhookError("tenant_not_found", "Tenant not found.");
}

function toTenant(row: TenantRow): Tenant {
  return {
    id: row.externalId,
    name: row.name,
    metadata: row.metadata,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
