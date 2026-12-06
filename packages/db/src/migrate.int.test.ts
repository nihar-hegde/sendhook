import { createHash } from "node:crypto";
import { Redacted } from "@sendhook/core";
import { createTestDatabase, type TestDatabase } from "@sendhook/testing";
import type { Pool } from "pg";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { createPool } from "./client.ts";
import { migrate } from "./migrate.ts";
import type { Migration } from "./migration.ts";
import { migrations } from "./migrations.generated.ts";

// Each test gets its own empty database and closes everything it opened.
const databases: TestDatabase[] = [];
const pools: Pool[] = [];

afterEach(async () => {
  await Promise.all(pools.splice(0).map((pool) => pool.end()));
  await Promise.all(databases.splice(0).map((database) => database.drop()));
});

async function emptyDatabase(): Promise<string> {
  const database = await createTestDatabase();
  databases.push(database);
  return database.url;
}

function openPool(url: string, max?: number): Pool {
  const pool = createPool({
    url: new Redacted(url),
    applicationName: "sendhook-test",
    ...(max === undefined ? {} : { max }),
    onIdleError: (error) => {
      throw error;
    },
  });
  pools.push(pool);
  return pool;
}

function migration(name: string, sql: string): Migration {
  return {
    name,
    sql,
    checksum: createHash("sha256").update(sql).digest("hex"),
  };
}

const namesSchema = z.array(z.object({ name: z.string() }));

async function recordedMigrations(pool: Pool): Promise<string[]> {
  const result = await pool.query(
    "SELECT name FROM sendhook.schema_migrations ORDER BY name",
  );
  return namesSchema.parse(result.rows).map((row) => row.name);
}

async function tableExists(pool: Pool, table: string): Promise<boolean> {
  const result = await pool.query(
    "SELECT to_regclass($1) IS NOT NULL AS exists",
    [`sendhook.${table}`],
  );
  return (
    z.array(z.object({ exists: z.boolean() })).parse(result.rows)[0]?.exists ??
    false
  );
}

async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("Expected the promise to reject.");
}

describe("migrate", () => {
  it("applies every migration to an empty database, then finds nothing to do", async () => {
    const pool = openPool(await emptyDatabase());

    expect(await migrate(pool)).toEqual({
      applied: migrations.map((m) => m.name),
      unknown: [],
    });
    const tables = await pool.query(
      "SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'sendhook' ORDER BY 1",
    );
    expect(namesSchema.parse(tables.rows).map((row) => row.name)).toEqual([
      "api_keys",
      "attempts",
      "deliveries",
      "endpoints",
      "event_types",
      "messages",
      "projects",
      "schema_migrations",
      "sessions",
      "tenants",
    ]);
    expect(await migrate(pool)).toEqual({ applied: [], unknown: [] });
  });

  it("applies each migration exactly once when several processes migrate at the same time", async () => {
    const url = await emptyDatabase();

    // Separate pools, so the calls really race on separate connections.
    const results = await Promise.all(
      Array.from({ length: 5 }, () => migrate(openPool(url))),
    );

    expect(results.flatMap((result) => result.applied).toSorted()).toEqual(
      migrations.map((m) => m.name).toSorted(),
    );
    expect(await recordedMigrations(openPool(url))).toEqual(
      migrations.map((m) => m.name),
    );
  });

  it("refuses to run when an applied migration was edited, and changes nothing", async () => {
    const pool = openPool(await emptyDatabase());
    const first = migration(
      "0000_first",
      "CREATE TABLE sendhook.first (id int);",
    );
    await migrate(pool, { migrations: [first] });

    const edited = migration(
      "0000_first",
      "CREATE TABLE sendhook.first (id bigint);",
    );
    const second = migration(
      "0001_second",
      "CREATE TABLE sendhook.second (id int);",
    );
    const error = await rejectionOf(
      migrate(pool, { migrations: [edited, second] }),
    );

    expect(error).toMatchObject({
      code: "migration_checksum_mismatch",
      details: { migration: "0000_first" },
    });
    expect(await tableExists(pool, "second")).toBe(false);
    expect(await recordedMigrations(pool)).toEqual(["0000_first"]);
  });

  it("rolls a failing migration back completely and names it", async () => {
    const pool = openPool(await emptyDatabase());
    const good = migration("0000_good", "CREATE TABLE sendhook.good (id int);");
    const bad = migration(
      "0001_bad",
      "CREATE TABLE sendhook.half_done (id int); SELECT * FROM sendhook.missing_table;",
    );

    const error = await rejectionOf(migrate(pool, { migrations: [good, bad] }));

    expect(error).toMatchObject({
      code: "migration_failed",
      details: { migration: "0001_bad" },
    });
    // The failed migration left nothing behind, so it can be fixed and run again.
    expect(await tableExists(pool, "good")).toBe(true);
    expect(await tableExists(pool, "half_done")).toBe(false);
    expect(await recordedMigrations(pool)).toEqual(["0000_good"]);
  });

  it("commits a migration and its record together, or neither", async () => {
    const pool = openPool(await emptyDatabase());
    // The SQL succeeds, but then the runner can't write its record (the row already
    // exists). Only one transaction around both undoes the table. (Postgres already runs
    // a multi-statement string as one transaction, so a failure inside the SQL alone
    // can't tell the two cases apart.)
    const sneaky = migration(
      "0000_sneaky",
      "CREATE TABLE sendhook.sneaky (id int); INSERT INTO sendhook.schema_migrations (name, checksum) VALUES ('0000_sneaky', 'x');",
    );

    const error = await rejectionOf(migrate(pool, { migrations: [sneaky] }));

    expect(error).toMatchObject({
      code: "migration_failed",
      details: { migration: "0000_sneaky" },
    });
    expect(await tableExists(pool, "sneaky")).toBe(false);
  });

  it("leaves migrations from a newer version alone (rolling deploys)", async () => {
    const pool = openPool(await emptyDatabase());
    const older = migration(
      "0000_older",
      "CREATE TABLE sendhook.older (id int);",
    );
    const newer = migration(
      "0001_newer",
      "CREATE TABLE sendhook.newer (id int);",
    );
    await migrate(pool, { migrations: [older, newer] });

    expect(await migrate(pool, { migrations: [older] })).toEqual({
      applied: [],
      unknown: ["0001_newer"],
    });
  });

  it("returns its connection to the pool with the normal statement timeout", async () => {
    // One connection, so the next query is guaranteed to reuse the one migrate() had.
    const pool = openPool(await emptyDatabase(), 1);
    await migrate(pool);

    const result = await pool.query("SHOW statement_timeout");

    expect(
      z.array(z.object({ statement_timeout: z.string() })).parse(result.rows),
    ).toEqual([{ statement_timeout: "10s" }]);
  });
});
