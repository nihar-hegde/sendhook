import { isId, SendhookError, type DeliveryId } from "@sendhook/core";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "./client.ts";

// Engine operations (spec §8, the M2 plan's D5): the delivery engine's own reads and
// writes on `deliveries`. They are the third kind of unscoped data access, after
// `ensureProject` and `lookupApiKey`. A worker serves every project and tenant, so no
// scope can come from a caller's credentials. To keep the exception small, they live in
// this one module, behind the `@sendhook/db/engine` entry point, and only the queue and
// the worker import it.

/**
 * The channel that wakes workers (spec §8). Ingest notifies it in the transaction that
 * creates deliveries, so Postgres sends the notification when that transaction commits.
 */
export const deliveriesChannel = "sendhook_deliveries";

/**
 * A delivery leased to one worker. `lockToken` is the fencing token: the worker's write
 * of the result (spec §8, step 5) only lands while the row still carries this token, so a
 * worker whose lease ran out can't overwrite the result of the worker that took over.
 */
export interface Claim {
  readonly id: DeliveryId;
  readonly lockToken: string;
}

const claimedRows = z.array(
  z.object({ id: z.string(), lock_token: z.string() }),
);

/**
 * Leases up to `max` deliveries that are due to `workerId` for 60 seconds, oldest due
 * first, and gives each a fresh `lockToken`.
 *
 * Due means `pending`, `next_attempt_at` reached, and no lease, or one that has run out.
 * An expired lease is how a crashed worker's deliveries come back: no sweeper is needed.
 *
 * Why it is written this way:
 * - `FOR UPDATE SKIP LOCKED`: rows another worker is claiming at this moment are skipped
 *   instead of waited for, so workers never queue behind each other.
 * - If a row is claimed by another worker between our scan and our lock, Postgres checks
 *   the WHERE clause again on the newer row. Its lease is then in the future, so the row
 *   drops out. That is why two workers can't hold the same delivery.
 * - The rows are picked in a `MATERIALIZED` CTE, which runs once. Written as
 *   `WHERE id IN (subquery)`, the planner may run the subquery more than once, and with
 *   `SKIP LOCKED` a later run can pick different rows, so more than `max` could be leased.
 * - The lease and the due check use the database's `now()`, so workers on hosts whose
 *   clocks disagree still agree on when a lease runs out (CLAUDE.md → Boundaries).
 * - `updated_at` stays as it is: a lease is the queue's bookkeeping, not a change to the
 *   delivery. The result's write updates it.
 *
 * The scan is served by the partial index `deliveries_due_idx` (pending rows ordered by
 * `next_attempt_at`).
 */
export async function claimDeliveries(
  db: Database,
  workerId: string,
  max: number,
): Promise<Claim[]> {
  const result = await db.execute(sql`
    with due as materialized (
      select id
      from sendhook.deliveries
      where status = 'pending'
        and next_attempt_at <= now()
        and (locked_until is null or locked_until < now())
      order by next_attempt_at
      limit ${max}
      for update skip locked
    )
    update sendhook.deliveries as delivery
    set locked_until = now() + interval '60 seconds',
        locked_by = ${workerId},
        lock_token = gen_random_uuid()
    from due
    where delivery.id = due.id
    returning delivery.id, delivery.lock_token
  `);
  const parsed = claimedRows.safeParse(result.rows);
  const claims = parsed.success
    ? parsed.data.flatMap(({ id, lock_token: lockToken }) =>
        isId("del", id) ? [{ id, lockToken }] : [],
      )
    : [];
  if (claims.length !== result.rows.length) {
    throw new SendhookError(
      "internal_error",
      "The claim returned rows that are not leased deliveries.",
    );
  }
  return claims;
}
