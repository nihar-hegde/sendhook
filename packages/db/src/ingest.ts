import {
  isId,
  newId,
  SendhookError,
  type EndpointId,
  type Id,
  type IdPrefix,
  type MessageId,
  type ProjectId,
  type SqlExecutor,
  type TenantId,
} from "@sendhook/core";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { sqlBuilder } from "./client.ts";
import { onlyRow } from "./results.ts";
import { deliveries, endpoints, messages, tenants } from "./schema/index.ts";

// Ingest (spec §8, step 1): store one event, and one pending delivery for each endpoint
// that should get it.
//
// Every statement is built here, compiled to text and values, and run through a
// `SqlExecutor`. That executor is either our own transaction (`inTransaction`) or the
// caller's (`send(…, { tx })`, spec §5), so there is one copy of the SQL for both.
//
// Two rules keep this safe with a driver we didn't choose (ADR 0017):
// - Every bound value is a string. Nothing depends on how a driver encodes numbers,
//   arrays, dates or JSON.
// - Every row read back has one column, `id`. A driver that renames columns (camelCase
//   plugins) can't change that name, and the rows are parsed before use.

export interface NewEvent {
  /** The operator's own ID for the tenant. The tenant is created if it doesn't exist. */
  readonly tenantExternalId: string;
  readonly eventType: string;
  /** The JSON text to store and deliver, already serialized (ADR 0013). */
  readonly payload: string;
}

/** The channel workers listen on (spec §8). Postgres sends the notification on commit. */
const deliveriesChannel = "sendhook_deliveries";

/**
 * How many deliveries one INSERT holds. A row binds five values and a statement can bind
 * at most 65,535, so a tenant with more endpoints than that needs more than one INSERT.
 */
const deliveryBatchSize = 1000;

/**
 * Stores the event. `executor` must be inside a transaction: the message and its
 * deliveries are then saved together or not at all (guarantee 1).
 *
 * Tenant isolation (guarantee 3) rests on three things:
 * - `projectId` comes from the caller's credentials, and every statement filters on it or
 *   writes it.
 * - The tenant is looked up inside that project, and endpoints are picked by that
 *   tenant's ID. No endpoint ID comes from the caller.
 * - Whatever this code does, the composite foreign keys on `deliveries` refuse a row
 *   that pairs one tenant's message with another tenant's endpoint.
 */
export async function ingestEvent(
  executor: SqlExecutor,
  projectId: ProjectId,
  event: NewEvent,
): Promise<{ messageId: MessageId }> {
  const tenantId = await findOrCreateTenant(
    executor,
    projectId,
    event.tenantExternalId,
  );
  const endpointIds = await findMatchingEndpoints(
    executor,
    projectId,
    tenantId,
    event.eventType,
  );

  const messageId = newId("msg");
  await run(
    executor,
    sqlBuilder.insert(messages).values({
      id: messageId,
      projectId,
      tenantId,
      eventType: event.eventType,
      payload: event.payload,
    }),
  );

  // New deliveries are `pending` and due now: both are the columns' defaults.
  for (let start = 0; start < endpointIds.length; start += deliveryBatchSize) {
    const batch = endpointIds.slice(start, start + deliveryBatchSize);
    await run(
      executor,
      sqlBuilder.insert(deliveries).values(
        batch.map((endpointId) => ({
          id: newId("del"),
          projectId,
          messageId,
          endpointId,
          tenantId,
        })),
      ),
    );
  }

  if (endpointIds.length > 0) {
    await executor.query("select pg_notify($1, '')", [deliveriesChannel]);
  }
  return { messageId };
}

/**
 * The tenant's ID, creating the tenant on its first event (spec §3).
 *
 * It looks first and inserts only when there is nothing, because nearly every event is
 * for a tenant that exists. One upsert per event would rewrite the tenant row each time,
 * and a tenant's events would queue behind one another on that row's lock.
 *
 * `FOR KEY SHARE` keeps the tenant from being deleted until this transaction ends: a
 * delete waits, instead of making our inserts fail on their foreign keys. It is the same
 * lock a foreign-key check takes, so it blocks neither other sends nor ordinary updates.
 */
async function findOrCreateTenant(
  executor: SqlExecutor,
  projectId: ProjectId,
  externalId: string,
): Promise<TenantId> {
  const [existing] = readIds(
    "ten",
    await run(
      executor,
      sqlBuilder
        .select({ id: tenants.id })
        .from(tenants)
        .where(
          and(
            eq(tenants.projectId, projectId),
            eq(tenants.externalId, externalId),
          ),
        )
        .for("key share"),
    ),
  );
  if (existing !== undefined) {
    return existing;
  }
  // Another send may create the same tenant at the same moment. `DO UPDATE` changes
  // nothing, but unlike `DO NOTHING` it makes RETURNING give back the row that won.
  const created = readIds(
    "ten",
    await run(
      executor,
      sqlBuilder
        .insert(tenants)
        .values({ id: newId("ten"), projectId, externalId })
        .onConflictDoUpdate({
          target: [tenants.projectId, tenants.externalId],
          set: { externalId: sql`excluded.external_id` },
        })
        .returning({ id: tenants.id }),
    ),
  );
  return onlyRow(created, "The tenant upsert");
}

/**
 * The tenant's endpoints that should get this event: `active`, and either subscribed to
 * its type or to every type (an empty filter, spec §3).
 *
 * `FOR KEY SHARE` keeps them from being deleted before their deliveries are inserted. A
 * pause is not blocked: the worker checks the endpoint's status again before it sends.
 */
async function findMatchingEndpoints(
  executor: SqlExecutor,
  projectId: ProjectId,
  tenantId: TenantId,
  eventType: string,
): Promise<EndpointId[]> {
  return readIds(
    "ep",
    await run(
      executor,
      sqlBuilder
        .select({ id: endpoints.id })
        .from(endpoints)
        .where(
          and(
            eq(endpoints.projectId, projectId),
            eq(endpoints.tenantId, tenantId),
            eq(endpoints.status, "active"),
            // Written as SQL so that the event type, a string, is the only value bound.
            // Drizzle's array operators would bind an array.
            sql`(cardinality(${endpoints.eventTypes}) = 0 or ${eventType} = any(${endpoints.eventTypes}))`,
          ),
        )
        .for("key share"),
    ),
  );
}

/** Compiles a statement and runs it through the executor. */
function run(
  executor: SqlExecutor,
  statement: { toSQL(): { sql: string; params: unknown[] } },
): Promise<unknown> {
  const { sql: text, params } = statement.toSQL();
  return executor.query(text, params);
}

const idResult = z.object({ rows: z.array(z.object({ id: z.string() })) });

/**
 * The `id` of every row a statement returned, checked. In `{ tx }` mode the result comes
 * from the caller's driver, so it is parsed like any other outside input. A wrong shape
 * means a broken executor, not a bad request, so it is an internal error.
 */
function readIds<P extends IdPrefix>(prefix: P, result: unknown): Id<P>[] {
  const parsed = idResult.safeParse(result);
  if (parsed.success) {
    const ids = parsed.data.rows
      .map((row) => row.id)
      .filter((id): id is Id<P> => isId(prefix, id));
    if (ids.length === parsed.data.rows.length) {
      return ids;
    }
  }
  throw new SendhookError(
    "internal_error",
    `The SQL executor returned rows that are not ${prefix}_ IDs.`,
  );
}
