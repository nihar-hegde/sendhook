import { migrate, type createPool } from "@sendhook/db";
import type { Output } from "../output.ts";

/**
 * Applies the embedded migrations. The runner takes an advisory lock, so this is safe to
 * run from several deploy jobs or pods at once, and it refuses to run if an applied
 * migration was changed (spec §4).
 */
export async function migrateCommand(
  pool: ReturnType<typeof createPool>,
  stderr: Output,
): Promise<void> {
  const { applied, unknown } = await migrate(pool);
  stderr.write(
    applied.length === 0
      ? "The database is up to date.\n"
      : `Applied ${applied.length} migration${applied.length === 1 ? "" : "s"}: ${applied.join(", ")}.\n`,
  );
  if (unknown.length > 0) {
    // Normal during a rolling deploy: a newer version got there first.
    stderr.write(
      `The database also has migrations this version doesn't know (${unknown.join(", ")}); a newer version applied them.\n`,
    );
  }
}
