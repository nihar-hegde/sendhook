import type { ApiKeyId, ProjectId } from "@sendhook/core";

/** Who made a change. It's recorded in audit events. */
export type Actor =
  | { readonly kind: "api_key"; readonly apiKeyId: ApiKeyId }
  | { readonly kind: "cli" };

/**
 * Who is calling, and the project they act in. Every service method that touches project
 * data takes one.
 *
 * A caller is always built from credentials: `apiKeys.authenticate()` for an API key, or
 * the CLI after it has set up the project itself. It's never built from anything in a
 * request, so a request can't name a project it doesn't hold a key for (CLAUDE.md →
 * Access control and tenant isolation).
 */
export interface Caller {
  readonly projectId: ProjectId;
  readonly actor: Actor;
}
