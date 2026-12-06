# 0016. `deliveries` carries its project; `attempts` stays under its delivery

- Status: Accepted
- Date: 2026-12-06

## Context
Every project- or tenant-scoped read goes through the scoped data-access layer (`forProject`, `forTenant`). Two tables don't carry the column their scope filters on:
- `deliveries` has `tenant_id` but no `project_id`. An operator API key is project-scoped, so `GET /v1/deliveries` without a tenant filter, and the dashboard's delivery and dead-letter lists, are project-wide. Without the column no index can return a project's newest deliveries directly: Postgres has to join through `tenants` and discard other projects' rows as it goes.
- `attempts` has neither. It hangs off its delivery through `delivery_id` alone.

Both columns would be copies of something the row's parent already says. A copy is worth having when a query needs to filter or sort on it, and it needs a foreign key to stay honest.

## Decision
- **`deliveries` gets `project_id`** (not null), pinned by a composite foreign key `(project_id, tenant_id)` → `tenants (project_id, id)`, whose unique target already exists. The ingest statement writes it from milestone 2 on.
- **The `(project_id, id)` index is added with the first project-wide list**, not in milestone 2. Nothing in milestone 2 reads deliveries project-wide, and an index on the queue table costs every insert.
- **`attempts` gets no scope column.** An attempt has exactly one parent, so there is no mismatch for a composite key to prevent, and the API only ever returns attempts as part of one delivery. Instead:
  - the scoped layer has no attempts repository; attempts come back only from the scoped delivery read, which checks the scope on the delivery in the same statement;
  - the isolation suite reads another tenant's delivery and expects 404, attempts included.

## Consequences
- Each delivery row grows by about 32 bytes, and each delivery insert makes one more foreign-key check. The message insert in the same transaction has already locked that tenant row, so the check is a cached index lookup.
- Project-wide lists can be indexed when they arrive, without a backfill.
- `attempts`, the largest table, stays as narrow as it is.
- The rule "attempts only through their delivery" lives in code and a test, not in the schema. If a query over a tenant's attempts is ever needed on its own (a success rate, say), it joins through `deliveries`, or the column is added then with a backfill.
- `messages` already has `project_id`. Its `(project_id, id)` index arrives with the first project-wide event list (the dashboard, M4).
