import { Redacted } from "@sendhook/core";
import type { DatabaseTemplate } from "@sendhook/testing";
import { createPool } from "./client.ts";
import { migrate } from "./migrate.ts";

/**
 * The one template every test file clones: prepared once per run by applying every
 * migration, then copied for each file.
 */
export const migratedTemplate: DatabaseTemplate = {
  name: "sendhook_migrated",
  prepare: async (url) => {
    const pool = createPool({
      url: new Redacted(url),
      applicationName: "sendhook-test",
      onIdleError: () => undefined,
    });
    try {
      await migrate(pool);
    } finally {
      await pool.end();
    }
  },
};
