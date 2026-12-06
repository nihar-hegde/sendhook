import { randomBytes } from "node:crypto";
import { Client, escapeIdentifier } from "pg";
import { inject } from "vitest";
import type { PostgresServer } from "./provided-context.ts";

export interface TestDatabase {
  /** Connection string for this database alone. */
  readonly url: string;
  /** Drops the database. Call it in `afterAll` once every pool on it has been closed. */
  drop(): Promise<void>;
}

/**
 * A template the harness prepares once per test run, then clones for every test file.
 * Cloning (`CREATE DATABASE … TEMPLATE`) copies files and takes milliseconds, where
 * running every migration again would take far longer.
 */
export interface DatabaseTemplate {
  /** Must be unique per kind of preparation, e.g. `sendhook_migrated`. */
  readonly name: string;
  /** Runs once, against an empty database, e.g. "apply every migration". */
  readonly prepare: (url: string) => Promise<void>;
}

/**
 * Creates a fresh database for one test file. With a `template`, it starts as a copy of
 * that template. Without one, it starts empty.
 *
 * The harness knows nothing about Sendhook's schema: callers bring their own `prepare`.
 * That keeps the package graph one-way (db's own tests use this harness).
 */
export async function createTestDatabase(
  options: { readonly template?: DatabaseTemplate } = {},
): Promise<TestDatabase> {
  const { adminUrl }: PostgresServer = inject("postgres");
  const source =
    options.template === undefined
      ? "template0"
      : await ensureTemplate(adminUrl, options.template);
  const name = `test_${randomBytes(8).toString("hex")}`;
  await withAdmin(adminUrl, (admin) =>
    admin.query(
      `CREATE DATABASE ${escapeIdentifier(name)} TEMPLATE ${escapeIdentifier(source)}`,
    ),
  );
  return {
    url: databaseUrl(adminUrl, name),
    drop: async () => {
      // WITH (FORCE) ends any connection a test forgot to close, so cleanup can't hang.
      await withAdmin(adminUrl, (admin) =>
        admin.query(
          `DROP DATABASE IF EXISTS ${escapeIdentifier(name)} WITH (FORCE)`,
        ),
      );
    },
  };
}

// One preparation per template per worker process. Across workers, the advisory lock
// below makes sure only the first one actually builds it.
const preparedTemplates = new Map<string, Promise<string>>();

function ensureTemplate(
  adminUrl: string,
  template: DatabaseTemplate,
): Promise<string> {
  let prepared = preparedTemplates.get(template.name);
  if (prepared === undefined) {
    prepared = buildTemplateOnce(adminUrl, template);
    preparedTemplates.set(template.name, prepared);
  }
  return prepared;
}

async function buildTemplateOnce(
  adminUrl: string,
  template: DatabaseTemplate,
): Promise<string> {
  await withAdmin(adminUrl, async (admin) => {
    await admin.query("SELECT pg_advisory_lock(hashtext($1))", [template.name]);
    try {
      const { rowCount } = await admin.query(
        "SELECT 1 FROM pg_database WHERE datname = $1",
        [template.name],
      );
      if (rowCount === 0) {
        await admin.query(
          `CREATE DATABASE ${escapeIdentifier(template.name)} TEMPLATE template0`,
        );
        // `prepare` must close its own connections: Postgres refuses to copy a database
        // that has open sessions.
        await template.prepare(databaseUrl(adminUrl, template.name));
      }
    } finally {
      await admin.query("SELECT pg_advisory_unlock(hashtext($1))", [
        template.name,
      ]);
    }
  });
  return template.name;
}

async function withAdmin<T>(
  adminUrl: string,
  work: (admin: Client) => Promise<T>,
): Promise<T> {
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  try {
    return await work(admin);
  } finally {
    await admin.end();
  }
}

function databaseUrl(adminUrl: string, database: string): string {
  const url = new URL(adminUrl);
  url.pathname = `/${database}`;
  return url.toString();
}
