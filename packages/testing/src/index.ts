// Public surface of @sendhook/testing: the Postgres harness and `waitFor`. Three entry
// points are separate on purpose:
// - `@sendhook/testing/global-setup`: referenced only by the root vitest.config.ts.
// - `@sendhook/testing/errors`: has no imports, so `packages/core` tests can use it without
//   pulling `pg` or Vitest internals into core's program.
// - `@sendhook/testing/mock-receiver`: imports only `node:` modules, so the demo app can
//   run it outside a test run.

export { createTestDatabase } from "./database.ts";
export type { DatabaseTemplate, TestDatabase } from "./database.ts";
export type { PostgresServer } from "./provided-context.ts";
export { waitFor } from "./wait-for.ts";
