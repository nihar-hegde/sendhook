# 0017. Transaction helpers in milestone 2: Kysely and postgres.js tested now, Prisma later

- Status: Accepted
- Date: 2026-12-06

## Context
Spec §5 promises `send(…, { tx })` through a `SqlExecutor`, with helpers `fromDrizzle`, `fromPrisma`, `fromKysely` and `fromPostgresJs`, each with an integration test for commit and rollback. The helpers take the caller's transaction structurally and import none of those libraries, so nothing is added to what `sendhook` ships. The tests do need the real libraries, and none of the three is on the approved list (`drizzle-orm` and `pg` are).

Facts from the npm registry on 2026-12-06:

| Package | Version (published) | License | Maintainers | Install scripts | Packages added | Weekly downloads | Provenance |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `kysely` | 0.29.9 (2026-11-12) | MIT | 2 | none | 1 | 33.8 M | yes |
| `postgres` (postgres.js) | 4.2.0 (2026-11-29) | Unlicense | 1 | none | 1 | 40.9 M | no |
| `prisma` + `@prisma/client` + `@prisma/adapter-pg` | 8.0.0-rc.40 / 7.10.1 / 7.10.1 | Apache-2.0 | 1 to 4 | none of their own; `esbuild` in the tree has one | 348 | 26.7 M / 25.4 M / 11.2 M | yes |

Notes on the table:
- `prisma`'s `latest` tag currently points at a release candidate of a new major, while the client and adapter are still 7.10.1.
- `npm` reported one high-severity advisory in the Prisma tree. It hasn't been looked into.
- A Prisma test also needs a schema file and a `prisma generate` step before the tests run.
- The Unlicense is a public-domain dedication. It is more permissive than MIT, but it isn't on CLAUDE.md's list (MIT, Apache-2.0, BSD, ISC).

## Decision
- **Milestone 2 ships** `SqlExecutor`, `fromDrizzle`, `fromKysely` and `fromPostgresJs`. A node-postgres `PoolClient` satisfies `SqlExecutor` as it is. Each of the four paths gets the commit and rollback test.
- **Approve as dev-only test dependencies:** `kysely` and `postgres`, pinned through the catalog. `postgres` is a recorded exception to the license list, on the grounds that it never ships and its license asks for nothing.
- **`fromPrisma` waits.** It comes back as its own proposal before 0.1.0, once Prisma 8 is stable and the advisory has been read. Spec §5 keeps listing it, marked as arriving before 0.1.0.
- **A rule that makes the wait safe:** the ingest statements bind only strings. With ADRs 0013 and 0014 that is already true (text IDs, text payload, `now()` in SQL), so no statement depends on how a driver encodes `uuid`, `jsonb`, arrays or dates.

## Consequences
- Two packages are added to the dev tree, with no transitive dependencies and no install scripts.
- `postgres` has a single maintainer and publishes without provenance. The lockfile, the release-age gate and the fact that it runs only in tests bound that risk.
- Prisma users can't use `{ tx }` until the helper lands. They can still pass a node-postgres client, or call `send` outside their transaction.
- If Prisma's raw queries turn out to need something the `SqlExecutor` shape can't give, we learn that later than the others. `$queryRawUnsafe(text, ...params)` returning rows fits the interface on paper.
