import { apiKeys } from "./api-keys.ts";
import { attempts } from "./attempts.ts";
import { deliveries } from "./deliveries.ts";
import { endpoints } from "./endpoints.ts";
import { eventTypes } from "./event-types.ts";
import { messages } from "./messages.ts";
import { projects } from "./projects.ts";
import { sessions } from "./sessions.ts";
import { tenants } from "./tenants.ts";

export {
  apiKeys,
  attempts,
  deliveries,
  endpoints,
  eventTypes,
  messages,
  projects,
  sessions,
  tenants,
};
export type { PortalBranding } from "./projects.ts";
export { sendhook } from "./sendhook-schema.ts";

/** Every table, for `drizzle({ schema })` and drizzle-kit. */
export const schema = {
  projects,
  apiKeys,
  tenants,
  eventTypes,
  endpoints,
  messages,
  deliveries,
  attempts,
  sessions,
};
