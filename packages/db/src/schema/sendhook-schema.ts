import { pgSchema } from "drizzle-orm/pg-core";

/**
 * Every Sendhook table lives in the Postgres schema `sendhook`, never `public`, so library
 * mode can't collide with the operator's own tables (ADR 0003).
 */
export const sendhook = pgSchema("sendhook");
