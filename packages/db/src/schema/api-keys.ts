import type { ApiKeyId, ProjectId } from "@sendhook/core";
import { index, text } from "drizzle-orm/pg-core";
import { createdAt, optionalTimestamp } from "./columns.ts";
import { projects } from "./projects.ts";
import { sendhook } from "./sendhook-schema.ts";

/** Operator API keys. Only the SHA-256 hash of a key is stored. */
export const apiKeys = sendhook.table(
  "api_keys",
  {
    id: text().$type<ApiKeyId>().primaryKey(),
    projectId: text()
      .$type<ProjectId>()
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    name: text().notNull(),
    /** Non-secret start of the key, so people can tell keys apart (`shk_AbCd1234`). */
    prefix: text().notNull(),
    keyHash: text().notNull().unique("api_keys_key_hash_unique"),
    lastUsedAt: optionalTimestamp(),
    createdAt: createdAt(),
    revokedAt: optionalTimestamp(),
  },
  (table) => [index("api_keys_project_idx").on(table.projectId)],
);
