import { createDatabase, type createPool } from "@sendhook/db";
import {
  createApiKeyService,
  createProjectService,
  type Caller,
} from "sendhook/internals";
import type { Io } from "../output.ts";
import { migrateCommand } from "./migrate.ts";

export interface InitOptions {
  readonly slug: string;
  /** Used only if the project is created. An existing project keeps its name. */
  readonly projectName: string;
}

/**
 * First-time setup: migrate, make sure the project exists, then mint an API key and print
 * it. Running it again is safe and gives a new key for the same project. That's how to get
 * another key before the admin API exists (M4).
 *
 * The key is printed once, on stdout, and never again: only its hash is stored.
 */
export async function initCommand(
  pool: ReturnType<typeof createPool>,
  io: Io,
  options: InitOptions,
): Promise<void> {
  await migrateCommand(pool, io.stderr);

  const db = createDatabase(pool);
  const { project, created } = await createProjectService(db).ensure({
    slug: options.slug,
    name: options.projectName,
  });
  io.stderr.write(
    created
      ? `Created the project "${project.slug}" (${project.id}).\n`
      : `Using the existing project "${project.slug}" (${project.id}).\n`,
  );

  // The CLI's audit trail is its stderr: one line per security-relevant change, IDs only.
  const apiKeys = createApiKeyService(db, (event) => {
    io.stderr.write(
      `audit: ${event.action} ${event.targetId} in ${event.projectId} by ${event.actor.kind}\n`,
    );
  });
  const caller: Caller = { projectId: project.id, actor: { kind: "cli" } };
  const apiKey = await apiKeys.create(caller, {
    name: "Created by sendhook init",
  });
  io.stderr.write(
    `New API key ${apiKey.prefix}… below. It's shown only this once: store it now.\n`,
  );
  io.stdout.write(`${apiKey.key}\n`);
}
