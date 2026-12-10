import type * as contract from "@sendhook/contracts";
import { expectTypeOf, it } from "vitest";
import type {
  CreatedEndpoint,
  Endpoint,
  EndpointChanges,
  EndpointInput,
  EndpointSecret,
  EventInput,
  EventType,
  EventTypeChanges,
  EventTypeInput,
  Page,
  SentEvent,
  Tenant,
  TenantChanges,
  TenantInput,
} from "./types.ts";

// ADR 0018's compile-time check: each hand-written public type and the REST contract type
// it mirrors must be assignable to each other, so a field renamed, added, dropped or
// retyped on either side fails `pnpm typecheck`. It lives in a test file so it is part of
// no build. It can't see `readonly` differences; the public types are `readonly` by
// convention.
//
// Assignability can't see an optional field that one side has and the other lacks, so the
// input types, the only ones with optional fields, also compare their keys.
//
// `PageRequest` has no counterpart here: the contract's pagination type is the parsed
// query (with `limit` already defaulted), not what a caller passes in.

it("keeps the public types in step with the REST contract types", () => {
  expectTypeOf<Tenant>().toExtend<contract.Tenant>();
  expectTypeOf<contract.Tenant>().toExtend<Tenant>();
  expectTypeOf<TenantInput>().toExtend<contract.UpsertTenantBody>();
  expectTypeOf<contract.UpsertTenantBody>().toExtend<TenantInput>();
  expectTypeOf<TenantChanges>().toExtend<contract.UpdateTenantBody>();
  expectTypeOf<contract.UpdateTenantBody>().toExtend<TenantChanges>();
  expectTypeOf<keyof TenantInput>().toEqualTypeOf<
    keyof contract.UpsertTenantBody
  >();
  expectTypeOf<keyof TenantChanges>().toEqualTypeOf<
    keyof contract.UpdateTenantBody
  >();
  expectTypeOf<Page<Tenant>>().toExtend<contract.TenantList>();
  expectTypeOf<contract.TenantList>().toExtend<Page<Tenant>>();

  expectTypeOf<Endpoint>().toExtend<contract.Endpoint>();
  expectTypeOf<contract.Endpoint>().toExtend<Endpoint>();
  expectTypeOf<CreatedEndpoint>().toExtend<contract.CreatedEndpoint>();
  expectTypeOf<contract.CreatedEndpoint>().toExtend<CreatedEndpoint>();
  expectTypeOf<EndpointSecret>().toExtend<contract.EndpointSecret>();
  expectTypeOf<contract.EndpointSecret>().toExtend<EndpointSecret>();
  expectTypeOf<EndpointInput>().toExtend<contract.CreateEndpointBody>();
  expectTypeOf<contract.CreateEndpointBody>().toExtend<EndpointInput>();
  expectTypeOf<EndpointChanges>().toExtend<contract.UpdateEndpointBody>();
  expectTypeOf<contract.UpdateEndpointBody>().toExtend<EndpointChanges>();
  expectTypeOf<keyof EndpointInput>().toEqualTypeOf<
    keyof contract.CreateEndpointBody
  >();
  expectTypeOf<keyof EndpointChanges>().toEqualTypeOf<
    keyof contract.UpdateEndpointBody
  >();
  expectTypeOf<Page<Endpoint>>().toExtend<contract.EndpointList>();
  expectTypeOf<contract.EndpointList>().toExtend<Page<Endpoint>>();

  expectTypeOf<EventType>().toExtend<contract.EventType>();
  expectTypeOf<contract.EventType>().toExtend<EventType>();
  expectTypeOf<EventTypeInput>().toExtend<contract.CreateEventTypeBody>();
  expectTypeOf<contract.CreateEventTypeBody>().toExtend<EventTypeInput>();
  expectTypeOf<EventTypeChanges>().toExtend<contract.UpdateEventTypeBody>();
  expectTypeOf<contract.UpdateEventTypeBody>().toExtend<EventTypeChanges>();
  expectTypeOf<keyof EventTypeInput>().toEqualTypeOf<
    keyof contract.CreateEventTypeBody
  >();
  expectTypeOf<keyof EventTypeChanges>().toEqualTypeOf<
    keyof contract.UpdateEventTypeBody
  >();
  expectTypeOf<Page<EventType>>().toExtend<contract.EventTypeList>();
  expectTypeOf<contract.EventTypeList>().toExtend<Page<EventType>>();

  expectTypeOf<EventInput>().toExtend<contract.SendEventBody>();
  expectTypeOf<contract.SendEventBody>().toExtend<EventInput>();
  expectTypeOf<keyof EventInput>().toEqualTypeOf<
    keyof contract.SendEventBody
  >();
  expectTypeOf<SentEvent>().toExtend<contract.SentEvent>();
  expectTypeOf<contract.SentEvent>().toExtend<SentEvent>();
});
