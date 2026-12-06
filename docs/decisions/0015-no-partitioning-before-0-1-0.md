# 0015. No table partitioning in 0.1.0

- Status: Accepted
- Date: 2026-12-06

## Context
Spec §15 asks whether `attempts` (and maybe `messages`) should be partitioned by time, so retention can drop a whole partition instead of deleting rows. `attempts` is the largest table: up to eight rows per delivery, each with headers and up to 4 KB of response body.

What partitioning would need:
- Every primary key and unique constraint on a partitioned table must include the partition key. `attempts` would lose `unique (delivery_id, attempt_no)` as written, which is the backstop against recording the same attempt twice.
- Something must create future partitions ahead of time. If it fails, inserts fail or pile into a default partition. That is a new failure mode on the record step, and with no extensions allowed (spec §4) we would write and test that job ourselves.
- drizzle-kit can't express partitioned tables, so these migrations would be hand-written and the schema snapshot would no longer describe the table.
- The saving is partial. `messages` and `deliveries` would still be deleted row by row, and `deliveries` can't reasonably be partitioned: it is the queue.

What plain deletes cost: `attempts` is append-only and retention removes the oldest rows. That is the case Postgres handles best. The freed pages sit together at the old end of the heap and of the time-ordered indexes, and autovacuum hands them back for reuse.

## Decision
No table is partitioned in 0.1.0. Retention deletes in batches, as spec §4 already describes.

One checkpoint: the M6 k6 runs include a retention run at the target ingest rate. If batched deletes can't keep up, or bloat grows without bound, this decision is reopened before 0.1.0, while the schema can still change.

## Consequences
- The schema stays fully described by Drizzle, and the record step gains no new way to fail.
- Retention costs write I/O in proportion to the rows it removes, and needs autovacuum to keep up. Both get a metric (spec §12).
- Partitioning `attempts` after 0.1.0 is possible but not free: the existing table can be attached as the first partition of a new parent, and its keys have to change first.
