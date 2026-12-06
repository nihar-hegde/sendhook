# 0003. Own Postgres schema and our own migration runner

- Status: Accepted. How migrations ship is superseded by ADR 0011 (embedded in code, not shipped as files).
- Date: 2026-11-29

## Context
In library mode, our tables live in the operator's database, and names like `messages`, `tenants` and `endpoints` will collide. Several pods often call `migrate()` at the same moment on boot. Migrations are a public contract that must never change once released. Drizzle 1.0 (still a release candidate as of 2026-11) changes drizzle-kit's migration folder format.

## Decision
- Every table lives in the Postgres schema `sendhook` (`pgSchema('sendhook')`).
- drizzle-kit only generates SQL. The files are committed and shipped inside the `sendhook` package.
- A small runner in `packages/db` applies them under `pg_advisory_lock`, one transaction per file. It records each file's SHA-256 checksum in `sendhook.schema_migrations` and refuses to run if an applied file's checksum has changed.
- Drizzle ORM stays on the stable 0.45.x line until 1.0 is stable.

## Consequences
- No table-name collisions; `DROP SCHEMA sendhook CASCADE` cleanly uninstalls.
- Concurrent boots are safe, and editing a released migration fails loudly.
- We maintain about 100 lines of runner code and its integration test.
- Drizzle format changes can't break installs that are already migrated.
