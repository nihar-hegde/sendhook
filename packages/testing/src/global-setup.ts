import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from "@testcontainers/postgresql";
import type { TestProject } from "vitest/node";
import type { PostgresServer } from "./provided-context.ts";

// The default must match deploy/docker-compose.yml. CI's version matrix overrides it.
const defaultImage = "postgres:18.7";

let container: StartedPostgreSqlContainer | undefined;

/**
 * Starts one real Postgres for the whole test run (Vitest `globalSetup`). Each test file
 * then creates its own database on it, so files run in parallel without sharing state.
 *
 * Durability is switched off (`fsync`, `synchronous_commit`, `full_page_writes`). Test
 * data is thrown away anyway, and this makes the tests several times faster.
 */
export async function setup(project: TestProject): Promise<void> {
  container = await new PostgreSqlContainer(
    process.env["SENDHOOK_TEST_PG_IMAGE"] ?? defaultImage,
  )
    .withCommand([
      "postgres",
      "-c",
      "fsync=off",
      "-c",
      "synchronous_commit=off",
      "-c",
      "full_page_writes=off",
    ])
    .start();

  const adminUrl = new URL(container.getConnectionUri());
  adminUrl.pathname = "/postgres";
  const server: PostgresServer = { adminUrl: adminUrl.toString() };
  project.provide("postgres", server);
}

export async function teardown(): Promise<void> {
  await container?.stop();
}
