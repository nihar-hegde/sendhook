import {
  apiKeyDisplayPrefix,
  generateApiKey,
  hashToken,
  isWellFormedApiKey,
  newId,
  SendhookError,
  type ApiKeyId,
} from "@sendhook/core";
import { forProject, lookupApiKey, type Database } from "@sendhook/db";
import type { AuditSink } from "../audit.ts";
import type { Caller } from "../caller.ts";

export interface ApiKey {
  readonly id: ApiKeyId;
  readonly name: string;
  /** The non-secret start of the key (`shk_AbCd1234`), so people can tell keys apart. */
  readonly prefix: string;
  readonly createdAt: Date;
}

export interface CreatedApiKey extends ApiKey {
  /** The key itself. Only its hash is stored, so this is the one time it's shown. */
  readonly key: string;
}

export interface ApiKeyService {
  create(
    caller: Caller,
    values: { readonly name: string },
  ): Promise<CreatedApiKey>;
  /** Revoking an already revoked key is fine. An unknown key is `api_key_not_found`. */
  revoke(caller: Caller, apiKeyId: ApiKeyId): Promise<void>;
  /**
   * Turns a presented key into the caller it belongs to, or throws `unauthorized`. A key
   * with the wrong shape or checksum is refused before any database query.
   */
  authenticate(key: string): Promise<Caller>;
}

export function createApiKeyService(
  db: Database,
  audit: AuditSink,
): ApiKeyService {
  return {
    async create(caller, values) {
      const key = generateApiKey();
      const row = await forProject(db, caller.projectId).apiKeys.create({
        id: newId("key"),
        name: values.name,
        prefix: apiKeyDisplayPrefix(key),
        keyHash: hashToken(key),
      });
      audit({
        action: "api_key.create",
        actor: caller.actor,
        projectId: caller.projectId,
        targetId: row.id,
      });
      return {
        id: row.id,
        name: row.name,
        prefix: row.prefix,
        createdAt: row.createdAt,
        key,
      };
    },

    async revoke(caller, apiKeyId) {
      const revoked = await forProject(db, caller.projectId).apiKeys.revoke(
        apiKeyId,
      );
      if (!revoked) {
        throw new SendhookError("api_key_not_found", "API key not found.");
      }
      audit({
        action: "api_key.revoke",
        actor: caller.actor,
        projectId: caller.projectId,
        targetId: apiKeyId,
      });
    },

    async authenticate(key) {
      const found = isWellFormedApiKey(key)
        ? await lookupApiKey(db, hashToken(key))
        : undefined;
      if (found === undefined) {
        // One answer for every failure (malformed, unknown, revoked), so a client learns
        // nothing about which keys exist.
        throw new SendhookError("unauthorized", "Unauthorized.");
      }
      return {
        projectId: found.projectId,
        actor: { kind: "api_key", apiKeyId: found.id },
      };
    },
  };
}
