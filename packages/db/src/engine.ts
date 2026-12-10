import {
  assertNever,
  isId,
  newId,
  nextDeliveryStatus,
  SendhookError,
  type AttemptOutcome,
  type DeliveryId,
  type DeliveryStatus,
  type EndpointId,
  type EndpointStatus,
  type MessageId,
  type ProjectId,
  type TenantId,
} from "@sendhook/core";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "./client.ts";
import { attempts, deliveries, endpoints, messages } from "./schema/index.ts";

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

/** What a worker needs to send one delivery. */
export interface DeliveryToSend {
  readonly id: DeliveryId;
  readonly projectId: ProjectId;
  readonly tenantId: TenantId;
  readonly messageId: MessageId;
  readonly endpointId: EndpointId;
  readonly eventType: string;
  /** The stored payload text (ADR 0013), spliced into the body as is. */
  readonly payload: string;
  /** When the event was accepted: the body's `timestamp`. */
  readonly acceptedAt: Date;
  readonly endpoint: {
    readonly url: string;
    readonly status: EndpointStatus;
    /** Decrypts with the endpoint's ID as context (spec §4). Never log it. */
    readonly secretEncrypted: string;
  };
}

/**
 * Reads a claimed delivery with its message and endpoint, in one statement.
 *
 * Returns `undefined` if the claim no longer holds: the lease passed to another worker
 * (the lock token changed), or the delivery is gone (its tenant or endpoint was deleted).
 * The worker then drops it; whoever holds it now will deliver it.
 *
 * The joins need no tenant condition: the composite foreign keys on `deliveries` already
 * pin its message and endpoint to its tenant (guarantee 3).
 */
export async function loadDelivery(
  db: Database,
  claim: Claim,
): Promise<DeliveryToSend | undefined> {
  const [row] = await db
    .select({
      id: deliveries.id,
      projectId: deliveries.projectId,
      tenantId: deliveries.tenantId,
      messageId: deliveries.messageId,
      endpointId: deliveries.endpointId,
      eventType: messages.eventType,
      payload: messages.payload,
      acceptedAt: messages.createdAt,
      endpoint: {
        url: endpoints.url,
        status: endpoints.status,
        secretEncrypted: endpoints.secretEncrypted,
      },
    })
    .from(deliveries)
    .innerJoin(messages, eq(messages.id, deliveries.messageId))
    .innerJoin(endpoints, eq(endpoints.id, deliveries.endpointId))
    .where(
      and(
        eq(deliveries.id, claim.id),
        eq(deliveries.lockToken, claim.lockToken),
      ),
    )
    .limit(1);
  return row;
}

/**
 * Hands a delivery back without trying it: it becomes due again `delaySeconds` from now
 * and its lease is released. No attempt is recorded and none is counted (the M2 plan's
 * D8: an endpoint that isn't `active`).
 *
 * Fenced like every write of a claimed delivery: it changes nothing unless the row still
 * carries this claim's lock token. Returns whether it did.
 */
export async function postponeDelivery(
  db: Database,
  claim: Claim,
  delaySeconds: number,
): Promise<boolean> {
  const updated = await db
    .update(deliveries)
    .set({
      nextAttemptAt: sql`now() + make_interval(secs => ${delaySeconds})`,
      ...releasedLease,
    })
    .where(
      and(
        eq(deliveries.id, claim.id),
        eq(deliveries.lockToken, claim.lockToken),
      ),
    )
    .returning({ id: deliveries.id });
  return updated.length > 0;
}

/** One try, as the worker made it. */
export interface NewAttempt {
  /** When the request started, by the worker's clock. */
  readonly startedAt: Date;
  readonly durationMs: number;
  /** The headers that were sent. They carry the signature, never the secret. */
  readonly requestHeaders: Readonly<Record<string, string>>;
  readonly outcome: AttemptOutcome;
}

export type RecordedAttempt =
  /** The attempt is stored and the delivery moved on to `status`; the lease is released. */
  | {
      readonly kind: "recorded";
      readonly attemptNo: number;
      readonly status: DeliveryStatus;
    }
  /**
   * The attempt is stored and counted, but another worker holds the delivery now, so
   * its status is that worker's to set. Worth a `warn`: the receiver may get the event
   * twice (guarantee 2 allows it).
   */
  | { readonly kind: "lease_lost"; readonly attemptNo: number }
  /** The delivery was deleted with its tenant or endpoint while the try was in flight. */
  | { readonly kind: "delivery_gone" };

// Milestone 2 makes one attempt per delivery (the plan's D2). M3 raises the budget to 8
// and adds the backoff between attempts.
const attemptBudget = 1;

/**
 * Stores one try and moves the delivery on (spec §8, steps 5 and 6), in one short
 * transaction.
 *
 * The delivery row is locked first, and the attempt takes the number after
 * `attempt_count`. While the lock is held no other worker can take the same number, and
 * `attempts_delivery_attempt_unique` refuses a duplicate anyway.
 *
 * Then it is fenced by the lock token (the plan's D7):
 * - **The token still matches:** set the status from the outcome table, count the
 *   attempt and release the lease, so a delivery that is due again (M3's retries, D8's
 *   push-back) can be claimed at once instead of after its lease runs out. This holds
 *   even if the lease ran out meanwhile: nobody claimed the delivery, so the result is
 *   still ours to write.
 * - **The token changed:** another worker claimed the delivery after our lease ran out.
 *   The attempt is still stored, because the request may really have reached the
 *   receiver, and it is still counted, or that worker's attempt would take the same
 *   number. Nothing else changes: the status and the lease belong to the other worker.
 */
export async function recordAttempt(
  db: Database,
  claim: Claim,
  attempt: NewAttempt,
): Promise<RecordedAttempt> {
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select({
        attemptCount: deliveries.attemptCount,
        lockToken: deliveries.lockToken,
      })
      .from(deliveries)
      .where(eq(deliveries.id, claim.id))
      .for("update");
    if (current === undefined) {
      return { kind: "delivery_gone" };
    }

    const attemptNo = current.attemptCount + 1;
    await tx.insert(attempts).values({
      id: newId("att"),
      deliveryId: claim.id,
      attemptNo,
      startedAt: attempt.startedAt,
      durationMs: attempt.durationMs,
      requestHeaders: attempt.requestHeaders,
      ...outcomeColumns(attempt.outcome),
    });

    if (current.lockToken !== claim.lockToken) {
      await tx
        .update(deliveries)
        .set({ attemptCount: attemptNo })
        .where(eq(deliveries.id, claim.id));
      return { kind: "lease_lost", attemptNo };
    }

    const status = nextDeliveryStatus(
      attempt.outcome,
      attemptBudget - attemptNo,
    );
    await tx
      .update(deliveries)
      .set({
        status,
        attemptCount: attemptNo,
        lastAttemptAt: attempt.startedAt,
        ...releasedLease,
      })
      .where(eq(deliveries.id, claim.id));
    return { kind: "recorded", attemptNo, status };
  });
}

const releasedLease = {
  lockedUntil: null,
  lockedBy: null,
  lockToken: null,
} as const;

/** The attempt columns one outcome fills; the others stay null. */
function outcomeColumns(outcome: AttemptOutcome) {
  switch (outcome.kind) {
    case "response":
      return {
        responseStatus: outcome.status,
        responseHeaders: outcome.headers,
        responseBody: outcome.body,
      };
    case "error":
      return { errorCode: outcome.code, errorMessage: outcome.message };
    default:
      return assertNever(outcome);
  }
}
