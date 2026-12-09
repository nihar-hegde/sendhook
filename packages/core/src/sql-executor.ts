/**
 * Anything that can run one parameterized SQL statement and give back its rows (spec §5).
 *
 * It is how `send(…, { tx })` joins the caller's own transaction: Sendhook hands its
 * statements to the executor as text and values, so it never depends on the caller's
 * driver or ORM. A node-postgres client satisfies it as it is.
 *
 * Rows are `unknown` on purpose. They come from a driver Sendhook didn't choose, so
 * whoever reads them parses them first.
 */
export interface SqlExecutor {
  query(text: string, params: unknown[]): Promise<{ rows: unknown[] }>;
}
