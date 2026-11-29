import {
  isId,
  type EndpointId,
  type EndpointStatus,
  type ProjectId,
  type TenantId,
} from "@sendhook/core";
import { and, desc, eq, lt } from "drizzle-orm";
import type { Database } from "../client.ts";
import {
  decodeCursor,
  toPage,
  type Page,
  type PageRequest,
} from "../pagination.ts";
import { onlyRow, violatesConstraint } from "../results.ts";
import { endpoints, tenants } from "../schema/index.ts";

/**
 * An endpoint as reads return it: with its tenant's external ID (the API's `tenantId`)
 * and **without** the encrypted secret. Only `findSecret` reads that column.
 */
export interface EndpointRecord {
  readonly id: EndpointId;
  readonly tenantId: TenantId;
  readonly tenantExternalId: string;
  readonly url: string;
  readonly description: string | null;
  readonly eventTypes: string[];
  readonly status: EndpointStatus;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** Every column a read returns. Listing them keeps `secret_encrypted` out by default. */
const publicColumns = {
  id: endpoints.id,
  tenantId: endpoints.tenantId,
  url: endpoints.url,
  description: endpoints.description,
  eventTypes: endpoints.eventTypes,
  status: endpoints.status,
  createdAt: endpoints.createdAt,
  updatedAt: endpoints.updatedAt,
};

const recordColumns = {
  ...publicColumns,
  tenantExternalId: tenants.externalId,
};

/** Enough of a tenant row to scope by it and to fill in `tenantExternalId`. */
export interface TenantKey {
  readonly projectId: ProjectId;
  readonly id: TenantId;
  readonly externalId: string;
}

export interface NewEndpoint {
  readonly id: EndpointId;
  readonly url: string;
  readonly description: string | null;
  /** Empty means every event type. */
  readonly eventTypes: readonly string[];
  /** From `SecretBox.encrypt(secret, id)`. */
  readonly secretEncrypted: string;
}

/** Endpoint access through a tenant: what the tenant's own URLs need. */
export interface TenantEndpointRepository {
  /** `undefined` if the tenant was deleted while this ran. */
  create(values: NewEndpoint): Promise<EndpointRecord | undefined>;
  /** Newest first. */
  list(page: PageRequest): Promise<Page<EndpointRecord>>;
}

export function tenantEndpoints(
  db: Database,
  tenant: TenantKey,
): TenantEndpointRepository {
  const toRecord = (row: Omit<EndpointRecord, "tenantExternalId">) => ({
    ...row,
    tenantExternalId: tenant.externalId,
  });

  return {
    async create(values) {
      try {
        const row = onlyRow(
          await db
            .insert(endpoints)
            .values({
              id: values.id,
              projectId: tenant.projectId,
              tenantId: tenant.id,
              url: values.url,
              description: values.description,
              eventTypes: [...values.eventTypes],
              secretEncrypted: values.secretEncrypted,
            })
            .returning(publicColumns),
          "The endpoint insert",
        );
        return toRecord(row);
      } catch (error) {
        // The caller found the tenant, but it was deleted before this insert. The
        // composite foreign key refuses the orphan, and the answer is "no such tenant".
        if (violatesConstraint(error, "endpoints_tenant_fk")) {
          return undefined;
        }
        throw error;
      }
    },

    async list(page) {
      const after =
        page.cursor === undefined
          ? undefined
          : decodeCursor(page.cursor, (value) => isId("ep", value));
      // Served by the unique (tenant_id, id) index.
      const rows = await db
        .select(publicColumns)
        .from(endpoints)
        .where(
          and(
            eq(endpoints.projectId, tenant.projectId),
            eq(endpoints.tenantId, tenant.id),
            after === undefined ? undefined : lt(endpoints.id, after),
          ),
        )
        .orderBy(desc(endpoints.id))
        .limit(page.limit + 1);
      const result = toPage(rows, page.limit, (row) => row.id);
      return { ...result, items: result.items.map(toRecord) };
    },
  };
}

/** The fields a write may set. A field that's missing or `undefined` is left as it is. */
export interface EndpointChanges {
  readonly url?: string | undefined;
  readonly description?: string | null | undefined;
  readonly eventTypes?: readonly string[] | undefined;
  /** `disabled` is the delivery engine's to set, together with a reason (M3). */
  readonly status?: Exclude<EndpointStatus, "disabled"> | undefined;
}

/** Endpoint access by ID within a project: what `/v1/endpoints/:endpointId` needs. */
export interface ProjectEndpointRepository {
  find(id: EndpointId): Promise<EndpointRecord | undefined>;
  /** The encrypted secret, for `SecretBox.decrypt(…, id)`. */
  findSecret(id: EndpointId): Promise<string | undefined>;
  update(
    id: EndpointId,
    changes: EndpointChanges,
  ): Promise<EndpointRecord | undefined>;
  /** Deletes the endpoint and, by cascade, its deliveries and attempts. */
  delete(id: EndpointId): Promise<boolean>;
}

export function projectEndpoints(
  db: Database,
  projectId: ProjectId,
): ProjectEndpointRepository {
  const byId = (id: EndpointId) =>
    and(eq(endpoints.projectId, projectId), eq(endpoints.id, id));

  async function find(id: EndpointId) {
    const [row] = await db
      .select(recordColumns)
      .from(endpoints)
      .innerJoin(tenants, eq(tenants.id, endpoints.tenantId))
      .where(byId(id))
      .limit(1);
    return row;
  }

  return {
    find,

    async findSecret(id) {
      const [row] = await db
        .select({ secretEncrypted: endpoints.secretEncrypted })
        .from(endpoints)
        .where(byId(id))
        .limit(1);
      return row?.secretEncrypted;
    },

    async update(id, changes) {
      // Built field by field: an allow-list, so nothing else on `changes` reaches a column.
      const set: {
        url?: string;
        description?: string | null;
        eventTypes?: string[];
        status?: EndpointStatus;
        disabledReason?: null;
      } = {};
      if (changes.url !== undefined) {
        set.url = changes.url;
      }
      if (changes.description !== undefined) {
        set.description = changes.description;
      }
      if (changes.eventTypes !== undefined) {
        set.eventTypes = [...changes.eventTypes];
      }
      if (changes.status !== undefined) {
        set.status = changes.status;
        // The reason only describes `disabled`. Pausing or re-enabling ends that state.
        set.disabledReason = null;
      }
      if (Object.keys(set).length === 0) {
        return find(id);
      }
      // UPDATE … FROM tenants returns the tenant's external ID in the same statement.
      const [row] = await db
        .update(endpoints)
        .set(set)
        .from(tenants)
        .where(and(byId(id), eq(tenants.id, endpoints.tenantId)))
        .returning(recordColumns);
      return row;
    },

    async delete(id) {
      const deleted = await db
        .delete(endpoints)
        .where(byId(id))
        .returning({ id: endpoints.id });
      return deleted.length > 0;
    },
  };
}
