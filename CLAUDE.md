# Sendhook

Open-source (MIT), TypeScript-native **outbound** webhook delivery. An app (the **operator**) hands Sendhook an event for one of its customers (a **tenant**). Sendhook stores it, fans it out to that tenant's subscribed endpoints, signs it (Standard Webhooks), delivers it, retries, dead-letters what can't be delivered, supports replay, and logs every attempt. It runs as a library inside a Node app (`npm i sendhook`) or as a server (one Docker image + Postgres).

**Where things live**
- `docs/state.md`: where the work stands (current step, what's done, decisions in flight, open follow-ups). **Read it at the start of every session. Update it as part of the work, and commit it in the same commit as the change it describes,** worded as it will be true once that commit exists. It never holds what is only known after a commit (hashes, push, pull request or CI status); git and GitHub record that. The rule in full is at the top of that file.
- `docs/spec.md`: the design and source of truth (data model, APIs, delivery engine, config, roadmap). Read the relevant section before changing behaviour.
- `docs/decisions/`: ADRs, the *why* behind each choice. Read the relevant one before re-opening a decision.
- `docs/plans/`: milestone plans, with notes on what each step decided.
- This file: how to work in the repo. It links to the spec instead of repeating it, so the two can't drift.

If code, spec and this file disagree, stop and raise it. Don't silently pick one.

**Current milestone: 2, Happy path** (spec §14; plan: `docs/plans/milestone-2-happy-path.md`). Don't build ahead of the current milestone without asking.

## Guarantees (never break these)

1. **No accepted event is lost.** It is committed to Postgres before `send()` resolves or the API returns 202.
2. **At-least-once delivery.** Duplicates are possible; receivers dedupe on `webhook-id`. Every worker step must be safe to run twice.
3. **Tenant isolation.** An event reaches only its own tenant's endpoints; a portal session sees only its own tenant.
4. **No ordering guarantee** by default. Retries reorder events.
5. **Postgres is the single source of truth.** Redis (when used) holds only IDs and timing. Flushing it loses nothing.

Each guarantee has a test that tries to break it (spec §11). Weakening one needs an ADR and the author's explicit approval.

## Mental model (details: spec §8)

Ingest (validate, then ONE transaction: the message plus one delivery per matching endpoint) → claim (a lease with a fencing token) → pre-flight (endpoint status, circuit breaker, per-endpoint concurrency) → send (signed POST to an SSRF-checked, pinned IP; 3 s connect / 10 s total) → record (an attempt row; the delivery update is guarded by the fencing token) → classify → retry with backoff, or `dead`. Replay resets a delivery to `pending` and keeps its history. Never hold a DB transaction open across network I/O.

## Stack (decided; read the ADR before changing any row)

| Area | Choice |
| --- | --- |
| Runtime | Node 26 LTS for dev and the Docker image. Published packages support Node ≥ 22.12. CI runs on Node 26; the 22/24/26 matrix arrives with the published builds (M6) and tests those builds. |
| Language | TypeScript 7 (native `tsc`), strict, ESM only |
| HTTP server | Fastify 5 · Zod 4 through `fastify-type-provider-zod` · `@fastify/swagger` (OpenAPI at `/docs`) |
| Database | Postgres (Compose: 18; supported: 15 to 19) · `pg` (node-postgres) · Drizzle ORM 0.45.x · every table in the `sendhook` schema |
| Migrations | drizzle-kit generates SQL; our runner in `packages/db` applies it (advisory lock, checksums) |
| Queue | `PostgresQueue` (default; SKIP LOCKED leases). `RedisStreamsQueue` after 0.1.0, using `redis` (node-redis), tested on Redis 8 and Valkey 9. No BullMQ, pg-boss or graphile-worker. |
| Outbound HTTP | `undici` Agent with an SSRF-validating DNS `lookup`. Never global `fetch` or another client for user URLs. |
| Dashboard + portal | Vite + React SPA (TanStack Router + Query, Tailwind v4, shadcn/ui), built to static files the API serves |
| Observability | pino · prom-client · Grafana dashboard JSON in `deploy/` |
| Monorepo | pnpm 11 workspaces with catalogs · Turborepo |
| Build + release | tsdown (ESM + `.d.ts`) · Changesets · npm trusted publishing (OIDC, provenance) |
| Quality | Oxlint (type-aware) · Prettier · Vitest 5 · Testcontainers (+ Toxiproxy module) · fast-check · k6 |
| CI | GitHub Actions · CodeQL · zizmor · Dependabot |

**Approved dependencies** (no need to ask): everything named in the table; the official `@fastify/*` plugins `swagger`, `swagger-ui`, `static`, `helmet`, `rate-limit` and `cookie`; the official Standard Webhooks library (tests only); `openapi-types` (types only, a required peer of `fastify-type-provider-zod`); `knip` (dev, finds unused files, exports and dependencies); `kysely` and `postgres` (tests only, for the transaction helpers; ADR 0017 also records `postgres`'s Unlicense as an exception to the license list); and, in the dashboard, React and the packages shadcn/ui components pull in. Anything else: see "Dependencies".

## Commands

Milestone 1 creates these scripts. Keep this list in sync with the root `package.json`.

```bash
pnpm install            # frozen lockfile in CI; pnpm's release-age gate stays on
pnpm dev                # Compose (Postgres) + server (role=all) in watch mode; env from .env (copy .env.example). The dashboard joins later
pnpm mock-receiver      # a receiver on 127.0.0.1:4000 that prints every request it gets (--port to change it)
pnpm check              # format check + lint + typecheck + unit tests; run before every commit
pnpm test               # unit + integration (needs Docker)
pnpm test:unit
pnpm test:integration   # real Postgres via Testcontainers; Docker must be running
pnpm lint               # oxlint --type-aware
pnpm format             # prettier --write (code, JSON, YAML; not Markdown)
pnpm format:check
pnpm knip               # unused files, exports and dependencies (runs in CI)
pnpm typecheck          # tsc --noEmit for root configs, then every package via Turborepo
pnpm build              # turbo run build
pnpm db:generate        # drizzle-kit: SQL migration from schema changes, then embed it
pnpm db:check           # fails if the embedded migrations are out of date
pnpm db:migrate         # apply migrations to DATABASE_URL (pnpm sendhook migrate)
pnpm sendhook <command> # the CLI from source, reading .env if present: init, migrate (spec §10)
pnpm changeset          # describe a change to a published package
```

To run one test file: `pnpm vitest run <path>` from the root. Vitest 5 only reads the root config.

## Repo layout (details: spec §13)

```
apps/server          one entrypoint; SENDHOOK_ROLE = api | worker | scheduler | all
apps/dashboard       Vite SPA: admin UI + /portal
apps/mock-receiver   starts the mock receiver from packages/testing, for demos
packages/sendhook    the library (published as `sendhook`): send, management, worker, scheduler jobs, migrate
packages/core        pure logic: signing, backoff, breaker, classification, SSRF ranges, IDs
packages/config      Zod schemas for env vars and library options
packages/contracts   Zod schemas for the REST API: requests, responses, errors (OpenAPI is generated from them)
packages/db          Drizzle schema, SQL migrations, migration runner, tenant-scoped data access
packages/queue       Queue interface, PostgresQueue, RedisStreamsQueue
packages/sdk         @sendhook/sdk: REST client + verify()
packages/cli         @sendhook/cli: init, migrate, worker
packages/testing     test kit: one Postgres container per run, one database per test file; the mock receiver; waitFor
```

- This is the full layout. Each package and app appears with the milestone that needs it (spec §14); `docs/state.md` lists what exists today.
- Dependency direction: `core` ← `config`, `contracts`, `db` ← `queue` ← `sendhook` ← `apps/*`. `queue` imports `db` because the Postgres queue is the `deliveries` table. `sdk` depends only on `core`. `testing` depends on no Sendhook package (callers pass in how to prepare a database), so anything can use it in tests without a cycle.
- `packages/core` has no I/O: no network, DB, Redis, filesystem, timers or env (the lint config enforces this: restricted imports, plus the `fetch`, `WebSocket`, `EventSource` and timer globals). It may use pure standard-library computation: `node:crypto`, `node:zlib` (CRC32) and `node:net`'s `BlockList` / `isIP`. Anything that depends on time or randomness takes `now` / `random` as optional parameters, defaulting to the real clock and CSPRNG, so tests are deterministic without mocks.
- Apps never import each other. Packages never import apps.
- Only `sendhook`, `@sendhook/sdk` and `@sendhook/cli` are published. Internal packages are `"private": true` and bundled into the published ones.

## Code conventions

**TypeScript**
- `strict`, plus `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `noFallthroughCasesInSwitch`, `verbatimModuleSyntax` and `erasableSyntaxOnly`. Add `isolatedDeclarations` in published packages, and in `packages/core`, whose types they expose (ADR 0018). Module resolution `nodenext`.
- Erasable syntax only: no `enum`, `namespace` or constructor parameter properties. Use `as const` objects and string-literal unions.
- No `any`: use `unknown` and parse. No `!` or `as` in production code unless a comment proves it safe. Use `@ts-expect-error` with a reason; never `@ts-ignore`.
- Make `switch` statements on unions exhaustive with an `assertNever` default.

**Boundaries and data**
- Parse, don't validate: use Zod at every trust boundary (HTTP input, env and library options, queue messages, anything read from a receiver). Inside the boundary, pass typed values and don't re-check.
- Read env vars only in `packages/config`. Everything else receives typed config. The one exception is test infrastructure (`packages/testing/src/global-setup.ts` reads `SENDHOOK_TEST_PG_IMAGE`). The lint config lists every allowed file.
- SQL: use Drizzle's query builder or its parameterized `sql` template. Never build SQL by string concatenation. `sql.raw` is only for compile-time constants.
- Keep transactions short and pass `tx` explicitly. No network calls inside a transaction.
- SQL uses the database's `now()` for leases and scheduling, so workers on different hosts agree. Application code that needs the time passes it into `core` explicitly.

**Errors and async**
- Throw `SendhookError` (one class, no subclasses) with a stable `code` from the registry in `packages/core/src/errors.ts`. The registry maps each code to its HTTP status, and the API returns the same codes. Attach `cause`. Never throw strings or plain `Error`s on purpose, and never put raw input or secrets in a message.
- Never swallow an error. Every `catch` either handles it, rethrows it with context, or logs and counts it.
- Expected delivery outcomes (4xx, 5xx, timeouts, DNS failures) are return values (a result union from the classifier), not exceptions.
- No floating promises (enforced by lint). Every query and outbound call has a timeout or an `AbortSignal`; pass signals down.

**Style**
- Files are `kebab-case.ts`, one concept per module. Tests sit next to the code: `*.test.ts` (unit), `*.int.test.ts` (integration).
- A package's `exports` map is its public API. Anything exported from an entry point is a contract; keep internals unexported. The one exception is `sendhook/internals` (the M2 plan's D10): this repo's apps import the engine from it, it is no contract, and the published build leaves it out.
- A published package writes its public types by hand as `interface`s. Its entry point never re-exports a type from `@sendhook/contracts` or `@sendhook/db`, and a compile-time check keeps the two in step (ADR 0018).
- Comments explain *why* and invariants, not *what*. Link the spec section or ADR on non-obvious code.
- No dead code, no commented-out code, no TODO without an issue link.
- Logging: pino child loggers carry `messageId`, `deliveryId`, `endpointId` and `tenantId`. Secret-bearing paths are listed in pino `redact`. Levels: `error` = a human must act; `warn` = degraded but handled; `info` = lifecycle; `debug` = per-attempt detail.

## Security rules

Mapped to the OWASP Top 10:2025 and the OWASP API Security Top 10:2023. These are requirements, not suggestions.

**Access control and tenant isolation** (A01; API1, API3, API5)
- Every project- or tenant-scoped read or write goes through the scoped data-access layer in `packages/db` (`forProject(db, projectId)`, `forTenant(db, tenant)`). The only unscoped operations are `ensureProject` and `lookupApiKey`, which establish the scope, and the **engine operations** behind the `@sendhook/db/engine` entry point (claiming deliveries; loading one to send and recording its result join them with the worker), which serve every tenant because a worker does. Only `packages/queue` and the worker import that entry point. Route handlers never build queries at all: they call services.
- Scope comes from credentials, never from the request: the project from the API key, the tenant from the portal session.
- A resource in another tenant or project returns 404, not 403.
- Request schemas are `z.strictObject` with explicit fields, so nothing can be mass-assigned. Every route declares a response schema, so Fastify serializes only the listed fields and internal columns can't leak.
- The portal `read` scope is enforced in one route-level hook and covered by the isolation suite.

**SSRF** (part of A01 since 2025; API7)
- Implement the SSRF guard in spec §8 exactly. Validate every resolved address inside the undici `lookup` hook and connect to that same address. Re-check on every send, follow no redirects, and fail closed on DNS errors.
- `SENDHOOK_ALLOW_PRIVATE_URLS=true` is rejected at startup when `NODE_ENV=production`.

**Secrets and cryptography** (A04)
- Use `node:crypto` only. AES-256-GCM with a fresh 12-byte IV each time, the row ID as AAD, and the key ID inside the ciphertext (spec §4). HMAC-SHA256 for webhook signatures.
- All tokens and keys come from `crypto.randomBytes`. Never use `Math.random()` for anything security-relevant.
- Compare secrets, signatures and token hashes with `crypto.timingSafeEqual` on equal-length digests.
- High-entropy credentials (API keys, session tokens) are stored as SHA-256 hashes and shown once, on create.
- Never log, return or embed in an error: endpoint secrets, API keys, session tokens, encryption keys, `Authorization` headers or full payloads.

**Injection and unsafe input** (A05)
- Parameterized SQL only. No `eval`, `new Function`, `vm` or `child_process` anywhere near input.
- Keep Fastify's prototype-poisoning protection at its defaults (`onProtoPoisoning` and `onConstructorPoisoning` = `'error'`).
- Never merge untrusted objects into existing objects (`Object.assign`, spreading into config, deep-merge helpers). Work with parsed, typed values.
- Receiver response bodies are attacker-controlled. The dashboard and portal render them as plain text only; never `dangerouslySetInnerHTML`.

**Authentication and sessions** (A07; API2)
- Operator: `Authorization: Bearer shk_…` (format in ADR 0012), looked up by its SHA-256 hash; revoked keys are rejected.
- Admin and portal sessions are opaque random tokens, stored hashed, short-lived and revocable (spec §9). The admin cookie is `HttpOnly; Secure; SameSite=Strict`. The portal token comes in the URL fragment, is held in memory and is sent as a Bearer header.
- Rate-limit logins and authentication failures. Auth errors say only `unauthorized`.

**Resource limits** (API4)
- Everything is bounded: request body (`SENDHOOK_MAX_PAYLOAD_BYTES`), page size (max 200), worker concurrency, per-endpoint in-flight sends, the response body read (4 KB, then destroy the socket), DB `statement_timeout`, pool sizes and Redis command timeouts.
- Replay and test-send have per-tenant rate limits (spec §9). Bulk replay is batched and capped.

**Exceptional conditions** (A10)
- Fail closed. If an SSRF check, auth lookup or tenant scope can't be evaluated, refuse (retry later, or 401/503). Never fall through to allow.
- Crash-only: on `uncaughtException` or `unhandledRejection`, log and exit non-zero. Recovery comes from lease expiry (or `XAUTOCLAIM`), not in-process repair.
- Graceful shutdown follows spec §8. Any state a crash can leave behind must be reclaimable.

**Misconfiguration** (A02)
- Secure defaults. Config is validated at startup and fails fast with a clear message that contains no secret values.
- Dashboard and portal responses send a CSP (portal `frame-ancestors` from `portal_allowed_origins`), `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`. Operator API responses send `Cache-Control: no-store` (they carry tenant data, and two of them a signing secret).
- Containers: multi-stage build, non-root user, no secrets in images or layers, healthcheck on `/healthz`.

**Logging and alerting** (A09)
- Emit an audit log line (`audit: true`, actor, action, target) for API key create/revoke, endpoint create/update/delete, tenant delete (one line, which stands for the endpoints deleted with it), secret reveal/rotate, replay, portal session create/revoke and admin login (success and failure). Services emit these through the `audit` sink passed to `createServices`, after the change is committed, so every entry point is covered.
- When a change adds a failure mode someone should be alerted to, add a metric for it (spec §12).

**Supply chain and integrity** (A03, A08): see "Dependencies" and "CI and release". Released migrations are immutable, and the runner verifies their checksums.

## Dependencies

- Ask before adding any dependency that isn't in the approved list. Prefer the standard library (`node:crypto`, `node:net` `BlockList`, `node:dns`, `node:util` `parseArgs`, `node:stream`).
- A proposal states what it replaces or saves, its maintainers and last release, weekly downloads, license (MIT, Apache-2.0, BSD or ISC only), whether it has install scripts, how many transitive dependencies it brings, and that the name isn't a typosquat.
- Pin versions through pnpm catalogs and commit the lockfile. Keep pnpm 11's `minimumReleaseAge` (1 day) on. Install scripts are blocked (`strictDepBuilds: true`) unless the package is reviewed in `allowBuilds` in `pnpm-workspace.yaml`, with the reason next to it.

## Testing

The goal is confidence that the guarantees hold, with the fewest tests that would catch a real regression. Test behaviour through public interfaces, never implementation details.

**Write**
- **Integration tests by default** (Vitest + Testcontainers, real Postgres; real Redis once that backend exists). Drive the system the way users do, through the REST API or the library API. Assert what can be observed: database state, what the mock receiver got, and that the signature verifies with the official Standard Webhooks library.
- **Unit tests only for pure logic with real edge cases:** `packages/core` (signing vectors, backoff bounds, the classification table, SSRF ranges, breaker transitions) and env parsing in `packages/config`. Everything else is covered by integration tests. Write one table-driven test (`it.each`) per function, or a fast-check property for invariants such as "the delay always falls within 50–100% of the step".
- **Guarantee tests:** one per guarantee and safety rule, each actively trying to break it (kill a worker mid-send, cut the DB connection with Toxiproxy, hang an endpoint, flush Redis, read across tenants). These are the most important tests in the repo.
- **Contract test:** a snapshot of the generated OpenAPI document, so an accidental API change fails CI.
- **Every bug fix starts with a failing test** that reproduces the bug.

**Don't write**
- Tests for private helpers, trivial mappings, getters, constants or types.
- Tests of framework or library behaviour (Fastify validation, Zod, Drizzle, pino).
- The same behaviour asserted at several levels. Pick the cheapest level that gives real confidence.
- Mocks of our own modules, Postgres or Redis. Fake only the true external edges: the receiver (the real mock receiver over HTTP), the clock, and DNS in SSRF tests.
- Large snapshots, or tests written to raise coverage. There is no coverage target.

**How tests are written**
- The name states the behaviour, e.g. `retries a 503 and succeeds on the third attempt`.
- Arrange, act, assert. Readable beats DRY. Use small factories (`createTenant()`, `createEndpoint()`), not shared mutable fixtures.
- Deterministic: no `sleep`. Use `waitFor(assertion, timeoutMs)` from `@sendhook/testing`, which retries an assertion until it passes. Move time by shifting `next_attempt_at` back or injecting `now`, never by waiting.
- Isolated: each test file gets its own database, cloned from a migrated template, so files run in parallel.
- A flaky test is a bug: fix it or delete it. Never add retries to hide it.
- Once `RedisStreamsQueue` exists, one shared suite runs against both queue backends.

## Workflow

- The author wants to understand every line. Explain non-obvious choices briefly as you go. Propose a plan before changes that touch a contract, add a package, or span more than a few files.
- Ask before you add a dependency, change a contract, weaken a guarantee or security rule, or build beyond the current milestone.
- **Definition of done:** `pnpm check` and the relevant integration tests pass; the behaviour is tested as described in "Testing"; the spec is updated if behaviour changed; an ADR exists for any significant decision; a changeset exists if a published package changed.
- Commits are small, one logical change each, in Conventional Commits form (`feat:`, `fix:`, `test:`, `docs:`, `refactor:`, `perf:`, `build:`, `ci:`, `chore:`), with an optional scope (`feat(queue): …`). Mark breaking changes with `!` and a `BREAKING CHANGE:` footer.
- Work on a branch and open a PR into `main`; CI must be green before merge. Commit or push only when the author asks.
- ADRs go in `docs/decisions/NNNN-kebab-title.md` using the template in `docs/decisions/README.md`, and stay short. To change an accepted ADR, write a new one that supersedes it; don't edit it.

## Contracts and versioning

- Contracts: the REST API, the library API (exports and types), config and env vars, the DB schema once released, the webhook wire format and CLI flags.
- SemVer via Changesets. Breaking changes only in a major (before 1.0: in a minor, marked BREAKING in the changeset). Deprecate first: document it and warn at runtime for at least one minor before removal.
- Migrations are forward-only and never edited once released (checksums enforce this). Change the schema in expand → migrate → contract steps across releases, so old and new versions can run side by side during a rolling deploy. Before 0.1.0 nothing is released, so the schema can still change freely.

## CI and release

- Every PR runs (`.github/workflows/ci.yml`): install (frozen lockfile) → format check → lint → typecheck → unit → `db:check` → knip → build, and the integration tests, which include the OpenAPI contract snapshot. CodeQL and zizmor run alongside. The Postgres 15–19 matrix runs on `main`, weekly and on demand.
- Workflows set `permissions: {}` at the top and grant per job. Every action, including `actions/*`, is pinned to a full commit SHA (Dependabot keeps them current), and this repo's own actions are referenced as `$/…` (GitHub's self-repository syntax), never `./…`. zizmor's findings fail the build. Check out with `persist-credentials: false`. Never use `pull_request_target`, and never expose secrets to PR workflows.
- Dependabot covers npm, github-actions and the Compose file, with a 7-day cooldown (security updates aren't delayed) and explicit groups, never a catch-all.
- Release: Changesets on `main`, then publish through npm trusted publishing (OIDC, provenance on) from a protected `release` environment that needs the author's approval. No long-lived npm tokens.
- The Docker image is built in CI, multi-arch, tagged with the version, and runs as non-root.
