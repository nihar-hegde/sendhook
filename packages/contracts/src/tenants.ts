import { tenantExternalIdPattern } from "@sendhook/core";
import { z } from "zod";
import { isoDateTime, listOf, storableString } from "./common.ts";

// A tenant is addressed by the operator's own ID for that customer (`cus_123`), so the
// API's `id` is the external ID. Sendhook's internal `ten_` ID never leaves the server.

export const tenantExternalId = z
  .string()
  .regex(
    tenantExternalIdPattern,
    "Use 1–256 letters, digits, '.', '_', ':' or '-', starting with a letter or digit.",
  )
  .meta({
    description: "Your own ID for this customer.",
    example: "cus_123",
  });

const tenantName = storableString.min(1).max(256);

const maxMetadataKeys = 50;

/** Free-form string labels, bounded like Stripe's metadata so a tenant row stays small. */
const tenantMetadata = z
  .record(storableString.min(1).max(40), storableString.max(500))
  .refine((metadata) => Object.keys(metadata).length <= maxMetadataKeys, {
    message: `At most ${maxMetadataKeys} keys.`,
  })
  .meta({
    description: `Up to ${maxMetadataKeys} string values, keys up to 40 characters, values up to 500.`,
  });

export const tenantSchema = z
  .object({
    id: z.string(),
    name: z.string().nullable(),
    metadata: z.record(z.string(), z.string()),
    createdAt: isoDateTime,
    updatedAt: isoDateTime,
  })
  .meta({ id: "Tenant" });
export type Tenant = z.output<typeof tenantSchema>;

export const tenantListSchema = listOf(tenantSchema).meta({ id: "TenantList" });
export type TenantList = z.output<typeof tenantListSchema>;

export const tenantParamsSchema = z.strictObject({
  tenantId: tenantExternalId,
});
export type TenantParams = z.output<typeof tenantParamsSchema>;

/**
 * Create the tenant, or update it if `id` exists. On update, a missing field is left as
 * it is; on create, it starts empty.
 */
export const upsertTenantBodySchema = z.strictObject({
  id: tenantExternalId,
  name: tenantName.nullable().optional(),
  metadata: tenantMetadata.optional(),
});
export type UpsertTenantBody = z.output<typeof upsertTenantBodySchema>;

/** `metadata` replaces the whole object; send `{}` to clear it. */
export const updateTenantBodySchema = z.strictObject({
  name: tenantName.nullable().optional(),
  metadata: tenantMetadata.optional(),
});
export type UpdateTenantBody = z.output<typeof updateTenantBodySchema>;
