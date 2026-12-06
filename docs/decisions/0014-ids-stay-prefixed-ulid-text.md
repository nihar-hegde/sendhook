# 0014. IDs stay prefixed ULIDs in `text` columns

- Status: Accepted
- Date: 2026-12-06

## Context
Spec §15 asks whether to keep prefixed ULIDs as `text` (`del_01JD8X…`, 30 to 31 characters) or to store UUIDv7 in `uuid` columns (16 bytes) and add the prefix only at the API edge. The API format would be the same either way: a ULID and a UUIDv7 are both 128 bits with the timestamp first, so the edge could print either as the same 26 characters. This is a storage decision only.

What `uuid` would buy: ID index entries shrink by roughly 40%. A `deliveries` row carries four IDs and four of its five indexes are keyed on them, which by estimate (not measured) comes to about 230 bytes of index per row as text against about 135 as `uuid`, plus 60 bytes of heap. At 10 million retained deliveries that is about 1.5 GB. Comparisons are also cheaper.

What it would cost:
- A codec on every ID column (strip the prefix and decode on the way in, encode and add it on the way out). Drizzle applies it to query-builder comparisons but not to values inside raw `sql` templates, which the queue's claim statement uses.
- The database and everything else would show different strings. A `del_…` from a log line or a support ticket could no longer be pasted into `psql`.
- In `{ tx }` mode, statements run through the operator's driver. Some drivers send a string parameter typed as `text`, and Postgres won't compare `uuid` with `text` without a cast in the SQL. Text IDs need no casts anywhere.
- Milestone 1 already built and tested the text form: the branded ID types, `isId` / `parseId`, the typed ID columns and keyset pagination on `id`.

## Decision
Keep IDs as prefixed ULIDs in `text` columns, exactly as milestone 1 built them. The stored form is the API form.

## Consequences
- One string identifies a row everywhere: API, logs, audit lines, error details and SQL.
- ID indexes are about 1.7 times the size they would be as `uuid`. For an operator at 100 deliveries a second with 30-day retention that is tens of gigabytes, and the first lever is a shorter retention.
- Changing this after 0.1.0 means rewriting every table through expand, backfill and contract. We accept that.
- Text comparison follows the database's collation. ULIDs use only digits and uppercase letters at a fixed length, so every common collation orders them the way bytes do, and pagination is unaffected. If the k6 runs in M6 show ID comparisons costing real time, switch the ID columns to `COLLATE "C"` before 0.1.0. Drizzle 0.45 has no collation option, so that would be a custom column type.
