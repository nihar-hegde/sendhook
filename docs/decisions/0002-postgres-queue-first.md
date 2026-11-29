# 0002. Our own Postgres queue first; Redis Streams after 0.1.0

- Status: Accepted
- Date: 2026-11-29

## Context
The pitch is "no extra service": the smallest setup should need only Postgres. `FOR UPDATE SKIP LOCKED` with leases handles thousands of claims per second. Off-the-shelf Postgres job queues (pg-boss, graphile-worker) keep their own jobs table, which would duplicate the state in `deliveries`. Shipping two queue backends before the first release roughly doubles the reliability work in milestone 3.

## Decision
- The `deliveries` table is the queue (`PostgresQueue`). Leases carry a fencing token (`lock_token`). Workers wake with LISTEN/NOTIFY and poll as a fallback.
- 0.1.0 ships with Postgres only. `RedisStreamsQueue` follows in 0.2 behind the same `Queue` interface, then `RustRedisQueue`.
- No BullMQ, pg-boss or graphile-worker.

## Consequences
- One code path to harden and chaos-test before launch.
- The `Queue` interface must stay backend-neutral from day one, so Redis slots in without API changes.
- LISTEN needs a direct, non-pooled connection (`SENDHOOK_DATABASE_DIRECT_URL`); behind a transaction-mode pooler, workers only poll.
