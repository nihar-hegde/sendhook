import type { ApiKeyId, ProjectId } from "@sendhook/core";
import { and, eq, isNull, lt, or, sql } from "drizzle-orm";
import type { Database } from "../client.ts";
import { onlyRow } from "../results.ts";
import { apiKeys } from "../schema/index.ts";

export type ApiKeyRow = typeof apiKeys.$inferSelect;

export interface NewApiKey {
  readonly id: ApiKeyId;
  readonly name: string;
  readonly prefix: string;
  /** SHA-256 of the key. The key itself is never stored. */
  readonly keyHash: string;
}

export interface ApiKeyRepository {
  create(values: NewApiKey): Promise<ApiKeyRow>;
  /** Revokes the key. Revoking it again keeps the first time. `false` if no such key. */
  revoke(id: ApiKeyId): Promise<boolean>;
}

export function projectApiKeys(
  db: Database,
  projectId: ProjectId,
): ApiKeyRepository {
  return {
    async create(values) {
      return onlyRow(
        await db
          .insert(apiKeys)
          .values({
            id: values.id,
            projectId,
            name: values.name,
            prefix: values.prefix,
            keyHash: values.keyHash,
          })
          .returning(),
        "The API key insert",
      );
    },

    async revoke(id) {
      const revoked = await db
        .update(apiKeys)
        .set({ revokedAt: sql`coalesce(${apiKeys.revokedAt}, now())` })
        .where(and(eq(apiKeys.projectId, projectId), eq(apiKeys.id, id)))
        .returning({ id: apiKeys.id });
      return revoked.length > 0;
    },
  };
}

export interface ActiveApiKey {
  readonly id: ApiKeyId;
  readonly projectId: ProjectId;
}

/**
 * `last_used_at` is accurate to a minute. Writing it on every request would make each
 * authenticated call a write that locks the key's row.
 */
function lastUsedIsStale() {
  return or(
    isNull(apiKeys.lastUsedAt),
    lt(apiKeys.lastUsedAt, sql`now() - interval '60 seconds'`),
  );
}

/**
 * Finds the active (unrevoked) key with this hash and records that it was used.
 *
 * Unscoped by necessity, one of the two documented exceptions (with `ensureProject`):
 * the key is what tells us the project. Looking a key up by its SHA-256 doesn't need
 * `timingSafeEqual`, because response timing could at most reveal bits of a hash, and a
 * hash of 256 random bits doesn't help anyone forge the key.
 */
export async function lookupApiKey(
  db: Database,
  keyHash: string,
): Promise<ActiveApiKey | undefined> {
  const [key] = await db
    .select({
      id: apiKeys.id,
      projectId: apiKeys.projectId,
      stale: sql<boolean>`${lastUsedIsStale()}`,
    })
    .from(apiKeys)
    .where(and(eq(apiKeys.keyHash, keyHash), isNull(apiKeys.revokedAt)))
    .limit(1);
  if (key === undefined) {
    return undefined;
  }
  if (key.stale) {
    // The condition is repeated in the WHERE, so concurrent requests write at most once.
    await db
      .update(apiKeys)
      .set({ lastUsedAt: sql`now()` })
      .where(and(eq(apiKeys.id, key.id), lastUsedIsStale()));
  }
  return { id: key.id, projectId: key.projectId };
}
