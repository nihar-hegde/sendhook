# Architecture decision records

One file per significant decision: `NNNN-kebab-title.md`, numbered in order. Keep each one short. An accepted ADR is never edited; to change a decision, write a new ADR that supersedes it and set the old one's status to `Superseded by NNNN`.

## Template

```markdown
# NNNN. Title

- Status: Proposed | Accepted | Superseded by NNNN
- Date: YYYY-MM-DD

## Context
What forces are at play, and what problem needs a decision.

## Decision
What we will do.

## Consequences
What becomes easier, what becomes harder, and what we give up.
```

## Index

| # | Decision | Status |
| --- | --- | --- |
| [0001](0001-postgres-source-of-truth.md) | Postgres is the single source of truth | Accepted |
| [0002](0002-postgres-queue-first.md) | Our own Postgres queue first; Redis Streams after 0.1.0 | Accepted |
| [0003](0003-sendhook-schema-and-migration-runner.md) | Own Postgres schema and our own migration runner | Accepted (shipping detail superseded by 0011) |
| [0004](0004-dashboard-static-spa.md) | Dashboard and portal as a static SPA, not Next.js | Accepted |
| [0005](0005-undici-pinned-dns.md) | undici with SSRF-validated, pinned DNS for delivery | Accepted |
| [0006](0006-opaque-session-tokens.md) | Opaque, revocable session tokens instead of JWTs | Accepted |
| [0007](0007-single-server-app-with-roles.md) | One server app with roles; the engine lives in the library | Accepted |
| [0008](0008-toolchain.md) | Toolchain: Node 26, TypeScript 7, Oxlint, pnpm 11, tsdown, trusted publishing | Accepted |
| [0009](0009-encryption-key-ring.md) | Encryption key ring with key IDs in the ciphertext | Accepted |
| [0010](0010-source-only-internal-packages.md) | Internal packages are source-only | Accepted |
| [0011](0011-embedded-migrations.md) | Migrations are embedded in code | Accepted |
| [0012](0012-api-key-format.md) | API key format: `shk_` + random body + checksum | Accepted |
| [0013](0013-payload-as-json-text.md) | Event payloads are stored as JSON text, serialized once at ingest | Accepted |
| [0014](0014-ids-stay-prefixed-ulid-text.md) | IDs stay prefixed ULIDs in `text` columns | Accepted |
| [0015](0015-no-partitioning-before-0-1-0.md) | No table partitioning in 0.1.0 | Accepted |
| [0016](0016-delivery-and-attempt-scoping-columns.md) | `deliveries` carries its project; `attempts` stays under its delivery | Accepted |
| [0017](0017-transaction-helper-test-dependencies.md) | Transaction helpers in milestone 2: Kysely and postgres.js tested now, Prisma later | Accepted |
| [0018](0018-hand-written-public-types.md) | Published packages declare their public types by hand | Accepted |
| [0019](0019-ipv6-delivery-allow-list.md) | IPv6 deliveries are allowed only to global unicast | Accepted |
