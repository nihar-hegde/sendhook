import { Redacted } from "@sendhook/core";
import { createDatabase, createPool, projects } from "@sendhook/db";
import { createTestDatabase, type TestDatabase } from "@sendhook/testing";
import { eq } from "drizzle-orm";
import { createApiKeyService } from "sendhook/internals";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { run } from "./run.ts";

// The CLI driven the way a user drives it: arguments and environment in, stdout, stderr
// and an exit code out (plan test 14). The database starts empty, so `init` does the real
// migration.

let database: TestDatabase;
let pool: ReturnType<typeof createPool>;

beforeAll(async () => {
  database = await createTestDatabase();
  pool = createPool({
    url: new Redacted(database.url),
    applicationName: "sendhook-test",
    onIdleError: (error) => {
      throw error;
    },
  });
});

afterAll(async () => {
  await pool.end();
  await database.drop();
});

async function sendhook(
  args: readonly string[],
  env: Readonly<Record<string, string | undefined>> = {
    DATABASE_URL: database.url,
  },
) {
  let stdout = "";
  let stderr = "";
  const exitCode = await run(args, env, {
    stdout: { write: (text) => (stdout += text) },
    stderr: { write: (text) => (stderr += text) },
  });
  return { exitCode, stdout, stderr };
}

/** The project an API key authenticates as, through the same check the API's auth uses. */
async function projectOf(apiKey: string) {
  const caller = await createApiKeyService(
    createDatabase(pool),
    () => undefined,
  ).authenticate(apiKey);
  const [project] = await createDatabase(pool)
    .select()
    .from(projects)
    .where(eq(projects.id, caller.projectId));
  return project;
}

describe("sendhook init", () => {
  it("migrates an empty database, creates the default project, and prints a working API key on stdout alone", async () => {
    const { exitCode, stdout, stderr } = await sendhook(["init"]);

    expect(exitCode).toBe(0);
    expect(stdout).toMatch(/^shk_[0-9A-Za-z]{49}\n$/);
    // The count grows with every migration, so only its shape is checked.
    expect(stderr).toMatch(/Applied \d+ migrations/);
    expect(stderr).toContain("audit: api_key.create key_");
    // The key itself appears on stdout only, never in the notes.
    expect(stderr).not.toContain(stdout.trim());
    expect(await projectOf(stdout.trim())).toMatchObject({
      slug: "default",
      name: "default",
    });
  });

  it("run again, prints a new key for the same project instead of a second project", async () => {
    const first = await sendhook(["init"]);
    const second = await sendhook(["init"]);

    expect(second.exitCode).toBe(0);
    expect(second.stderr).toContain("The database is up to date.");
    expect(second.stderr).toContain('Using the existing project "default"');
    expect(second.stdout).not.toBe(first.stdout);
    const [a, b] = [
      await projectOf(first.stdout.trim()),
      await projectOf(second.stdout.trim()),
    ];
    expect(a?.id).toBe(b?.id);
    expect(
      await createDatabase(pool)
        .select()
        .from(projects)
        .where(eq(projects.slug, "default")),
    ).toHaveLength(1);
  });

  it("creates a project with the given slug and name", async () => {
    const { exitCode, stdout } = await sendhook([
      "init",
      "--slug",
      "staging",
      "--name",
      "Staging",
    ]);
    expect(exitCode).toBe(0);
    expect(await projectOf(stdout.trim())).toMatchObject({
      slug: "staging",
      name: "Staging",
    });
  });
});

describe("sendhook migrate", () => {
  it("reports an up-to-date database and prints nothing on stdout", async () => {
    const { exitCode, stdout, stderr } = await sendhook(["migrate"]);
    expect(exitCode).toBe(0);
    expect(stdout).toBe("");
    expect(stderr).toBe("The database is up to date.\n");
  });
});

describe("the command line", () => {
  it.each([
    [["deploy"], "Unknown command"],
    [["init", "--sluggish", "x"], "--sluggish"],
    [["init", "--slug"], "--slug"],
    [["init", "--slug", "Not Valid"], "--slug must be"],
    [["init", "--name", ""], "--name must be"],
    [["migrate", "now"], "now"],
  ])(
    "refuses `sendhook %j` with exit code 2 and the usage",
    async (args, problem) => {
      const { exitCode, stdout, stderr } = await sendhook(args);
      expect(exitCode).toBe(2);
      expect(stdout).toBe("");
      expect(stderr).toContain(problem);
      expect(stderr).toContain("Usage: sendhook <command>");
    },
  );

  it("prints the usage on stdout for --help", async () => {
    for (const args of [[], ["--help"], ["init", "-h"]]) {
      const { exitCode, stdout } = await sendhook(args);
      expect(exitCode).toBe(0);
      expect(stdout).toContain("Usage: sendhook <command>");
    }
  });

  it("fails with exit code 1 and names DATABASE_URL when it's missing", async () => {
    const { exitCode, stdout, stderr } = await sendhook(["migrate"], {});
    expect(exitCode).toBe(1);
    expect(stdout).toBe("");
    expect(stderr).toContain("DATABASE_URL is required");
  });

  it("fails with exit code 1, without printing the password, when the database can't be reached", async () => {
    const { exitCode, stderr } = await sendhook(["migrate"], {
      DATABASE_URL: "postgres://sendhook:hunter2-secret@127.0.0.1:1/sendhook",
    });
    expect(exitCode).toBe(1);
    expect(stderr).toMatch(/^sendhook: .+/);
    expect(stderr).not.toContain("hunter2-secret");
  });
});
