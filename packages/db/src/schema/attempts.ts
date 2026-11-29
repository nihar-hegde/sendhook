import type { AttemptId, DeliveryId } from "@sendhook/core";
import { sql } from "drizzle-orm";
import {
  check,
  integer,
  jsonb,
  text,
  timestamp,
  unique,
} from "drizzle-orm/pg-core";
import { deliveries } from "./deliveries.ts";
import { sendhook } from "./sendhook-schema.ts";

/** One row per HTTP try. Kept after a replay, so the history is complete. */
export const attempts = sendhook.table(
  "attempts",
  {
    id: text().$type<AttemptId>().primaryKey(),
    deliveryId: text()
      .$type<DeliveryId>()
      .notNull()
      .references(() => deliveries.id, { onDelete: "cascade" }),
    attemptNo: integer().notNull(),
    startedAt: timestamp({ withTimezone: true, mode: "date" }).notNull(),
    durationMs: integer().notNull(),
    /** Never includes the signing secret. */
    requestHeaders: jsonb().$type<Readonly<Record<string, string>>>().notNull(),
    responseStatus: integer(),
    responseHeaders: jsonb().$type<Readonly<Record<string, string>>>(),
    /** Receiver-controlled text, truncated to 4 KB. Shown as plain text only. */
    responseBody: text(),
    errorCode: text(),
    errorMessage: text(),
  },
  (table) => [
    unique("attempts_delivery_attempt_unique").on(
      table.deliveryId,
      table.attemptNo,
    ),
    check("attempts_attempt_no_check", sql`${table.attemptNo} >= 1`),
    check("attempts_duration_check", sql`${table.durationMs} >= 0`),
    check(
      "attempts_response_body_check",
      sql`octet_length(${table.responseBody}) <= 4096`,
    ),
  ],
);
