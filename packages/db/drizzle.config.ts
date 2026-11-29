import { defineConfig } from "drizzle-kit";

// drizzle-kit only *generates* SQL here (`pnpm db:generate`). Our own runner applies it
// (src/migrate.ts, ADR 0003), so no database credentials are needed.
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/schema/index.ts",
  out: "./migrations",
  casing: "snake_case",
  strict: true,
});
