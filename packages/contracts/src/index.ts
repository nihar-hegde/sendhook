// Public surface of @sendhook/contracts. Every export is listed by name.
//
// Schemas end in `Schema`; the type of a parsed value has the same name without it
// (`tenantSchema` → `Tenant`). Types are the decoded side: timestamps are `Date`s and
// path IDs are branded. The building blocks in common.ts stay internal until another
// package needs one.

export { errorResponseSchema, paginationQuerySchema } from "./common.ts";
export type { ErrorResponse, PaginationQuery } from "./common.ts";

export { deliveryParamsSchema, deliverySchema } from "./deliveries.ts";
export type { Delivery, DeliveryParams } from "./deliveries.ts";

export {
  createdEndpointSchema,
  createEndpointBodySchema,
  endpointListSchema,
  endpointParamsSchema,
  endpointSchema,
  endpointSecretSchema,
  updateEndpointBodySchema,
} from "./endpoints.ts";
export type {
  CreatedEndpoint,
  CreateEndpointBody,
  Endpoint,
  EndpointList,
  EndpointParams,
  EndpointSecret,
  UpdateEndpointBody,
} from "./endpoints.ts";

export {
  createEventTypeBodySchema,
  eventTypeListSchema,
  eventTypeParamsSchema,
  eventTypeSchema,
  updateEventTypeBodySchema,
} from "./event-types.ts";
export type {
  CreateEventTypeBody,
  EventType,
  EventTypeList,
  EventTypeParams,
  UpdateEventTypeBody,
} from "./event-types.ts";

export {
  eventParamsSchema,
  eventSchema,
  sendEventBodySchema,
  sentEventSchema,
} from "./events.ts";
export type { Event, EventParams, SendEventBody, SentEvent } from "./events.ts";

export { parseInput, toValidationIssue } from "./parse-input.ts";

export { healthSchema } from "./health.ts";
export type { Health } from "./health.ts";

export {
  tenantListSchema,
  tenantParamsSchema,
  tenantSchema,
  updateTenantBodySchema,
  upsertTenantBodySchema,
} from "./tenants.ts";
export type {
  Tenant,
  TenantList,
  TenantParams,
  UpdateTenantBody,
  UpsertTenantBody,
} from "./tenants.ts";
