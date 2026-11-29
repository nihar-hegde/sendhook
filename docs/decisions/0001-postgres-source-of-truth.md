# 0001. Postgres is the single source of truth

- Status: Accepted
- Date: 2026-11-29

## Context
A webhook system must not lose accepted events, and our users already run Postgres. A queue such as Redis is fast, but it isn't durable in the same way, and two stores that both hold state drift apart after crashes.

## Decision
Every message, delivery and attempt is written to Postgres before it's acknowledged. A queue carries delivery IDs and timing only, never payloads. A delivery's state changes only in Postgres.

## Consequences
- Flushing or losing Redis loses no data; a sweeper re-enqueues from Postgres.
- Postgres write throughput is the ceiling. k6 measures it, and the README publishes the numbers.
- Every queue backend needs a recovery path that rebuilds from Postgres.
