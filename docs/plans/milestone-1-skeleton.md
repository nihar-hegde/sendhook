# Milestone 1 plan: Skeleton

- Status: Approved 2026-11-29. Steps 0–11 are done (2026-12-06); Milestone 1 lands on `main` with [pull request #1](https://github.com/nihar-hegde/sendhook/pull/1).
- How to read it: the "Step N notes" record what each step actually built. Where they differ from the original plan in §1–§12 (names, files, a dropped or deferred piece), the notes win.
- Date: 2026-11-29
- Spec: §14 row 1. Rules: `CLAUDE.md`. Decisions: `docs/decisions/`.

**Goal.** A monorepo set up properly from the start: tooling, CI, the full database schema, and the first real features (projects, API keys, tenants, event types, endpoints) built to the patterns every later milestone will follow.

**Done when.**
1. CI is green on GitHub.
2. On a fresh clone, `pnpm install && pnpm check && pnpm test` passes.
3. This works by hand:
   ```bash
   pnpm dev                                  # Postgres in Docker + the server in watch mode
   pnpm sendhook init                        # migrates, creates the "default" project, prints an API key once
   curl -X POST localhost:8080/v1/tenants -H "authorization: Bearer $KEY" \
        -H "content-type: application/json" -d '{"id":"cus_123","name":"Acme"}'
   curl -X POST localhost:8080/v1/tenants/cus_123/endpoints -H "authorization: Bearer $KEY" \
        -H "content-type: application/json" -d '{"url":"https://example.com/hooks","eventTypes":["invoice.paid"]}'
   ```
   The second call returns the endpoint and its `whsec_` secret, exactly once.

---

## Step 0 results (2026-11-29)

Run in a throwaway two-package workspace (Node 26.13.1, pnpm 11.24, TS 7.0.2, Oxlint 1.95 + tsgolint 7.0, tsdown 0.23.7). **All four checks passed**, and the approved defaults D1–D10 stand.

| Check | Result | What it changes in this plan |
| --- | --- | --- |
| (a) Node runs a workspace package's `.ts` source through pnpm's symlink | ✅ on Node 26 and 24. Node resolves the real path (`packages/…`), so the "type stripping doesn't run inside `node_modules`" limit doesn't apply. | Nothing. The §11 fallback isn't needed. |
| (b) `tsc --noEmit` (TS 7) with `.ts` imports and the full strict config | ✅ A type error inside a dependency fails the dependent's typecheck. `enum` is rejected by `erasableSyntaxOnly`. | `isolatedDeclarations` also needs `declaration: true` (TS5069), and it still works under `noEmit`. Published packages' tsconfigs set both. |
| (c) Oxlint type-aware with every planned rule | ✅ Every planned rule exists. Deliberate violations were all caught: `any`, `JSON.parse` leaking `any`, a floating promise, `!`, `process.env`, a non-exhaustive `switch`, a default export, a bare `fs` import, and `node:fs` in core. Disable comments with a `-- reason` work. | `node/no-process-env` exists, so the `check-env-access.ts` script is dropped. `typescript/no-unsafe-type-assertion` (in the `suspicious` category) flags every narrowing `as`, which enforces "no `as`" mechanically. Oxlint reads `.gitignore`, so `node_modules` needs to be listed there (it is). |
| (d) tsdown inlines a source-only package and writes `.d.ts` | ✅ The JS and the declarations both inline the internal package's code and types. Nothing references `@sendhook/core` at runtime. | Internal packages are listed as **devDependencies** of published packages, since tsdown bundles devDependencies and externalizes `dependencies`. The output is `.mjs` / `.d.mts`. |

**Versions checked on npm today.** They go into the catalog at step 1.
- **pnpm: 11.29** (latest 11.x), **not 12**. pnpm 12 (the Rust rewrite) is now `latest`. But GitHub says Dependabot's dependency graph doesn't read pnpm 12's two-document lockfile yet, so security alerts would silently stop. pnpm 11 writes the single-document v9 lockfile (checked). Revisit when GitHub closes that gap.
- **Vitest: 5.1** (5.0 shipped 2026-09), not 4. Vitest 5 no longer looks for configs in parent directories, so it always runs from the root config. It requires Node ≥ 22.12, which is fine.
- **Same as planned:** TS 7.0.2, Fastify 5.12 (v6 still alpha), Zod 4.6, fastify-type-provider-zod 7.0, Drizzle ORM 0.45.4 / drizzle-kit 0.31 (1.0 still RC), Turborepo 2.11, Oxlint 1.95, tsdown 0.23.
- **Newer majors than the plan assumed:** Testcontainers 12.2, Changesets CLI 3.1, undici 8.14, pino 10.4, fastify-plugin 6.0.

**Environment.**
- Node 26.13.1 was installed through nvm. The nvm default is pinned to 24.20.0, so other projects are unchanged, and the repo's `.nvmrc` selects 26.
- Docker (OrbStack) isn't running. It's needed from step 4 on (Testcontainers).

## Step 1 notes (2026-11-29)

Where the build differs from §6, and why:
- **pnpm settings, checked against the pnpm 11 docs:**
  - added `catalogMode: strict`, so `pnpm add` refuses versions outside the catalog
  - added `strictPeerDependencies: true`
  - no empty `allowBuilds` map: whether an empty map is valid isn't documented, and unlisted builds are blocked anyway
- **First trust-policy exception:** `trustPolicy: no-downgrade` blocked `undici-types@6.21.0`, which `@types/node@22` pins. It was published 2024-11-13 by the undici maintainer, and undici's release lines have mixed provenance. It's allowed through a single-version `trustPolicyExclude` entry with that reason written next to it. The policy itself stays on.
- **`@types/node` is pinned to 22**, the floor for published packages, so using a Node 24+ API in library code fails typecheck. Apps that run only on Node 26 can opt into newer types later if they need them.
- **Markdown is excluded from Prettier.** Prettier pads every table row to the widest cell, so a one-cell edit rewrote whole tables (177 changed lines in the spec). Code, JSON and YAML are still formatted.
- **Extra Oxlint rules** found in the rule list: `require-await`, `no-unnecessary-condition`, `prefer-nullish-coalescing`, `no-deprecated`, `consistent-type-exports`, `no-import-type-side-effects`, `use-unknown-in-catch-callback-variable`, `import/no-duplicates` and `import/no-mutable-exports`. `pnpm lint` also reports unused disable comments, so escape hatches can't go stale.
- **Turborepo typecheck uses the "transit" task pattern.** With source-only packages, a change in `core` must invalidate the cached typecheck of every package that uses it.
- **Postgres image** is `postgres:18.7`. The volume is mounted at `/var/lib/postgresql`, because Postgres 18 images keep data in a per-major subdirectory.
- **Changesets 3** has no non-interactive `init`. Its config was written from the package's own defaults (public access, base branch `main`, no auto-commit).
- **`pnpm lint` exits 1 with "No files found" until step 2 adds code.** We deliberately don't pass `--no-error-on-unmatched-pattern`, so a broken ignore pattern can never make CI pass silently. A temporary probe file confirmed the config loads and the type-aware rules fire.
- **Turborepo telemetry:** Turborepo sends anonymous telemetry unless it's disabled. CI sets `TURBO_TELEMETRY_DISABLED=1`. Locally it's the author's choice (`pnpm exec turbo telemetry disable`).

## Step 2 notes (2026-11-29)

- **`packages/core` contents:** `errors`, `random`, `encoding`, `ids`, `tokens`, `secret-box` and `validation`, plus an `index.ts` that lists every export by name.
- **`json.ts` and `assert-never.ts` are deferred** until the first code that uses them ("nothing ahead of need"). Nothing in M1 parses raw JSON yet, because Fastify does it. `assertNever` lands with the first exhaustive `switch` on a union.
- **No `as` casts in core.** Branded IDs are produced only through the `isId()` type guard, including inside `newId()`. `typescript/no-unsafe-type-assertion` never needed an exception.
- **SSRF finding.** `node:net` `BlockList` already checks IPv4-mapped IPv6 addresses against the IPv4 rules. Adding the `::ffff:0:0/96` range that spec §8 listed would make `BlockList` block *every* IPv4 address (`8.8.8.8` included), so it's left out on purpose. The spec has been corrected. `::/96` (which covers `::` and `::1`) and `fec0::/10` were added.
- **The encryption key ring is the `SecretBox` class.** Its constructor is private, so only `SecretBox.create()` can build one, which validates the keys. It uses `authTagLength: 16` on both cipher and decipher, so truncated GCM tags are rejected.
- **Tests:** 4 files, 120 cases (table rows and properties counted one by one), 123 ms. Three injected bugs were each caught, then reverted: widening `172.16/12`, ignoring the context on decrypt, and leaving a character out of the checksum.
- **Lint while writing the tests:** `import * as fc from "fast-check"` (the default import trips `import/no-named-as-default-member`), and `split("")` instead of spreading a string (`no-misused-spread`).
- **Docs updated in this step:** CLAUDE.md (what "pure" allows in core; one `SendhookError` class with a code registry) and spec §8 (the blocked ranges).

## Step 3 notes (2026-11-29)

- **`packages/config`:**
  - `loadServerConfig(env)` takes the environment as an argument (only `main.ts` passes `process.env`), so tests pass plain objects.
  - `parseEncryptionKeys()` turns `SENDHOOK_ENCRYPTION_KEYS` into a `SecretBox`.
  - Zod 4 checks each variable's format. Cross-variable rules and the key ring are checked in plain code, so every problem is reported in one `config_invalid` error.
- **Additions beyond §4.3:**
  - An unknown `SENDHOOK_*` variable is an error, to catch typos like `SENDHOOK_MIGRATE_ON_BOT`.
  - Empty values count as unset.
  - The payload limit is bounded to 1 KiB–16 MiB.
- **New in core: `Redacted<T>`.** `ServerConfig.database.url` is wrapped in it. `JSON.stringify`, `util.inspect` and `String()` print `[redacted]`, so logging the config can't leak the database password. The `SecretBox` keeps keys in `#private` fields, so it serializes as `{}`.
- **Strict base64 for keys.** Node's base64 decoder silently skips invalid characters, so a value with a stray `!` could still decode to 32 bytes. Keys must survive a decode/encode round trip.
- **Tests:** one test file, 23 cases. Four injected bugs were each caught, then reverted: dropping the round trip, the production guard, the unknown-variable check, and making `Redacted` leak in JSON. One table row was tightened during this check, because the original "not base64" example would have passed even without the round trip.
- **Lint applies to tests too.** It caught an `as` cast in a test helper, which now parses the error details with a Zod schema instead. It also caught `sort()` (now `toSorted()`) and an object in a template literal.
- **Docs updated in this step:**
  - **Spec §10:** the rules list; a "Since" column so each variable arrives with its feature; `HOST` and `SENDHOOK_MIGRATE_ON_BOOT`; the bounds for port and payload size.
  - **CLAUDE.md:** unit tests cover env parsing as well as core.
  - **`.env.example`:** the M1 variables, with a key-generation command.

## Step 4 notes (2026-11-29)

- **Scope change: repositories, scoped access (`forProject` / `forTenant`) and pagination move to step 6.** They land next to the services that use them and are tested through the API in step 7, instead of sitting in `db` untested for three commits. Step 4 is the schema, migrations, runner, pool and test harness.
- **Schema (`packages/db/src/schema/`):** one file per table, all in `pgSchema("sendhook")`, with `casing: "snake_case"` and branded ID types on every ID column.
  - Status columns are `text` + CHECK, built from new domain constants in `core/src/domain.ts` (`endpointStatuses`, `deliveryStatuses`, `sessionKinds`, `portalScopes`). The `JsonValue` type also landed in core.
  - `sqlValueList()` inlines those constants with `sql.raw`, but only after checking them against `^[a-z-]+$`.
- **Beyond the plan: tenant isolation enforced by the database.**
  - `endpoints` gains `project_id`.
  - Composite foreign keys tie `endpoints`, `messages` and `sessions` to `tenants (project_id, id)`, and `deliveries` to `messages (tenant_id, id)` and `endpoints (tenant_id, id)`.
  - The database now rejects a delivery that pairs one tenant's message with another tenant's endpoint, whatever the code does.
  - The same unique keys double as the "newest first" list indexes (ULIDs), so the spec's `created_at` indexes aren't needed.
- **Migrations:**
  - `0000_init` is generated. Its one edit is `CREATE SCHEMA IF NOT EXISTS`, made because the runner creates the schema first.
  - `0001_deliveries_storage` is hand-written (`drizzle-kit generate --custom`): `fillfactor = 80` and 2% autovacuum thresholds on `deliveries`.
  - The embedded module is produced by `scripts/embed-migrations.ts`, which validates the journal with Zod. `--check` mode is used by `pnpm db:check`.
- **Runner details found while building it:**
  - The schema bootstrap happens only *after* taking the advisory lock, because concurrent `CREATE … IF NOT EXISTS` can fail.
  - Its session turns off `statement_timeout`, since waiting for another pod's lock must not time out, and resets it before returning the connection to the pool. A test proves the reset.
  - On any error the connection is destroyed rather than returned to the pool.
  - Migrations the database has but the code doesn't are reported as `unknown`, not treated as errors (rolling deploys).
  - The lock key in the comment I'd first typed by hand didn't match the hash the comment describes. It's now computed: `1352927923874893453`.
- **Test harness (`packages/testing`):** one Postgres 18.7 container per run (durability off for speed), and one database per test file.
  - Templates are built once, under an advisory lock, then cloned with `CREATE DATABASE … TEMPLATE`.
  - The harness takes a `prepare` callback instead of importing `@sendhook/db`, so db's own tests can use it without a package cycle.
  - The Vitest augmentation is loaded through a typed import of `PostgresServer`. A bare side-effect import was flagged by `import/no-unassigned-import`.
- **Install scripts reviewed:** `cpu-features`, `ssh2`, `esbuild` and `protobufjs` are all denied in `allowBuilds`, each with a reason. drizzle-kit and Testcontainers work without them.
- **Tests:** 2 files, 10 integration tests, about 20 s with the container start.
  - Four injected runner bugs (no advisory lock, no timeout reset, no per-migration transaction, no checksum check) are all caught now.
  - "No transaction" first *survived*: Postgres already runs a multi-statement query string as one implicit transaction, so the "half-finished migration" test couldn't tell the difference. A new test, where the SQL succeeds but its record can't be written, catches it, and that's the property `BEGIN` really provides.
- **Docs updated in this step:**
  - **Spec §4:** projects slug, the `shk_` key format, the composite keys and cascade rule, the index list, the runner behaviour, embedded migrations.
  - **Spec §13 and CLAUDE.md:** the `packages/testing` layout and dependency rule, commands, and the test-infra env exception.
  - **ADRs:** 0010 (source-only internal packages), 0011 (embedded migrations; 0003's status notes the superseded part) and 0012 (API key format), written now because the decisions are already in effect.

## Step 5 notes (2026-11-29)

- **`packages/contracts`** (private, source-only; depends on `core` and `zod`): `common.ts`, `tenants.ts`, `endpoints.ts`, `event-types.ts` and `health.ts`. The entry point exports only the resource, request and list schemas and their types. The building blocks (`idParam`, `listOf`, `isoDateTime`, `jsonValue`, page sizes) stay internal until another package needs one.
- **Checked against the fastify-type-provider-zod 7.0.0 source** before relying on it. Requests are parsed with `safeParse`, responses are serialized with `safeEncode`, and handlers are typed with `z.output`. So:
  - timestamps are a Zod codec: handlers return `Date`s, and the wire gets `toISOString()`
  - transforms are only allowed in request schemas, because encode can't run them; response IDs are plain strings
  - components come from the global registry, so `.meta({ id })` names them in OpenAPI
- **`jsonValue` is written out instead of using `z.json()`.** Rendered the way the provider does it, `z.json()` recurses into an unnamed copy of itself and produces `#/components/schemas/__shared#/$defs/schema0`, which isn't a valid OpenAPI reference. The hand-written union recurses into the named instance, giving one `JsonValue` component that refers to itself. It's typed as core's `JsonValue`, so it also rejects `NaN`, `Infinity`, `Date`s and functions from library callers. M2's `send()` payload will reuse it.
- **Decisions beyond §4.4** (now in spec §6):
  - **Identifiers:** a tenant's `id` in the API is the operator's ID. The internal `ten_` and `evt_` IDs never leave the server. Endpoints keep `ep_`.
  - **IDs and status codes:** a malformed path ID is a 400 (the check is syntactic, so it reveals nothing), and an unknown one is a 404.
  - **Error codes:** the envelope's `code` is an enum of the codes a client can receive, meaning every non-500 code plus `internal_error`. The rule "every 500 goes out as `internal_error`" is written next to the registry in core, and step 7's error handler enforces it.
  - **Event types:** `archived: boolean` in responses mirrors the PATCH field. `examplePayload` is any JSON value, and `null` means "no example".
  - **Endpoint URLs:** the contract checks only the shape (`http`/`https`, ≤ 2,048 characters). The service applies `checkEndpointUrl` with `SENDHOOK_ALLOW_PRIVATE_URLS` on every create and update, which also covers library calls.
  - **Tenants:** upsert leaves missing fields alone on update and starts them empty on create. `metadata` is replaced whole. Tenant `name` is bounded at 256 characters.
  - **Endpoint event types:** a repeated name in `eventTypes` is rejected, not silently removed.
  - **Not exposed yet:** `disabledReason` and `rateLimitPerSec` stay out of the endpoint response until the features that set them (M3). Adding a response field later isn't breaking.
- **Services will use these types** (step 6): they take parsed request types and return resource types, so `sendhook` depends on `contracts`. Library calls in M2 are parsed with the same schemas.
- **Core changes:** `eventTypeNamePattern` and `tenantExternalIdPattern` are exported, so the schemas use the same regexes and OpenAPI shows them as `pattern`.
- **No unit tests**, per CLAUDE.md: these schemas are Zod behaviour, covered by step 7's route tests and the OpenAPI snapshot. A throwaway script checked the following, then was deleted:
  - the codec in both directions, including an invalid `Date` failing to encode
  - unknown fields stripped on encode
  - pagination edge cases (`0`, `201`, `abc`, repeated `limit`, empty cursor, unknown key)
  - ID prefixes, URL schemes, repeated event types, the 51st metadata key
  - type compatibility between `JsonValue` and the contract types, both ways
  - the rendered OpenAPI components
- **A `__proto__` metadata key** is dropped by Zod (assigning a string to `__proto__` is a no-op), so it can't pollute anything. Over HTTP, Fastify's prototype-poisoning guard rejects the body first.
- **Docs updated in this step:**
  - **Spec §6:** conventions (identifiers, the 500 rule, `validation_failed`, list and PATCH semantics, timestamps, limits), the endpoint PATCH `status` values, and the split event-type routes.
  - **Spec §13 and CLAUDE.md:** `packages/contracts` in the layout and the dependency direction.
  - **Leftover from ADR 0012:** `Bearer sk_…` became `shk_…` in spec §6 and CLAUDE.md.

## Step 6 notes (2026-11-29)

- **Layering:** routes (step 7) → services (`packages/sendhook`) → scoped repositories (`packages/db`) → Drizzle. Services never write SQL. Routes never touch the database.
- **`packages/db` additions:**
  - **`scope.ts`.** `forProject(db, projectId)` returns `{ apiKeys, tenants, eventTypes, endpoints }`. `forTenant(db, tenant)` returns `{ endpoints }`, and its argument is a tenant row a project scope returned. The package exports only these two, never the repository factories, so nothing outside `db` can build an unscoped query.
  - **Repositories** (`repositories/*.ts`). One file per resource, each with an explicit interface. They return rows, or `undefined` / `false` for "not found" and "conflict". Services turn those into errors.
  - **Two documented unscoped operations.** `ensureProject` (the CLI's init) and `lookupApiKey` (auth) are the operations that establish a scope.
  - **`pagination.ts`.** Keyset paging. The cursor is the base64url of the last sort key. It must survive a decode/encode round trip and match the key's pattern, otherwise the error is `invalid_cursor`.
  - **`results.ts`.** `violatesConstraint(error, name)` sees through Drizzle's `DrizzleQueryError` to pg's `DatabaseError`, narrowing with `instanceof`, no cast. `onlyRow()` is for statements that must return a row.
- **Query decisions:**
  - **Conflicts don't throw.** Event-type create uses `ON CONFLICT DO NOTHING RETURNING`: an empty result means the name is taken, so there's no error to parse, and the constraint decides between concurrent creates.
  - **Tenant upsert is one statement.** `ON CONFLICT DO UPDATE` sets only the provided fields plus `updated_at`, because `$onUpdate` doesn't apply to upserts. `created` means "the returned ID is the one we generated", which avoids the `xmax = 0` trick.
  - **`ensureProject`** uses `DO UPDATE SET slug = excluded.slug`, so RETURNING always gives the row with no race. An existing project keeps its name.
  - **Endpoint update** is `UPDATE … FROM tenants … RETURNING`, so the response's external `tenantId` comes from the same statement.
  - **Endpoint create** catches only the `endpoints_tenant_fk` violation (the tenant was deleted between lookup and insert) and reports `tenant_not_found`. Every other error is rethrown.
  - **The secret stays out of reads.** Reads list their columns explicitly, without `secret_encrypted`. Only `findSecret` selects it.
  - **Writes go through allow-lists.** Every write copies the settable fields one by one, so a stray property (a body's `id`, say) can never reach a column. That's CLAUDE.md's "never merge untrusted objects".
  - **An empty PATCH is a read.** There's no write, and `updated_at` doesn't move.
  - **Setting an endpoint's `status`** clears `disabled_reason`.
  - **Archiving twice** keeps the first `archived_at` (`coalesce`).
  - **`last_used_at`** is written only when it's over 60 s old, judged by the database's `now()`. The update repeats the condition, so concurrent requests write at most once.
- **List order:**
  - **Tenants and endpoints:** newest first by ID.
  - **Event types:** alphabetical by name, a deviation from §4.5. The unique `(project_id, name)` index serves that order (there's no `(project_id, id)` index on event types), and a catalog reads better by name.
- **Found while verifying: ULIDs order to the millisecond.** IDs made in the same millisecond sort by their random bits, so "newest first" is exact only to the millisecond. Paging is still correct, because the order is total and stable. The comments in `ids.ts`, `tenants.ts` and `messages.ts` and spec §6 now say so. Monotonic ULIDs would only help within one process, so they weren't added.
- **`packages/sendhook` (new):**
  - `createServices({ db, secretBox, allowPrivateUrls, audit })` returns `{ projects, apiKeys, tenants, eventTypes, endpoints }`. There's no `clock` option (planned in §4.6), because nothing needs one yet.
  - **`Caller` = `{ projectId, actor }`.** Every scoped method takes one, built from credentials only: `apiKeys.authenticate()`, or the CLI after `projects.ensure()`. `Actor` is `api_key` (with its ID) or `cli`. Step 7's `request.operator` from §4.7 becomes `request.caller`.
  - **Audit events come from services, not routes.** They go through the `audit` sink, after the change: `{ action, actor, projectId, targetId }`, IDs only. That covers HTTP, the CLI and the M2 library alike. Actions: `api_key.create`, `api_key.revoke`, and `endpoint.create`, `endpoint.update`, `endpoint.delete` and `endpoint.reveal_secret`.
  - **What services do:** generate IDs (the endpoint ID has to exist before encryption, as the AAD), generate and encrypt secrets, check URLs with `checkEndpointUrl`, map rows to the contract resource types and throw the `*_not_found` errors.
  - **URL problems** use `validationFailed([{ path: ["url"], message }])`. That's the same shape step 7 gives Zod issues, so clients handle both the same way. The messages come from a `Record<EndpointUrlProblem, string>`, which is exhaustive at compile time without a `switch`.
  - **`apiKeys.authenticate`** returns the same `unauthorized` for malformed, unknown and revoked keys. A malformed key or a bad checksum never reaches the database. Looking a key up by its SHA-256 doesn't need `timingSafeEqual`, and the comment says why.
  - **`apiKeys.revoke`** exists because step 7's revoked-key test needs a way to revoke. It's idempotent, and an unknown key is `api_key_not_found`.
  - **`private: true` until M2.** The public facade and the tsdown build arrive then. Internal packages are devDependencies (ADR 0010).
  - **`isolatedDeclarations` is on.** A probe confirmed it checks only this package's own files, so Zod- and Drizzle-inferred types in internal packages aren't flagged.
- **Core:**
  - New error codes: `validation_failed`, `invalid_cursor`, `unauthorized`, `tenant_not_found`, `endpoint_not_found`, `event_type_not_found`, `api_key_not_found` and `event_type_exists`.
  - New helper: `validationFailed(issues)`, plus the `ValidationIssue` type.
  - `project_slug_taken` wasn't needed: `ensureProject` replaces a plain create.
  - Messages are generic and never echo input.
- **No new tests**, per §10: steps 7 and 8 test this through the API and CLI. A throwaway integration test (6 cases against real Postgres) checked the following before being deleted:
  - every service operation
  - cross-project isolation on every endpoint, tenant and event-type operation
  - pagination across pages, and bad cursors
  - SQL `NULL` for an empty example payload
  - archive idempotence
  - the `last_used_at` throttle
  - the tenant-deleted race path

  Three injected bugs were each caught, then reverted: dropping the project filter on endpoint lookups, dropping the cursor round trip, and always reporting `created`.
- **For step 7:**
  - `DrizzleQueryError` carries `query` and `params` (tenant metadata now, full payloads in M2). The error handler and the pino serializers must never log `params`.
  - The D9 dependencies need the author's approval first.
- **For later:**
  - Deleting a tenant or endpoint cascades in one statement. With a large delivery history, that could hit the 10 s `statement_timeout`. Revisit in M3 together with retention batching.
  - The published `.d.ts` (M2): oxc isolated declarations can't infer the contract types (`z.output<…>`). Choose between tsdown's `tsgo` declaration emit and explicit interfaces.
  - M1 has no user-facing way to revoke an API key until the M4 admin API.
- **Docs updated in this step:**
  - **Spec:** §6 (list order, cursor errors), §12 (services emit audit events) and §13 (`docs/plans`, `docs/state.md`).
  - **CLAUDE.md:** the scoped-access rule now names `forProject` / `forTenant` and the two unscoped operations; the audit rule says services emit; `docs/state.md` (the session hand-off file the author asked for) is now listed.

## Step 7 notes (2026-11-29)

- **`apps/server`** (`@sendhook/server`, private):
  - `main.ts` is the composition root. `lifecycle.ts` holds the crash handlers and the graceful shutdown. `logger.ts` creates the pino logger.
  - `http/` holds `build-app.ts`, `validation.ts`, `error-handler.ts`, `request-hooks.ts`, `request-context.ts`, `api-key-auth.ts` and `openapi.ts`, plus `routes/` (`health.routes.ts`, `responses.ts` and `v1/` with `index.ts`, tenants, endpoints and event types).
  - The `roles/api.ts` file from §3 became a `switch (config.role)` in `main.ts`, with `assertNever`. `assertNever` now exists in core, for its first exhaustive switch.
- **D9 changed: no new dependencies beyond the approved list.**
  - `fastify-plugin` isn't needed. The hooks and error handler are plain functions called on the root instance in `buildApp`, and `/v1` auth is an encapsulated `onRequest` hook, which is exactly the scoping we want.
  - `pino-pretty` is deferred until someone wants pretty local logs. `knip` moves to step 9.
  - `openapi-types` was added as a dev dependency. It's types only (12.1.3, MIT, no dependencies, no install scripts), and a **required peer** of fastify-type-provider-zod that `strictPeerDependencies` won't install without. CLAUDE.md's approved list now names it.
  - Catalog: `fastify` ^5.12.8, `fastify-type-provider-zod` ^7.0.0, `@fastify/swagger` ^9.9.5, `@fastify/swagger-ui` ^6.1.5, `pino` ^10.4.0, `openapi-types` ^12.1.3.
- **Request validation uses our own compiler** (`validation.ts`, 10 lines) instead of the provider's. The provider's reports a `/`-joined path, which is lossy for keys containing `/`, and copies every Zod issue field, including any `input`. Ours returns `validationFailed(issues)` (path and message only), so the error handler handles it like any `SendhookError`. Responses still use the provider's `serializerCompiler`, which encodes with Zod, so `Date`s become ISO strings and unlisted fields are dropped.
- **Error handler.** Every non-2xx response is the envelope.
  - **`SendhookError`:** its own status; a 500 goes out as `internal_error`.
  - **Fastify's errors:** mapped by code. Body too large is 413 `payload_too_large`. A wrong media type is 415 `unsupported_media_type`. Invalid or empty JSON, including a `__proto__` key, is 400 `invalid_json`. Any other Fastify 4xx is 400 `invalid_request` with a generic message, because Fastify's messages can quote input.
  - **Response-serialization failures:** 500.
  - **Unknown routes:** 404 `not_found`.
  - **Logging:** 500s at `error`, 503s at `warn`. 401s also get `WWW-Authenticate: Bearer`.
  - **New codes:** `invalid_json`, `invalid_request`, `not_found`, `payload_too_large`, `unsupported_media_type` and `service_unavailable`.
- **Bug found and fixed (test first): NUL characters.**
  - Postgres can't store U+0000 in `text` or `jsonb`, so a tenant name or example payload containing `"\u0000"` reached the database and came back as a 500.
  - `storableString` in contracts now refuses it, for every request string and for the strings and keys inside `jsonValue`. `send()` payloads in M2 inherit this. Endpoint URLs check it separately, because the URL parser accepts and percent-encodes a NUL while the raw string is what gets stored.
  - The test fails with 500 when the fix is switched off.
- **Logging never leaks query values.**
  - `DrizzleQueryError` puts the query's parameters in its message (and so its stack). Postgres's message and detail can quote values (22P02 does).
  - `summarizeDatabaseError` in db keeps only the SQL text plus code, constraint, table, column, severity and routine. `serializeError` in the server is an allow-list for everything else.
  - Fastify merges an instance's own serializers over its defaults, so ours applies to the lines Fastify writes too. The health test proves this through `request.log`.
- **Fastify settings:**
  - Request IDs are `req_<ulid>`, echoed in `x-request-id`; a client-sent ID is ignored.
  - `requestTimeout` is 30 s.
  - `routerOptions.maxParamLength` is 256: the default of 100 would refuse long tenant IDs, and a test covers a 256-character ID. The top-level option is deprecated.
  - `forceCloseConnections: "idle"` and `return503OnClosing: true`.
  - `text/plain` parsing is removed, so it's a 415.
  - `LogController` replaces the deprecated `requestIdLogLabel`.
- **Shutdown 503s come from Fastify, with its own body.** A custom gate that answered with the envelope was built and then dropped: `inject()` refuses to run once `close()` has started, so testing it needed a real socket racing the shutdown, which would be flaky. Spec §6 tells clients to retry any 503.
- **Headers:**
  - `x-content-type-options: nosniff` on every response.
  - **`cache-control: no-store` on every `/v1` response**, not only create and reveal-secret as §4.7 planned: the responses all carry tenant data. CLAUDE.md is updated.
  - No CORS: the API is server-to-server.
- **OpenAPI:**
  - 3.1, with components from `.meta({ id })`. `/v1` routes get `security` from an `onRoute` hook, so it can't be forgotten. Tags per resource.
  - Each route declares its error statuses through `routes/responses.ts`. A 204 is declared as `z.null()`, which @fastify/swagger documents with no content.
  - The provider writes every named schema twice (`Tenant` and `TenantInput`). `withoutUnusedSchemas` drops any component the paths don't reference, transitively, which takes it from 22 components to 12.
- **`pingDatabase(pool)`** (db) backs `/readyz`. It's `SELECT 1` with pg's per-query `query_timeout` of 1 s, which @types/pg doesn't declare, so it's passed through a typed variable.
- **`pnpm dev`** brings up Compose (`up --detach --wait`), then runs `node --watch --env-file-if-exists=../../.env src/main.ts`. No dotenv dependency.
- **Lint and format changes:**
  - `oxc/no-async-endpoint-handlers` is off. It's an Express rule, and Fastify awaits async handlers and sends rejections to the error handler.
  - `**/__snapshots__/` is in `.prettierignore`, because Prettier was reflowing the OpenAPI snapshot so it no longer matched byte for byte.
- **Tests:** 9 files and 60 tests, about 2.5 s with the container already running.
  - **Route tests:** tenants (9), endpoints (17, including a 10-row validation table) and event types (5).
  - **Auth (9 cases):** includes "broken JSON from a stranger is still a 401".
  - **Isolation:** routes are discovered from the OpenAPI document. A route that takes a body fails the test until `bodies` has one. B's data is checked afterwards.
  - **Errors (10 cases).**
  - **Health and failure:** with the pool closed, `/readyz` is 503 and `/v1` is a generic 500, and no key, key hash or `params:` appears in the logs.
  - **OpenAPI snapshot.**
  - **Logger:** a real 22P02 error's value stays out of the log.
  - Three injected bugs were each caught, then reverted: no project filter on endpoint lookups (isolation failed), the auth hook unregistered (37 failures), and pino's default error serializer (both log-safety tests failed).
- **Smoke test:** the real server against Compose Postgres migrated on boot and served `/healthz`, `/readyz`, `/docs` and `/docs/json`. `/v1` without a key got a 401 with the headers above. SIGTERM shut it down cleanly. The container and volume were removed afterwards.
- **Docs updated in this step:**
  - **Spec:** §6 (content-type errors, auth failures, response headers, NUL, OpenAPI location, shutdown 503s) and §12 (`requestId` and the error serializer).
  - **CLAUDE.md:** `openapi-types` on the approved list, the `pnpm dev` description, and `no-store` on operator API responses.

## Step 8 notes (2026-12-01)

- **`packages/cli`** (`@sendhook/cli`, private until release; no build yet, because nothing is published before 0.1.0):
  - `run(args, env, io)` returns an exit code: 0 ok, 1 failed, 2 wrong usage. `main.ts` is the only file that touches `process`.
  - `parse-command.ts` parses strictly with `node:util` `parseArgs`. A wrong command line is a returned value, not an exception, and gets exit 2 plus the usage.
  - `commands/migrate.ts` and `commands/init.ts` hold the two commands.
  - `describe-error.ts` turns any error into one safe line. `output.ts` holds the stdout/stderr types.
- **Output contract:** for `init`, stdout carries the API key alone, so `KEY=$(pnpm -s sendhook init)` works. Progress, notes and an `audit:` line go to stderr. The CLI's audit sink is its stderr, IDs only.
- **`init` needs only `DATABASE_URL`.** It creates projects and API keys, and keys are hashed, not encrypted, so no encryption keys are involved.
  - `loadCliConfig` in config reuses the server's `DATABASE_URL` rule and its `config_invalid` error. It doesn't check server-only variables: a shared env file's server setting shouldn't block a migration.
  - `sendhook` now also exports `createProjectService` and `createApiKeyService`, so the CLI builds only those. This goes beyond §4.6, which planned only `createServices`.
- **`init` details:**
  - `--slug` defaults to `default`. `--name` defaults to the slug, which differs from the "Default" planned in §4.8, but is simpler and predictable. The name is used only on create.
  - The API key is named "Created by sendhook init".
  - Running it again reuses the project (`ensureProject`) and prints a new key. That's the M1 way to get another key.
- **One slug rule.** `projectSlugPattern` and `isProjectSlug` are in core. The DB's `projects_slug_check` is built from the same constant via `sql.raw` (a compile-time constant with no quote). drizzle-kit reported "No schema changes", so the SQL is identical.
- **Errors in the terminal** follow the cause chain. Database errors are named by Postgres code and constraint only, for the same reason as the server's log serializer: Drizzle and Postgres messages can carry query values. Connection errors that have an empty message fall back to their code (`ECONNREFUSED`).
- **Root scripts:**
  - `pnpm sendhook <command>` is `node --env-file-if-exists=.env packages/cli/src/main.ts`.
  - `pnpm db:migrate` is `pnpm sendhook migrate`.
- **Test 14** (`cli.int.test.ts`, 13 cases, run in-process against an empty database):
  - `init` migrates, creates `default` and prints a working key on stdout alone.
  - Running it again gives a new key for the same project, and there's still only one project with that slug.
  - `--slug` and `--name` work.
  - `migrate` reports "up to date".
  - Six usage errors give exit 2.
  - `--help` prints the usage.
  - A missing `DATABASE_URL` gives exit 1 and names the variable.
  - An unreachable database gives exit 1 and never prints the password.
  - "Works" means the key passes `apiKeys.authenticate`, the same check the API's auth hook runs.
  - Three injected bugs were each caught, then reverted: the key also written to stderr, slug validation disabled, and the database URL echoed in an error.
- **The "Done when" demo ran end to end** against Compose Postgres, with the environment passed inline and no `.env` written:
  - `pnpm sendhook init` printed only the key.
  - `POST /v1/tenants` returned 201.
  - `POST /v1/tenants/cus_123/endpoints` returned 201 with the `whsec_` secret.
  - `GET` on that endpoint returned 200 without the secret.
  - A second `init` reused the project.
  - SIGTERM shut the server down cleanly. The container and volume were removed afterwards.
- **Not added:** `sendhook api-keys revoke`. M1 still has no user-facing revoke until the M4 admin API. It's raised with the author as an option.
- **Docs updated in this step:**
  - **Spec §10:** a CLI subsection covering commands, output, exit codes, errors and flags.
  - **CLAUDE.md:** the commands list (`pnpm sendhook`, `pnpm db:migrate`).

## Step 9 notes (2026-12-01)

- **Files:**
  - `.github/workflows/ci.yml` (jobs `check`, `integration`, `postgres`), `codeql.yml` and `zizmor.yml`.
  - `.github/actions/setup/action.yml`: a composite action with pnpm, Node from `.nvmrc` with the pnpm store cached, and a frozen install. The pins live there once.
  - `.github/dependabot.yml` and `.github/pull_request_template.md` (the definition of done, plus "`docs/state.md` is current").
- **Node 26 only (the author's decision, 2026-12-01).** The repo requires Node ≥ 26.13 (`engineStrict`), and nothing is built for publishing yet. The 22/24/26 matrix arrives with the tsdown builds (M6) and tests those builds. CLAUDE.md's stack row and spec §11 now say so.
- **Pins:** each action is pinned to its **commit** SHA, resolved with `git ls-remote` (`refs/tags/<tag>^{}`).
  - pnpm/action-setup and codeql-action use annotated tags, so the plain tag listing showed the tag-object SHA. That doesn't work as a pin.
  - Versions: checkout v7.0.1, setup-node v7.1.0, pnpm/action-setup v6.1.1, codeql-action v4.39.5 and zizmor-action v0.9.2. Each release was at least 6 days old.
  - zizmor itself is pinned to 1.33.1, because the action defaults to `latest`.
- **`$/.github/actions/setup`:** GitHub's self-repository syntax (changelog 2026-07-30), suggested by zizmor's `self-repository` audit.
  - Unlike `./…`, it resolves to the repository at the running commit, so a file written by an earlier step can't stand in for the action. It also counts as pinned under the "require actions pinned to SHAs" policy in the manual settings.
  - actionlint 1.7.12, the newest release (March 2026), doesn't know the syntax yet. If actionlint ever joins CI, it needs a release that does.
- **Changes to §8's plan:**
  - **Dependabot cooldown is 7 days, not 3** (zizmor's `dependabot-cooldown` minimum). Security updates aren't subject to it.
  - **Dependabot ecosystems:** `docker-compose` for `/deploy` (no Dockerfile exists yet).
  - **Dependabot groups:** `fastify`, `drizzle`, `vitest`, `testcontainers`, `oxlint` and `types`, with no catch-all.
  - **Dependabot ignores:** major bumps of `@types/node` (kept at the Node 22 floor) and of the dev `postgres` image.
  - **zizmor fails the job** (`advanced-security: false`, with annotations) instead of uploading SARIF.
  - **CodeQL** uses `build-mode: none` and `security-extended` queries.
  - **The Postgres matrix job** is named `postgres`, runs on push to `main`, weekly and `workflow_dispatch`, and sets `SENDHOOK_TEST_PG_IMAGE=postgres:<major>`.
  - **`TURBO_TELEMETRY_DISABLED=1`** in CI, as step 1 promised.
- **knip** (the author approved it: 6.49.0, ISC, no install scripts in it or its 11 direct dependencies):
  - **No `knip.json`.** Its plugins already find every entry (Vitest's projects and global setup, drizzle config, the `main.ts` files and scripts named in package.json).
  - **Findings, all fixed:** an unused direct `testcontainers` dependency in `packages/testing` (it comes with `@testcontainers/postgresql`; removed from the catalog too), and five exports nothing imported (`serializeError`, `exitCodes`, `maxPageSize`, `defaultPageSize`, `tenantExternalId`).
  - **Default mode.** `--include-entry-exports` was tried and rejected: it flags the exported types that appear in exported signatures (`TenantChanges` and the like), which callers need.
  - **D9 resolved:** `fastify-plugin` wasn't needed (step 7), `pino-pretty` is deferred, and `knip` is added.
- **Validated locally, since there's no remote yet:**
  - zizmor 1.33.1 (offline, pedantic persona) reports no findings. Offline skips the impostor-commit check, which the `ls-remote` resolution covers.
  - actionlint passed before the switch to `$/`. Its only complaint since is the syntax it predates.
  - Locally, everything `ci.yml` runs passes: `pnpm check` (143 unit tests), `db:check`, knip, build (no tasks yet) and 83 integration tests.
  - The tools were run with the author's OK. The actionlint image was removed afterwards; uvx keeps zizmor in `~/.cache/uv`.
- **Not verified yet:** the first real CI run. It needs the GitHub repository, which is set up in step 11's manual settings.
- **Docs updated in this step:**
  - **CLAUDE.md:** the Node row, the approved list (`knip`), the commands (`pnpm knip`), and the CI and Dependabot rules (`$/`, zizmor fails, 7-day cooldown).
  - **Spec §11:** the CI line.

## Step 10 notes (2026-12-02)

- **The row's checklist was already done.** Every item landed with its own step (steps 4–9): CLAUDE.md's layout, commands, core rule, error class and approved list; spec §4, §6, §10 and §13; ADRs 0010–0012 and 0003's status. Step 10 was the cross-check.
- **References, checked mechanically:** a throwaway script listed every `spec §N` in the docs, code comments and workflows (about 40 outside this plan, plus the spec's own), every `ADR NNNN` and every relative Markdown link.
  - All of them resolve.
  - Each reference outside this plan was then read in context; each points at the right topic.
- **Contradictions found and fixed:**
  - **CLAUDE.md:** the install-script rule named `onlyBuiltDependencies`, but pnpm 11 here uses `strictDepBuilds` + `allowBuilds`.
  - **CLAUDE.md:** `waitFor` doesn't exist yet. The plan's `packages/testing/src/wait-for.ts` is deferred to the first test that has to wait (M2), and CLAUDE.md now says so.
  - **CLAUDE.md:** the layout now says each package appears with its milestone, and that `docs/state.md` lists what exists.
  - **Spec §6:** validation is done by the server's own compiler (step 7), not by the type provider's.
  - **Spec §13:** migrations ship as code (ADR 0011), not as SQL files.
  - **Spec §14:** "tsdown builds" moved from M1 to M6 together with the Node 22/24/26 matrix (the author's Node decision in step 9). The M1 row now names knip, the operator REST API and the CLI.
  - **README:** the commands are current (`pnpm check` includes unit tests; `pnpm test`, `pnpm dev`, `pnpm sendhook init`).
  - **This plan's header:** status "Approved; in progress", and the step notes win where they differ from §1–§12.
- **Left as they are, on purpose:**
  - §1–§12 of this plan stay as approved (`request.operator`, `roles/api.ts`, `security-headers.ts`, `fastify-plugin`, `factories.ts`), because the step notes record every change.
  - ADR 0012's mentions of `sk_` are its history.
  - `tokens.test.ts` keeps a Stripe-style `sk_live_…` key as a negative example.
  - The plan's `json.ts` is still deferred (step 2 notes), and so is `wait-for.ts` (above). Test factories ended up as `apps/server/src/test/build-test-app.ts` (step 7).
- **Still open, as recorded in `docs/state.md`:** the published `.d.ts` approach (M2), the Node matrix and builds (M6), cascade deletes on large histories (M3), and API key revoke before M4.

## Step 11 notes (2026-12-06)

- **Pushed to GitHub** (https://github.com/nihar-hegde/sendhook, public), with the author's choices:
  - `main` holds only the first commit. All Milestone 1 work is on `m1/skeleton`, in [pull request #1](https://github.com/nihar-hegde/sendhook/pull/1), to be merged with "Rebase and merge".
  - Before the first push, history from the core commit on was rewritten once, to replace a realistic-looking fake Stripe key in `tokens.test.ts`. GitHub push protection rejects such keys. The row now builds the key at runtime. Nothing else changed, and the old commits are on the local branch `backup/before-first-push`.
- **The first real CI run is green:** `check`, `integration`, `codeql` and zizmor, plus GitGuardian (an app on the author's account).
  - CodeQL's one alert (`js/insufficient-password-hash` on `hashToken`) is a false positive by design: 256-bit random keys, SHA-256 for indexed lookup (ADR 0012). It was dismissed with the author's OK.
- **Fresh clone from GitHub** (`m1/skeleton` at `0af2e3b`, in a scratch folder):
  - `pnpm install --frozen-lockfile`, `pnpm check` (143 unit tests), `pnpm db:check`, `pnpm knip` and `pnpm build` (no tasks yet) pass.
  - `pnpm test` passes: 226 tests in 17 files.
- **The "Done when" demo, run from the fresh clone:**
  - `pnpm sendhook init` printed only the key.
  - `POST /v1/tenants` returned 201.
  - `POST /v1/tenants/cus_123/endpoints` returned 201 with its `whsec_` secret.
  - `GET` on that endpoint returned 200 without the secret.
  - SIGTERM shut the server down cleanly. The container and volume were removed afterwards.
- **GitHub settings,** applied through the API with the author's OK and each read back:
  - **Ruleset "Main Protect V1"** (the author's): narrowed from every branch (`~ALL`) to the default branch.
    - Before, it blocked deleting any branch, so merged branches, Dependabot's included, couldn't be cleaned up.
    - It keeps "no deletion" and "no force push", and adds:
      - linear history
      - pull requests required (0 approvals, since a sole maintainer can't approve their own PR; conversations must be resolved; merge methods rebase and squash)
      - required checks `check`, `integration` and `codeql`, each pinned to the GitHub Actions app (`integration_id` 15368), so another app can't satisfy them with a same-named status
    - zizmor isn't required: it only runs when `.github/` changes, and other PRs would wait forever for it.
  - **Turned on:** Dependabot alerts and security updates, private vulnerability reporting, and "require actions pinned to a full-length commit SHA" (`$/` counts as pinned, which is why step 9 uses it).
  - **Merge methods:** rebase and squash only (no merge commits), and merged branches are deleted automatically.
  - **Already right:** secret scanning with push protection, and read-only default workflow permissions.
  - **Not turned on (optional):** generic-pattern secret scanning (it would flag the tests' fake connection strings), secret validity checks, and an allow-list of actions.
- **Still to happen:**
  - The first run under the SHA-pinning policy is the next push.
  - Dependabot's version updates start once `.github/dependabot.yml` is on `main`, after the merge.
  - The Postgres 15–19 matrix runs on that push to `main`.
- **Milestone 1 "Done when":** CI green ✓ (on PR #1), fresh clone ✓, curl demo ✓. The milestone is complete when PR #1 is merged.

---

## 1. Decisions to confirm

Each one has a recommendation; the plan assumes it. Anything that changes a spec or ADR is written up in the same step that implements it.

| # | Decision | Recommendation | Why |
| --- | --- | --- | --- |
| D1 | GitHub repo visibility | **Public from the first push** | CodeQL, secret scanning, push protection and OpenSSF Scorecard are free on public repos. On a private repo CodeQL needs GitHub Advanced Security, so we'd drop it until launch. |
| D2 | How library mode picks a project | Add `projects.slug` (unique). `sendhook init` and, later, `new Sendhook({ project: "default" })` use it. | The spec is silent here. Without a binding, library calls have no project. |
| D3 | API key format | `shk_` + base62(32 random bytes) + 6-character base62 CRC32 checksum (GitHub-token style), instead of `sk_` | `sk_` clashes with Stripe keys. A distinctive prefix lets secret scanners find leaked keys, and the checksum rejects typos before a DB lookup. CRC32 comes from the standard library (`zlib.crc32`). |
| D4 | How migrations ship | Embed the SQL in a generated TS module (`migrations.generated.ts`) instead of shipping `.sql` files | Operators' bundlers (esbuild, webpack, Vercel's file tracing) silently drop non-JS files. This needs an ADR that supersedes the shipping detail in ADR 0003. |
| D5 | Migrate on server boot | On by default, under the advisory lock; `SENDHOOK_MIGRATE_ON_BOOT=false` to opt out | One less step for self-hosters. The lock makes concurrent boots safe. |
| D6 | Deleting an endpoint | Hard delete that cascades to its deliveries and attempts | Simple and privacy-friendly. Alternative: soft delete to keep history. |
| D7 | URL identifiers | Tenants by the operator's external ID (`/v1/tenants/cus_123`); event types by name (`/v1/event-types/invoice.paid`); everything else by our prefixed ID | Matches spec §3. The spec's `PATCH /v1/event-types` needs some identifier. |
| D8 | Two new private packages | `packages/contracts` (Zod API schemas and error codes, shared by server, SDK and dashboard) and `packages/testing` (test harness) | The old CLAUDE.md said "schemas shared by API, SDK, dashboard" but no package held them. Test helpers shouldn't live in production packages. |
| D9 | Extra dependencies to approve | `fastify-plugin` (official; needed so decorators like `request.operator` are visible outside their plugin), `knip` (dev; finds unused files, exports and dependencies) and `pino-pretty` (dev; readable local logs) | Each does one job well, has no install scripts, and is maintained. |
| D10 | Git hooks | None. CI is the gate, and `pnpm check` before committing is a convention. | Hooks slow commits and are easy to bypass. CI can't be. |

---

## 2. Principles this plan applies

- **Functional core, imperative shell.** `packages/core` is pure and does the business logic. Services orchestrate it. Apps wire everything up and do the I/O.
- **One composition root per process.** `apps/server/src/main.ts` and `packages/cli/src/main.ts` build the dependency graph by calling factory functions. No module-level singletons, global pools or service locators. Tests build the same graph with test config.
- **Parse at the edges, typed inside** (`CLAUDE.md` → Code conventions). Zod at the boundaries. Branded IDs inside, so a `TenantId` can't be passed where an `EndpointId` is expected.
- **Scope by construction.** Tenant data is reachable only through `forProject()` / `forTenant()` objects built from an authenticated context.
- **Schema-first HTTP.** Every route declares params, query, body and response schemas. Validation, TypeScript types and OpenAPI all come from those schemas.
- **Nothing ahead of need.** No empty packages, stub roles or unused config vars. A package, env var or role appears with the first code that uses it.

### Type-safety rules (no shortcuts)

`any` is banned (`typescript/no-explicit-any`). Type-aware lint rules (`no-unsafe-assignment`, `-call`, `-member-access`, `-return`, `-argument`) stop `any` that comes *from libraries* from spreading. These are the usual sources of `any` and how each is handled:

| Source | Pattern |
| --- | --- |
| `JSON.parse` | `parseJson(text): unknown` in core, then Zod |
| `catch (err)` | `unknown` (strict mode), narrowed with `instanceof` or `isSendhookError(err)` |
| Raw SQL results | Prefer Drizzle's typed queries. Raw `sql` results go through a Zod schema. `sql<T>` is allowed only for trivial scalars such as `SELECT 1`. |
| `request.body`, `params`, `query` | Only inside routes typed by the Zod type provider (`FastifyPluginAsyncZod`) |
| `process.env` | Only in `packages/config`, and only through the env schema |
| Event emitter payloads | Typed listener signatures (e.g. `pool.on("error", (err: Error) => …)`) |
| Branding IDs | The only `as` cast lives in `ids.ts` behind `parseId()` / `newId()`, with a comment proving it safe |
| Literal config objects | `satisfies` instead of an annotation or a cast |
| Unions | `switch` with an `assertNever` default |

Where an `any` or a cast is truly unavoidable (a broken third-party type), it gets a disable comment with a reason and a link to the upstream issue. That's the only escape hatch, and review checks it.

---

## 3. Folder structure at the end of Milestone 1

```
sendhook/
├─ .changeset/                 config.json, README.md
├─ .github/
│  ├─ workflows/ci.yml         format, lint, typecheck, unit, integration, build, db:check, knip
│  ├─ workflows/codeql.yml     javascript-typescript; PRs + weekly
│  ├─ workflows/zizmor.yml     audits workflow files
│  ├─ dependabot.yml           npm, github-actions, docker; cooldown; explicit groups
│  └─ pull_request_template.md the definition-of-done checklist
├─ .vscode/                    extensions.json (oxc, prettier), settings.json (format on save)
├─ apps/
│  └─ server/
│     ├─ package.json, tsconfig.json
│     └─ src/
│        ├─ main.ts            composition root: config → logger → pool → migrate → role → signals
│        ├─ lifecycle.ts       crash-only handlers, graceful shutdown with a 15 s budget
│        ├─ roles/api.ts       builds the app and listens
│        ├─ http/
│        │  ├─ build-app.ts    Fastify factory (no listen); used by main.ts and every HTTP test
│        │  ├─ request-context.ts  typed `request.operator` (declaration merging)
│        │  ├─ plugins/
│        │  │  ├─ error-handler.ts     SendhookError / validation / Fastify errors → error envelope
│        │  │  ├─ api-key-auth.ts      Bearer shk_… → request.operator
│        │  │  ├─ openapi.ts           @fastify/swagger + swagger-ui at /docs
│        │  │  └─ security-headers.ts  nosniff, no-store on secret responses
│        │  └─ routes/
│        │     ├─ health.routes.ts             /healthz, /readyz
│        │     └─ v1/
│        │        ├─ index.ts                  mounts /v1 with auth
│        │        ├─ tenants.routes.ts         + tenants.routes.int.test.ts
│        │        ├─ endpoints.routes.ts       + endpoints.routes.int.test.ts
│        │        └─ event-types.routes.ts     + event-types.routes.int.test.ts
│        └─ test/
│           ├─ build-test-app.ts               wires the real app to a per-file test database
│           ├─ openapi.int.test.ts             contract snapshot
│           ├─ isolation.int.test.ts           cross-project access → 404 on every route
│           └─ __snapshots__/openapi.json
├─ packages/
│  ├─ core/src/               pure; node:crypto allowed; no fs/net I/O, DB or env
│  │  ├─ index.ts             explicit named exports (no `export *`)
│  │  ├─ errors.ts            SendhookError + error-code registry (code → HTTP status)
│  │  ├─ ids.ts               prefixes, branded Id<P>, newId(), parseId(); ULID inside
│  │  ├─ encoding.ts          base62, Crockford base32, base64url helpers
│  │  ├─ tokens.ts            API keys (generate, checksum, hash, display prefix); whsec_ secrets
│  │  ├─ secret-box.ts        AES-256-GCM key ring, v1 ciphertext format, AAD
│  │  ├─ validation.ts        endpoint URL rules, event-type names, tenant external IDs
│  │  ├─ json.ts              parseJson(): unknown
│  │  └─ assert-never.ts
│  ├─ config/src/             the only place that reads env
│  │  ├─ index.ts
│  │  ├─ server-env.ts        Zod schema for server env vars → ServerConfig
│  │  └─ encryption-keys.ts   parses SENDHOOK_ENCRYPTION_KEYS into a key ring
│  ├─ contracts/src/          Zod schemas for the public REST API (shared with SDK + dashboard later)
│  │  ├─ index.ts
│  │  ├─ common.ts            id params, pagination, error envelope, ISO datetime codec
│  │  ├─ tenants.ts, endpoints.ts, event-types.ts, health.ts
│  ├─ db/
│  │  ├─ drizzle.config.ts
│  │  ├─ migrations/          drizzle-kit output: 0000_init.sql + meta/ (committed)
│  │  ├─ scripts/embed-migrations.ts   writes src/migrations.generated.ts from migrations/*.sql
│  │  └─ src/
│  │     ├─ index.ts
│  │     ├─ schema/           sendhook-schema.ts (pgSchema), one file per table, index.ts
│  │     ├─ client.ts         createPool() / createDb(): timeouts, application_name, pool error listener
│  │     ├─ migrate.ts        the runner (advisory lock, checksums, one transaction per file)
│  │     ├─ migrations.generated.ts
│  │     ├─ scope.ts          forProject(), forTenant()
│  │     ├─ pagination.ts     keyset helpers (ULIDs sort by time → cursor = last id)
│  │     └─ repositories/     projects, api-keys, tenants, event-types, endpoints
│  ├─ testing/src/            private; integration-test harness
│  │  ├─ global-setup.ts      one Postgres container per run; migrated template database
│  │  ├─ database.ts          createTestDatabase(): CREATE DATABASE … TEMPLATE, dropped after the file
│  │  ├─ factories.ts         createProject(), createApiKey(), createTenant(), createEndpoint() via services
│  │  └─ wait-for.ts          waitFor(condition, timeoutMs); for M2+, defined now
│  ├─ sendhook/src/           the library; in M1 only the service layer (the public facade lands in M2)
│  │  ├─ index.ts
│  │  └─ services/            create-services.ts, projects, api-keys, tenants, event-types, endpoints
│  └─ cli/src/                @sendhook/cli, bin `sendhook`
│     ├─ main.ts              node:util parseArgs dispatcher, exit codes
│     └─ commands/migrate.ts, commands/init.ts
├─ deploy/docker-compose.yml  postgres:18 (bound to 127.0.0.1, healthcheck, named volume)
├─ docs/                      spec.md, decisions/, plans/
├─ .editorconfig  .gitattributes  .gitignore  .nvmrc  .prettierrc.json  .prettierignore
├─ .oxlintrc.json  .env.example  knip.json
├─ LICENSE (MIT)  README.md (short; the full README lands in M6)
├─ package.json  pnpm-workspace.yaml  turbo.json  tsconfig.base.json  tsconfig.json  vitest.config.ts
```

The worker, scheduler and mock receiver, plus `packages/queue`, `packages/sdk` and `apps/dashboard`, appear in the milestones that need them.

### Package graph

```
core ◀── config
  ▲  ◀── contracts
  ▲  ◀── db ◀── testing
  └──────── sendhook (services) ◀── apps/server, cli
```

- Each package imports others only through their entry point (`@sendhook/db`), never deep paths. The `exports` maps enforce this.
- pnpm's strict `node_modules` layout makes importing an undeclared dependency fail.
- `import/no-cycle` catches cycles.

---

## 4. Package design

### 4.1 Internal packages are source-only ("just-in-time")
- Internal packages (`core`, `config`, `contracts`, `db`, `testing`) have `"private": true` and `"exports": { ".": "./src/index.ts" }`. They have no build step and no `dist/`.
- Everything that consumes them reads TypeScript directly: Vitest, tsdown, and Node 26 with type stripping in dev.
- Published packages (`sendhook`, `@sendhook/cli`, and later `@sendhook/sdk`) are built by tsdown, which inlines the internal packages they import. Internal packages are listed as **devDependencies** of published packages: tsdown bundles devDependencies and externalizes `dependencies` (confirmed in step 0).
- Typecheck: each package runs `tsc --noEmit` (TS 7) through Turborepo. There are no project references, as Turborepo's docs recommend for just-in-time packages. Because dependents check their dependencies' source too, an error anywhere fails typecheck.
- Relative imports use `.ts` extensions (`allowImportingTsExtensions` + `noEmit`), because Node's type stripping needs them.
- Recorded as ADR 0010.

### 4.2 `packages/core`
- **errors.ts**
  - One `SendhookError` class (`code`, `status`, `message`, `details?`, `cause?`) plus a registry: `const errorCodes = { tenant_not_found: 404, … } as const satisfies Record<string, number>`.
  - `ErrorCode` is the key union. A typed `code` already discriminates, so subclasses would only add surface. CLAUDE.md's "subclasses" wording is updated to match.
- **ids.ts**
  - `type Id<P extends IdPrefix> = string & { readonly __brand: P }`.
  - `newId(prefix, now?, random?)` → `ep_01J…`: a 26-character ULID with a 48-bit millisecond timestamp and 80 random bits, in Crockford base32.
  - `parseId(prefix, value)` → `Id<P>`, or `SendhookError("invalid_id")`.
- **tokens.ts**
  - API key: `shk_` + base62(32 bytes) + base62(CRC32) padded to 6 characters. `verifyApiKeyFormat()` checks the shape and checksum.
  - `hashToken()` returns SHA-256 hex. `displayPrefix()` returns the first 12 characters.
  - Endpoint secret: `whsec_` + base64(24 bytes).
- **secret-box.ts**
  - `encrypt(plaintext, aad, keyRing)` → `v1.<keyId>.<base64url(iv ‖ ct ‖ tag)>`, with a random 12-byte IV and AES-256-GCM.
  - `decrypt()` picks the key by ID. An unknown key raises `encryption_key_not_found`; a failed authentication raises `decryption_failed`.
- **validation.ts**
  - Endpoint URL, checked syntactically in M1:
    - `https:` only, unless private URLs are allowed
    - no user or password in the URL
    - no IP-literal host inside a blocked range
    - at most 2,048 characters
  - The DNS-time SSRF check arrives with the sender in M2.
  - Event-type name: `^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$`, at most 128 characters.
  - Tenant external ID: `^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$`.
- **Randomness and time:** functions that depend on them accept `now` / `random` parameters with production defaults, so tests are deterministic without mocks. CLAUDE.md wording is clarified to say so.

### 4.3 `packages/config`
- `loadServerConfig(env: Readonly<Record<string, string | undefined>>)` returns a `ServerConfig`, or throws `config_invalid` listing *which* variables are wrong, never their values.
- M1 variables (spec §10 gains the new ones):
  - `DATABASE_URL`
  - `SENDHOOK_ENCRYPTION_KEYS`
  - `SENDHOOK_ROLE`: `api` | `all` (more values arrive with the worker and scheduler)
  - `SENDHOOK_MIGRATE_ON_BOOT` (new)
  - `HOST` (new; default `127.0.0.1`, and the Docker image will set `0.0.0.0`)
  - `PORT`
  - `SENDHOOK_MAX_PAYLOAD_BYTES`
  - `SENDHOOK_ALLOW_PRIVATE_URLS` (rejected when `NODE_ENV=production`)
  - `NODE_ENV`
  - `LOG_LEVEL`
- Booleans parse strictly: only `true` or `false`. `"yes"` and `"1"` are rejected, never coerced.
- Encryption keys: key IDs match `^[a-z0-9-]{1,32}$`, each key decodes to exactly 32 bytes, and duplicate IDs are rejected.

### 4.4 `packages/contracts`
- Zod 4. Request bodies use `z.strictObject` (unknown fields → 400). Response objects use `z.object`, so any field that isn't listed is stripped as a second line of defence behind the explicit mappers.
- **Shared pieces:** branded ID param schemas, `pagination` (`limit` 1–200, default 50, opaque `cursor`), the error envelope, `isoDateTime` (a Zod 4 codec: `Date` inside, ISO string on the wire; fastify-type-provider-zod v7 serializes through `.encode()`).
- **Response shapes:** a single resource is a bare object. A list is `{ data: T[], nextCursor: string | null }`. JSON field names are camelCase.
- **PATCH semantics:** a missing field means "unchanged" and `null` means "clear". This is enforced by `exactOptionalPropertyTypes`.
- **Resource limits** are written into the schemas:
  - tenant `metadata`: at most 50 keys, keys up to 40 characters, string values up to 500 characters
  - endpoint `eventTypes`: at most 100 entries
  - `description`: at most 500 characters

### 4.5 `packages/db`
- **Schema.**
  - `export const sendhook = pgSchema("sendhook")`. Every table in spec §4, plus `projects.slug` (D2).
  - Drizzle `casing: "snake_case"`: camelCase in TS, snake_case in SQL.
  - Status columns are `text` with a `CHECK` constraint and a TS literal union (`text({ enum: [...] })`), not Postgres enums, which are hard to change.
  - Timestamps are `timestamptz` (`mode: "date"`), defaulting to `now()`. The app sets `updated_at`.
  - FKs follow D6: `ON DELETE CASCADE` along project → tenants → endpoints → deliveries → attempts, and messages → deliveries.
  - `attempts` has `unique (delivery_id, attempt_no)`, a stronger guarantee than the spec's plain index.
- **Index rule:** every FK column leads some index, so cascades and joins never scan. That adds `endpoints (tenant_id)`, `api_keys (project_id)` and `sessions (tenant_id)` to the spec's list. The unique `api_keys (key_hash)` serves authentication.
- **Table settings:** `deliveries` gets `fillfactor = 80` and autovacuum settings, in the migration.
- **Migrations.**
  - `drizzle-kit generate --name <name>` writes the SQL. We review the generated SQL in the PR like any other code.
  - `0000_init` uses `CREATE SCHEMA IF NOT EXISTS`, because the runner creates the schema first. Editing generated SQL is allowed only before 0.1.0.
  - `scripts/embed-migrations.ts` turns `migrations/*.sql` into `src/migrations.generated.ts` (`[{ name, sql, checksum }]`), per D4.
  - `pnpm db:check` regenerates that module, runs `drizzle-kit check`, and fails if `git diff` isn't empty.
- **Runner (`migrate(pool)`):**
  - Takes a dedicated client and `pg_advisory_lock(<constant>)`, then creates `sendhook` and `schema_migrations` if they're missing.
  - For each embedded migration: if it's already applied, compare checksums (a mismatch raises `migration_checksum_mismatch`); otherwise apply it in its own transaction with `SET LOCAL lock_timeout = '10s'` and record it.
  - Always unlocks and releases the client in `finally`. Logs each migration it applies.
- **Client:**
  - `createPool({ connectionString, applicationName, max })` sets `statement_timeout` (10 s), `idle_in_transaction_session_timeout` (30 s) and `connectionTimeoutMillis` (5 s).
  - It attaches `pool.on("error")`. Without that listener, a dropped idle connection crashes the process.
- **Scoped access:**
  - `forProject(db, projectId)` exposes `tenants`, `eventTypes` and `apiKeys`.
  - `forTenant(db, projectId, tenantId)` exposes `endpoints`. Every query filters on the scope.
  - The only unscoped operations are the auth bootstrap (`apiKeys.findActiveByHash`) and project creation, both documented exceptions.
- **Pagination:** keyset on `id DESC` (ULIDs sort by creation time). The cursor is base64url of the last ID, and a cursor that doesn't decode to the right prefix → 400.

### 4.6 `packages/sendhook` (services)
- `createServices({ db, keyRing, clock })` returns `{ projects, apiKeys, tenants, eventTypes, endpoints }`.
- **What services own:**
  - business rules: generating and encrypting secrets, `tenant_not_found` vs auto-create, slug uniqueness
  - mapping DB unique violations (`23505`) to `SendhookError`s (`event_type_exists`, `project_slug_taken`)
  - turning rows into resource objects, so the secret never appears outside `create()` and `revealSecret()`
- Services take scopes, not raw IDs from requests.
- The public `Sendhook` facade (spec §5) arrives in M2 with `send()`, so M1 doesn't freeze a half-finished library API. M1's exports are provisional, and the public surface is reviewed before 0.1.0.

### 4.7 `apps/server`
- **`main.ts`:**
  1. `loadServerConfig(process.env)`
  2. Create the pino logger.
  3. `createPool`, then `migrate()` if enabled.
  4. Start the role (`api`; `all` currently means `api`).
  5. `lifecycle.ts` installs SIGTERM/SIGINT → graceful close (Fastify `close()`, then `pool.end()`; past 15 s, exit 1), and `uncaughtException`/`unhandledRejection` → log fatal and exit 1.
- **`buildApp(deps)`** creates Fastify with:
  - `loggerInstance`
  - `genReqId` → `req_<ulid>`, returned in `x-request-id`. A client-supplied request ID is ignored, to prevent log injection.
  - `bodyLimit` = max payload
  - `requestTimeout` 30 s and `connectionTimeout`, against slowloris
  - `return503OnClosing`, `forceCloseConnections: "idle"`
  - default prototype-poisoning protection
  - the Zod validator and serializer compilers

  Plugins are registered explicitly: no autoload, so every route is greppable and typed.
- **Plugin order:** `security-headers` → `error-handler` (+ not-found) → `openapi` → `health.routes` → the `/v1` scope (`api-key-auth` onRequest hook, then the tenants, endpoints and event-types routes).
- **Error handler:**
  - `SendhookError` → its status and the envelope
  - Zod request validation (`hasZodFastifySchemaValidationErrors`) → 400 `validation_failed`, with `details.issues` (path + message, never the input value)
  - Fastify body-too-large → 413 `payload_too_large`; bad JSON → 400 `invalid_json`; unsupported content type → 415
  - Response serialization failure → 500 `internal_error`, logged as a bug
  - Anything else → 500 `internal_error`, with a generic message and the full error logged
- **Auth (`api-key-auth.ts`):**
  1. Parse `Authorization: Bearer`.
  2. Check format and checksum (a bad one → 401 with no DB call).
  3. Hash it and run `findActiveByHash`.
  4. Set `request.operator = { projectId, apiKeyId }`.
  5. Update `last_used_at` only if it's older than 60 s (one conditional update).

  401 responses carry `WWW-Authenticate: Bearer` and the code `unauthorized`.
- **Logging:** redact `req.headers.authorization`, `req.headers.cookie`, `*.secret`, `*.apiKey`, `*.token` and `*.password`. Request serializers log the method, the route URL, the status and the request ID, never bodies. `pino-pretty` only in `pnpm dev`.
- **Security headers:** `X-Content-Type-Options: nosniff` everywhere, and `Cache-Control: no-store` on endpoint create and reveal-secret. No CORS: the API is called server-to-server, and the dashboard will be same-origin.

### 4.8 `packages/cli` (bin `sendhook`)
- `sendhook migrate` runs migrations.
- `sendhook init [--slug default] [--name "Default"]` migrates, creates the project if it's missing, and mints an API key.
  - The key alone goes to **stdout**, so it can be scripted. Notes go to stderr.
  - The key is shown once. Run it again and you get a new key for the existing project, not a duplicate project.
- Built on `node:util` `parseArgs` in strict mode (unknown flags exit 2), with exit codes 0, 1 and 2.

---

## 5. HTTP routes in Milestone 1

All `/v1/*` routes need `Authorization: Bearer shk_…`. The project always comes from the key.

| Method | Path | Body / query | Success | Notable errors |
| --- | --- | --- | --- | --- |
| GET | `/healthz` | | 200 `{status:"ok"}` | |
| GET | `/readyz` | | 200 (`SELECT 1` with a 1 s timeout) | 503 `service_unavailable` (DB down or shutting down) |
| GET | `/docs`, `/docs/json` | | Swagger UI / OpenAPI 3.1 | |
| POST | `/v1/tenants` | `{id, name?, metadata?}` | 201 created / 200 updated (upsert) | 400 |
| GET | `/v1/tenants` | `?limit&cursor` | 200 list | 400 bad cursor |
| GET / PATCH / DELETE | `/v1/tenants/:tenantId` | PATCH `{name?, metadata?}` | 200 / 200 / 204 | 404 `tenant_not_found` |
| POST | `/v1/tenants/:tenantId/endpoints` | `{url, description?, eventTypes?}` | 201 endpoint + `secret` (once; `no-store`) | 400 `validation_failed`, 404 |
| GET | `/v1/tenants/:tenantId/endpoints` | `?limit&cursor` | 200 list | 404 |
| GET / PATCH / DELETE | `/v1/endpoints/:endpointId` | PATCH `{url?, description?, eventTypes?, status?: "active"\|"paused"}` | 200 / 200 / 204 | 404 `endpoint_not_found` |
| POST | `/v1/endpoints/:endpointId/reveal-secret` | | 200 `{secret}` (`no-store`, audit log line) | 404 |
| GET / POST | `/v1/event-types` | POST `{name, description?, examplePayload?}` | 200 list / 201 | 409 `event_type_exists` |
| PATCH | `/v1/event-types/:name` | `{description?, examplePayload?, archived?}` | 200 | 404 `event_type_not_found` |

Notes:
- `disabled` is set by the system (410, auto-disable) and can't be set through PATCH. Setting `status: "active"` re-enables an endpoint.
- In M1 the event-type catalog is descriptive and isn't enforced on endpoints. Enforcement would be a later, explicit decision.
- `POST /v1/endpoints/:id/test`, replay and deliveries need the delivery engine (M2/M3).

---

## 6. Tooling configuration

- **Root `package.json`:**
  - `"private": true`
  - `"packageManager": "pnpm@11.x"`, which pnpm uses to manage its own version. Don't rely on Corepack.
  - `"engines": { "node": ">=26" }` for contributors. Published packages declare `>=22.12`.
- **`pnpm-workspace.yaml`:**
  - `packages: [apps/*, packages/*]`
  - one `catalog` with every shared version (caret ranges; the lockfile pins exact versions)
  - `minimumReleaseAge: 1440` (explicit, even though it's the default)
  - `trustPolicy: no-downgrade`, which fails the install if a package's publisher trust drops, as it does after a stolen-token publish
  - `blockExoticSubdeps: true`
  - `strictDepBuilds: true`, plus an `allowBuilds` map that starts empty; every native build is a reviewed decision
  - `engineStrict: true`
- **`turbo.json`:**
  - `typecheck`: no dependencies, because just-in-time packages need no prior builds; cached
  - `build`: `dependsOn: ["^build"]`, outputs `dist/**`
  - `dev`: persistent, not cached

  Lint and tests run once at the root instead (Oxlint and Vitest are faster as one process).
- **`tsconfig.base.json`** (TS 7):
  - `target`/`lib` `es2024` (the Node 22.12 floor), `module`/`moduleResolution` `nodenext`
  - strict, plus `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `noImplicitReturns`, `noFallthroughCasesInSwitch` and `noPropertyAccessFromIndexSignature`
  - `verbatimModuleSyntax`, `erasableSyntaxOnly`, `allowImportingTsExtensions`, `noEmit`
  - `types: ["node"]`, `skipLibCheck`, `forceConsistentCasingInFileNames`
  - Published packages add `declaration` + `isolatedDeclarations` (TS requires both), so tsdown writes `.d.ts` files without the TypeScript API.
  - Unused variables are handled by lint, not `tsc`.
- **`.oxlintrc.json`** (run as `oxlint --type-aware --deny-warnings`):
  - plugins: typescript, unicorn, import, node, promise, vitest, oxc; categories `correctness` and `suspicious` as errors
  - **No-`any` set:** `no-explicit-any`, the five `no-unsafe-*` rules, `no-non-null-assertion`, `ban-ts-comment` (`ts-expect-error` only with a description), `no-unnecessary-type-assertion`
  - **Async set:** `no-floating-promises`, `no-misused-promises`, `await-thenable`, `only-throw-error`, `prefer-promise-reject-errors`
  - **Correctness set:** `switch-exhaustiveness-check`, `restrict-template-expressions`, `consistent-type-imports`
  - **Structure:** `import/no-cycle`, `import/no-default-export` (off for `*.config.ts`), `unicorn/prefer-node-protocol`, `eqeqeq`, `no-console` (off in the CLI)
  - **Core purity:** in `packages/core`, `no-restricted-imports` bans `node:fs`, `node:http(s)`, `node:dns`, `node:child_process`, `pg`, `drizzle-orm`, `redis` and `undici`.
  - **Env access:** `node/no-process-env` bans `process.env`, switched off only for `packages/config` and the two `main.ts` files.
  - **Casts:** `typescript/no-unsafe-type-assertion` flags every narrowing `as`. The brand constructor in `ids.ts` is the one reasoned exception.
  - Every rule above exists in Oxlint 1.95 (checked in step 0).
- **Prettier:** defaults (no bikeshedding), plus `.prettierignore` for the lockfile, `migrations/meta`, generated files and changelogs.
- **Vitest 5 (`vitest.config.ts` at the root; Vitest 5 doesn't look in parent directories, so it always runs from the root):** two `projects`.
  - `unit`: `**/*.test.ts`, excluding `*.int.test.ts`
  - `integration`: `**/*.int.test.ts`, with the global setup from `packages/testing`, `testTimeout` 30 s and `hookTimeout` 120 s
  - Typed `inject("pg")` through `ProvidedContext` augmentation. `SENDHOOK_TEST_PG_IMAGE` selects the Postgres version for the CI matrix.
- **knip** (`knip.json`): workspaces aware, and it treats `migrations.generated.ts` and the config files as entries.
- **Changesets:** `access: public`, `baseBranch: main`, private packages not versioned.
- **Files:**
  - `.editorconfig`: LF, UTF-8, 2 spaces
  - `.gitattributes`: `* text=auto eol=lf`
  - `.nvmrc`: `26`
  - `.gitignore`: `node_modules`, `dist`, `.turbo`, `coverage`, `.env`, `*.log`

---

## 7. Dev environment

- `deploy/docker-compose.yml`: `postgres:18` with a pinned minor tag (Dependabot's docker ecosystem keeps it current), `127.0.0.1:5432` only (never exposed on all interfaces), a `pg_isready` healthcheck and a named volume.
- `.env.example`: placeholder values only, plus a one-line command to generate a dev encryption key (`node -e …`). `.env` is gitignored, and Node loads it with `--env-file-if-exists` (no dotenv).
- `pnpm dev` runs `docker compose … up -d --wait`, then `turbo run dev`. The server dev script is `node --watch --env-file-if-exists=../../.env src/main.ts | pino-pretty`.
- `pnpm sendhook <cmd>` runs the CLI from source.

---

## 8. CI and repository settings

- **`ci.yml`:**
  - Runs on `pull_request`, `push: main` and `merge_group`. `permissions: {}` at the top and `contents: read` per job. `concurrency` cancels superseded runs. Every job has `timeout-minutes`.
  - Every action is pinned to a full commit SHA (resolved at implementation time), and `actions/checkout` uses `persist-credentials: false`.
  - Setup: `pnpm/action-setup`, then `actions/setup-node` with `node-version-file: .nvmrc` and the pnpm cache, then `pnpm install --frozen-lockfile`.
  - **`check` job:** `format:check`, `lint`, `typecheck`, `test:unit`, `db:check`, `knip`, `build`.
  - **`integration` job:** `test:integration` (Docker is available on `ubuntu-latest`).
  - **`matrix` job** (push to `main` and a weekly schedule): integration tests across Postgres 15 to 19 and Node 22, 24 and 26.
- **`codeql.yml`:** `javascript-typescript`, on PRs and weekly. `security-events: write` only in that job.
- **`zizmor.yml`:** audits `.github/workflows` on every change to them.
- **`dependabot.yml`:**
  - ecosystems: npm, github-actions, docker
  - weekly, with `cooldown.default-days: 3`, which covers pnpm's 1-day release-age gate
  - explicit groups (`@fastify/*`, `drizzle-*`, `vitest*`, `@types/*`) and **no catch-all `"*"` group**, which has been reported to bypass the cooldown
- **PR template:** the definition-of-done checklist from CLAUDE.md.
- **Manual GitHub settings (the author does these; listed in the final step):**
  - **Ruleset on `main`:** require PRs, the `check`, `integration` and `codeql` status checks and linear history; block force pushes and deletion.
  - **Security:** enable secret scanning with push protection, Dependabot alerts and security updates, and private vulnerability reporting.
  - **Actions:** read-only default workflow permissions, and the "require actions pinned to SHAs" policy.

---

## 9. Tests in Milestone 1

These are behaviour tests only, following `CLAUDE.md` → Testing. There are about 15 test files in total, not a test per function.

**Unit (`packages/core`, table-driven or fast-check):**
1. `ids`: format, prefix check, and time-sortability (property test).
2. `tokens`: API key format and checksum. Any single-character change fails the check (property test).
3. `secret-box`: round trip; any flipped byte fails; the wrong AAD fails; a rotated key ring still decrypts old values (property test).
4. `validation`: one table covering URL rules, event-type names and external IDs.

**Unit (`packages/config`):**

5. One table: valid env; each required variable missing → an error that names it; `ALLOW_PRIVATE_URLS` with production → rejected; bad key ring → rejected; error messages never contain the values.

**Integration (real Postgres through Testcontainers; HTTP through `app.inject`):**

6. Migration runner: a fresh apply; 5 concurrent `migrate()` calls → each migration applied once; a changed checksum → refuses to run.
7. Auth: one table of missing, malformed, bad-checksum, unknown and revoked keys → 401, and a valid key → 200.
8. Tenants: upsert creates and then updates (201, then 200); list paginates with a cursor; patch; delete cascades to endpoints.
9. Endpoints:
   - create returns the secret once, and GET never does
   - the stored column isn't plaintext and decrypts with the key ring
   - patch and delete work; reveal-secret works
   - one table of validation failures (unknown field, non-https URL, private IP literal, too many event types) → 400 `validation_failed`
10. Event types: create, duplicate → 409, patch, archive, list.
11. **Isolation (a guarantee test):** a key from project A gets 404 on every route that names project B's tenant, endpoint or event type. It is one table that walks the route list, so new routes are covered automatically.
12. Errors: unknown route → 404 envelope; oversized body → 413; bad JSON → 400; the envelope shape holds.
13. Health: `/healthz` 200; `/readyz` 200, and 503 after the pool is closed.
14. CLI `init`: prints a key that authenticates against the API; running it again doesn't duplicate the project.
15. **Contract:** the OpenAPI document matches `__snapshots__/openapi.json`.

---

## 10. Implementation steps

Each step is one reviewable commit with a Conventional Commit message. It's verified before the next step starts, and it updates the docs it affects. I'll ask before the first commit (`git init` is part of step 1).

| # | Step | Verify | Commit |
| --- | --- | --- | --- |
| 0 | ✅ **Done 2026-11-29; see "Step 0 results".** **Spike (gate):** confirm on Node 26 + TS 7 that (a) Node's type stripping runs an app that imports a workspace package's `.ts` source through pnpm's symlink, (b) `tsc --noEmit` accepts `.ts` import extensions, (c) Oxlint type-aware works with this tsconfig and every planned rule exists, and (d) tsdown inlines a source-only package and writes `.d.ts` via isolated declarations. If any of these fails, apply the fallback in §11 before continuing. | A throwaway two-package repo in the scratchpad | none |
| 1 | ✅ **Done; see "Step 1 notes".** **Foundation:** git init, root configs (§6), compose, `.env.example`, LICENSE, short README, `.vscode`, Changesets | `pnpm install`; `pnpm format:check`; `pnpm lint` on an empty tree | `chore: scaffold monorepo tooling` |
| 2 | ✅ **Done; see "Step 2 notes".** **core:** errors, ids, encoding, tokens, secret-box, validation, json, assert-never + unit tests 1–4 | `pnpm check` | `feat(core): ids, tokens, secret encryption, validation` |
| 3 | ✅ **Done; see "Step 3 notes".** **config:** server env schema, key ring parsing + test 5 | `pnpm check` | `feat(config): validated server configuration` |
| 4 | ✅ **Done; see "Step 4 notes".** **db + testing:** schema, first migration, embed script, runner, client; Testcontainers harness + test 6 (scopes, repositories and pagination moved to step 6) | `pnpm test:integration`; read the generated SQL | `feat(db): schema, migrations and migration runner` |
| 5 | ✅ **Done; see "Step 5 notes".** **contracts:** common schemas, tenant, endpoint and event-type resources | `pnpm typecheck` (exercised by the route tests) | `feat(contracts): REST API schemas` |
| 6 | ✅ **Done; see "Step 6 notes".** **services** in `packages/sendhook`, plus scoped data access (`forProject` / `forTenant`), repositories and keyset pagination in `packages/db` | covered by steps 7–8 | `feat(sendhook): management services` |
| 7 | ✅ **Done; see "Step 7 notes".** **server:** main, lifecycle, buildApp, plugins, routes + tests 7–13 and 15 | `pnpm test`; `pnpm dev` + `/docs` loads | `feat(server): operator API for tenants, endpoints and event types` |
| 8 | ✅ **Done; see "Step 8 notes".** **cli:** migrate, init + test 14 | the curl demo from "Done when" | `feat(cli): migrate and init commands` |
| 9 | ✅ **Done; see "Step 9 notes".** **CI:** workflows, Dependabot, PR template | `zizmor` locally; the first CI run green | `ci: lint, typecheck, test, build, CodeQL and zizmor` |
| 10 | ✅ **Done; see "Step 10 notes".** **Docs** (each piece also lands with its step). **CLAUDE.md:** layout with `contracts` and `testing`; commands (`format:check`, `db:check`, `knip`, `sendhook`); the core rule (`node:crypto` allowed, time and randomness as parameters); one `SendhookError` class; the approved list gains D9. **Spec:** §4 (`projects.slug`, `shk_` key format, extra indexes, cascade rule, embedded migrations); §6 (route identifiers, PATCH status values, list and PATCH conventions); §10 (`HOST`, `SENDHOOK_MIGRATE_ON_BOOT`; admin password and public URL marked as arriving in M4/M5); §13 (new packages). **ADRs:** 0010 (source-only internal packages), 0011 (embedded migrations, supersedes part of 0003), 0012 (API key format) | the docs cross-check (spec references resolve; no contradictions) | `docs: record milestone 1 decisions` |
| 11 | ✅ **Done; see "Step 11 notes".** **Final check:** fresh clone → `pnpm install && pnpm check && pnpm test`; the curl demo; list the manual GitHub settings for the author | everything in "Done when" | none |

Steps 2–3 and step 9 don't depend on each other, but they're small and should be reviewed in order, so they run in this session one after another.

---

## 11. Risks and fallbacks

| Risk | Fallback (no new dependencies) |
| --- | --- |
| ~~Node refuses to strip types for a workspace package reached through `node_modules`~~ | Ruled out in step 0. Kept for the record: run the dev server from a `tsdown --watch` bundle of `apps/server`. |
| A tool needs the TypeScript compiler API, which TS 7.0 lacks | Install TS 6 under an npm alias for that one tool only, until TS 7.1 |
| A planned Oxlint rule doesn't exist | Report it. Use the closest available rule, or a small check script for structural rules (env access, core imports). |
| `fastify-type-provider-zod` v7 lags a Fastify or Zod release | Pin versions in the catalog. Its surface is small and covered by the route tests. |
| drizzle-kit output differs from expectations (schema creation, casing) | We review the generated SQL. Pre-0.1.0 edits are allowed and recorded in the PR. |
| pnpm 11's strict builds or trust policy block a dependency | Decide case by case in `allowBuilds` / `trustPolicyExclude`, with a comment saying why. Never turn the policy off globally. |

---

## 12. Out of scope for Milestone 1

These are deliberately not built here:
- **M2 and later:** ingest and `send()`, the queue, the worker, signing, the mock receiver, the DNS-time SSRF check, the public `Sendhook` facade, `/v1/endpoints/:id/test`.
- **M3:** replay, retries.
- **M4:** the admin login and dashboard.
- **M5:** the portal, rate limits.
- **M6:** `/metrics`, the Docker image, the release workflow.
- **M7:** Redis.
- **Not yet scheduled:** `@sendhook/sdk`.
