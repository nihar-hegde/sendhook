import { randomBytes } from "node:crypto";
import { SendhookError, type SqlExecutor } from "@sendhook/core";

// Adapters from the caller's own transaction to the `SqlExecutor` that `send(…, { tx })`
// runs on (spec §5, ADR 0017). Each takes the transaction by shape: a minimal interface
// naming the one method we call, with no import from Drizzle, Kysely or postgres.js, so
// `sendhook` ships none of them and they stay the caller's own dependencies. The tests
// pass the real transactions, which keeps these interfaces honest at compile time.
//
// Every statement the library runs binds strings only and reads one column, `id`
// (see `ingest.ts`), so no adapter depends on how a driver encodes values.

/** Drizzle's `tx.execute(query)` turns `query.getSQL()` into text and values. */
interface DrizzleQuery {
  getSQL(): {
    toQuery(config: never): { sql: string; params: unknown[] };
  };
}

/** The part of a Drizzle transaction `fromDrizzle` uses. */
interface DrizzleTransaction {
  // `string` is in the union only because Drizzle's own signature accepts one, and a
  // method parameter must then be assignable in one direction.
  execute(query: DrizzleQuery | string): PromiseLike<unknown>;
}

/** What Kysely reads from a compiled query: the same fields as `CompiledQuery.raw`. */
interface KyselyCompiledQuery {
  readonly sql: string;
  readonly parameters: readonly unknown[];
  readonly query: {
    readonly kind: "RawNode";
    readonly sqlFragments: readonly string[];
    readonly parameters: readonly [];
  };
  readonly queryId: { readonly queryId: string };
}

/** The part of a Kysely transaction `fromKysely` uses. */
interface KyselyTransaction {
  executeQuery(query: KyselyCompiledQuery): PromiseLike<unknown>;
}

/** The part of a postgres.js transaction (`sql.begin`'s `tx`) `fromPostgresJs` uses. */
interface PostgresJsTransaction {
  // postgres.js types its parameters as a closed union of what it can encode. Strings are
  // the part of it the library uses, so strings are what this accepts (see `onlyStrings`).
  unsafe(text: string, params: string[]): PromiseLike<unknown>;
}

/**
 * Runs the library's statements in a Drizzle transaction, on node-postgres or postgres.js.
 *
 * @example
 * await db.transaction(async (tx) => { await sendhook.send(event, { tx: fromDrizzle(tx) }); });
 */
export function fromDrizzle(tx: DrizzleTransaction): SqlExecutor {
  return {
    query: async (text, params) =>
      toResult(
        await tx.execute({
          getSQL: () => ({ toQuery: () => ({ sql: text, params }) }),
        }),
      ),
  };
}

/**
 * Runs the library's statements in a Kysely transaction.
 *
 * @example
 * await db.transaction().execute(async (trx) => { await sendhook.send(event, { tx: fromKysely(trx) }); });
 */
export function fromKysely(trx: KyselyTransaction): SqlExecutor {
  return {
    query: async (text, params) =>
      toResult(
        await trx.executeQuery({
          sql: text,
          parameters: params,
          query: { kind: "RawNode", sqlFragments: [text], parameters: [] },
          queryId: { queryId: randomQueryId() },
        }),
      ),
  };
}

/**
 * Runs the library's statements in a postgres.js transaction. The values are bound as
 * parameters; `unsafe` only means the text isn't a template literal.
 *
 * @example
 * await sql.begin(async (tx) => { await sendhook.send(event, { tx: fromPostgresJs(tx) }); });
 */
export function fromPostgresJs(sql: PostgresJsTransaction): SqlExecutor {
  return {
    query: async (text, params) =>
      toResult(await sql.unsafe(text, onlyStrings(params))),
  };
}

/**
 * The library binds strings only (ADR 0017), so this never fails today. It is a check,
 * not a conversion: a value of another type would be encoded by the driver in a way we
 * didn't choose, and the message names none.
 */
function onlyStrings(params: readonly unknown[]): string[] {
  const strings: string[] = [];
  for (const param of params) {
    if (typeof param !== "string") {
      throw new SendhookError(
        "internal_error",
        "Sendhook bound a value that isn't a string.",
      );
    }
    strings.push(param);
  }
  return strings;
}

/** Kysely only uses the ID to match a query to its plugins' state. */
function randomQueryId(): string {
  return randomBytes(4).toString("hex");
}

/**
 * node-postgres and Drizzle's node-postgres driver answer `{ rows }`; postgres.js answers
 * the rows themselves, as an array. Anything else is a driver we don't know, and the
 * message names no value: it could be a row.
 */
function toResult(result: unknown): { rows: unknown[] } {
  if (Array.isArray(result)) {
    const rows: unknown[] = result;
    return { rows: [...rows] };
  }
  if (
    typeof result === "object" &&
    result !== null &&
    "rows" in result &&
    Array.isArray(result.rows)
  ) {
    return { rows: result.rows };
  }
  throw new SendhookError(
    "internal_error",
    "The transaction returned a result Sendhook can't read.",
  );
}
