import {
  checkEndpointUrl,
  generateEndpointSecret,
  maxEndpointUrlLength,
  newId,
  SendhookError,
  validationFailed,
  type EndpointId,
  type EndpointUrlProblem,
  type SecretBox,
} from "@sendhook/core";
import type {
  CreatedEndpoint,
  CreateEndpointBody,
  Endpoint,
  EndpointList,
  EndpointSecret,
  PaginationQuery,
  UpdateEndpointBody,
} from "@sendhook/contracts";
import {
  forProject,
  forTenant,
  type Database,
  type EndpointRecord,
} from "@sendhook/db";
import type { AuditAction, AuditSink } from "../audit.ts";
import type { Caller } from "../caller.ts";
import { requireTenant, tenantNotFound } from "./tenants.ts";

export interface EndpointService {
  /** Returns the endpoint with its signing secret. That's the only response that has it. */
  create(
    caller: Caller,
    tenantId: string,
    body: CreateEndpointBody,
  ): Promise<CreatedEndpoint>;
  /** Newest first. An unknown tenant is `tenant_not_found`, not an empty list. */
  list(
    caller: Caller,
    tenantId: string,
    page: PaginationQuery,
  ): Promise<EndpointList>;
  get(caller: Caller, endpointId: EndpointId): Promise<Endpoint>;
  update(
    caller: Caller,
    endpointId: EndpointId,
    body: UpdateEndpointBody,
  ): Promise<Endpoint>;
  /** Also deletes the endpoint's deliveries and attempts. */
  delete(caller: Caller, endpointId: EndpointId): Promise<void>;
  revealSecret(caller: Caller, endpointId: EndpointId): Promise<EndpointSecret>;
}

export interface EndpointServiceOptions {
  readonly db: Database;
  readonly secretBox: SecretBox;
  /** `SENDHOOK_ALLOW_PRIVATE_URLS`: development only. */
  readonly allowPrivateUrls: boolean;
  readonly audit: AuditSink;
}

/** What to tell the client for each URL problem. The record type makes it exhaustive. */
const urlProblemMessages = {
  too_long: `Use a URL of at most ${maxEndpointUrlLength} characters.`,
  invalid_url: "Use a valid URL.",
  scheme_not_allowed: "Use an https URL.",
  credentials_not_allowed: "Remove the username and password from the URL.",
  private_address: "Use a URL that points at a public address.",
} as const satisfies Record<EndpointUrlProblem, string>;

export function createEndpointService(
  options: EndpointServiceOptions,
): EndpointService {
  const { db, secretBox, allowPrivateUrls, audit } = options;

  /**
   * The contract only checks the URL's shape. Whether it may point at a private address
   * depends on config, so the service checks that here, on every create and update.
   */
  function checkUrl(url: string): void {
    const problem = checkEndpointUrl(url, { allowPrivateUrls });
    if (problem !== undefined) {
      throw validationFailed([
        { path: ["url"], message: urlProblemMessages[problem] },
      ]);
    }
  }

  function record(
    caller: Caller,
    action: AuditAction,
    endpointId: EndpointId,
  ): void {
    audit({
      action,
      actor: caller.actor,
      projectId: caller.projectId,
      targetId: endpointId,
    });
  }

  return {
    async create(caller, tenantId, body) {
      checkUrl(body.url);
      const tenant = await requireTenant(
        forProject(db, caller.projectId),
        tenantId,
      );
      // The ID comes first because it's the encryption's associated data: the
      // ciphertext only decrypts as this endpoint's secret (spec §4).
      const id = newId("ep");
      const secret = generateEndpointSecret();
      const created = await forTenant(db, tenant).endpoints.create({
        id,
        url: body.url,
        description: body.description ?? null,
        eventTypes: body.eventTypes ?? [],
        secretEncrypted: secretBox.encrypt(secret, id),
      });
      if (created === undefined) {
        throw tenantNotFound();
      }
      record(caller, "endpoint.create", id);
      return { ...toEndpoint(created), secret };
    },

    async list(caller, tenantId, page) {
      const tenant = await requireTenant(
        forProject(db, caller.projectId),
        tenantId,
      );
      const result = await forTenant(db, tenant).endpoints.list(page);
      return {
        data: result.items.map(toEndpoint),
        nextCursor: result.nextCursor,
      };
    },

    async get(caller, endpointId) {
      const found = await forProject(db, caller.projectId).endpoints.find(
        endpointId,
      );
      if (found === undefined) {
        throw endpointNotFound();
      }
      return toEndpoint(found);
    },

    async update(caller, endpointId, body) {
      if (body.url !== undefined) {
        checkUrl(body.url);
      }
      const updated = await forProject(db, caller.projectId).endpoints.update(
        endpointId,
        {
          url: body.url,
          description: body.description,
          eventTypes: body.eventTypes,
          status: body.status,
        },
      );
      if (updated === undefined) {
        throw endpointNotFound();
      }
      record(caller, "endpoint.update", endpointId);
      return toEndpoint(updated);
    },

    async delete(caller, endpointId) {
      const deleted = await forProject(db, caller.projectId).endpoints.delete(
        endpointId,
      );
      if (!deleted) {
        throw endpointNotFound();
      }
      record(caller, "endpoint.delete", endpointId);
    },

    async revealSecret(caller, endpointId) {
      const ciphertext = await forProject(
        db,
        caller.projectId,
      ).endpoints.findSecret(endpointId);
      if (ciphertext === undefined) {
        throw endpointNotFound();
      }
      const secret = secretBox.decrypt(ciphertext, endpointId);
      record(caller, "endpoint.reveal_secret", endpointId);
      return { secret };
    },
  };
}

function endpointNotFound(): SendhookError {
  return new SendhookError("endpoint_not_found", "Endpoint not found.");
}

function toEndpoint(found: EndpointRecord): Endpoint {
  return {
    id: found.id,
    tenantId: found.tenantExternalId,
    url: found.url,
    description: found.description,
    eventTypes: found.eventTypes,
    status: found.status,
    createdAt: found.createdAt,
    updatedAt: found.updatedAt,
  };
}
