import { afterAll, beforeAll, expect, it } from "vitest";
import { buildTestApp, type TestApp } from "./build-test-app.ts";

// The contract test (plan test 15). The OpenAPI document is generated from the routes'
// Zod schemas, so any change to a route, a schema or an error code changes it. A
// difference fails CI. Review it, then run `pnpm vitest run -u <this file>` to accept it.

let t: TestApp;

beforeAll(async () => {
  t = await buildTestApp();
});

afterAll(async () => {
  await t.close();
});

it("matches the committed OpenAPI document", async () => {
  await expect(
    `${JSON.stringify(t.app.swagger(), null, 2)}\n`,
  ).toMatchFileSnapshot("__snapshots__/openapi.json");
});
