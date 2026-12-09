// Public surface of `sendhook`. Every export is listed by name.
//
// In milestone 1 this is the service layer that the server and CLI share. It's
// provisional: the public library API (`new Sendhook(…)`, spec §5) arrives in milestone
// 2, and the surface is reviewed before 0.1.0.

export type { AuditAction, AuditEvent, AuditSink } from "./audit.ts";
export type { Actor, Caller } from "./caller.ts";
export { createServices } from "./create-services.ts";
export type { Services, ServicesOptions } from "./create-services.ts";
// The CLI builds just these two: it needs no encryption keys, because it only creates
// projects and API keys (stored hashed, not encrypted).
export { createApiKeyService } from "./services/api-keys.ts";
export { createProjectService } from "./services/projects.ts";
export type {
  ApiKey,
  ApiKeyService,
  CreatedApiKey,
} from "./services/api-keys.ts";
export type { DeliveryService } from "./services/deliveries.ts";
export type { EndpointService } from "./services/endpoints.ts";
export type {
  EventService,
  SendEventInput,
  SendOptions,
} from "./services/events.ts";
export type { EventTypeService } from "./services/event-types.ts";
export type { Project, ProjectService } from "./services/projects.ts";
export type { TenantService } from "./services/tenants.ts";
