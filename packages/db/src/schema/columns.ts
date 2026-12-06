import { sql, type SQL } from "drizzle-orm";
import { timestamp } from "drizzle-orm/pg-core";

// Column builders shared by every table. Each call returns a new builder, so tables never
// share column instances. With `casing: "snake_case"`, a property named `createdAt`
// becomes the column `created_at`.

/** `timestamptz NOT NULL DEFAULT now()`. Read back as a JS `Date` in UTC. */
export function createdAt() {
  return timestamp({ withTimezone: true, mode: "date" }).notNull().defaultNow();
}

/** Like `createdAt`, and set to the database's `now()` on every Drizzle update. */
export function updatedAt() {
  return timestamp({ withTimezone: true, mode: "date" })
    .notNull()
    .defaultNow()
    .$onUpdate(() => sql`now()`);
}

/** A nullable `timestamptz`, e.g. `revoked_at`. */
export function optionalTimestamp() {
  return timestamp({ withTimezone: true, mode: "date" });
}

const sqlWordPattern = /^[a-z-]+$/;

/**
 * Renders a CHECK constraint's value list, `('a', 'b')`, from one of the domain constant
 * arrays in @sendhook/core. That array stays the single source of truth. `sql.raw` is
 * safe here only because the values are compile-time constants, and the pattern check
 * refuses anything else (CLAUDE.md → Boundaries and data).
 */
export function sqlValueList(values: readonly string[]): SQL {
  for (const value of values) {
    if (!sqlWordPattern.test(value)) {
      throw new Error(`Refusing to inline "${value}" into SQL.`);
    }
  }
  return sql.raw(`(${values.map((value) => `'${value}'`).join(", ")})`);
}
