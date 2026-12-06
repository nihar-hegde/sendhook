# Working state

The hand-off note between Claude Code sessions. **Read it first in a new session. Update it at the end of every turn that changes anything** (code, docs, decisions, commits, the next step). It records *where we are*. The *why* lives in the plan's step notes, the spec and the ADRs, so link to them instead of copying.

- Last updated: 2026-12-06. Milestone 1 is done and merged; the three post-M1 small fixes are written on `fix/post-m1-review` (not committed yet); next is planning Milestone 2

## Where we are

- **Milestone 1 (Skeleton) is done.** It ran one step at a time from [`plans/milestone-1-skeleton.md`](plans/milestone-1-skeleton.md) §10; each step's decisions are in that file's "Step N notes".
- **On GitHub:** https://github.com/nihar-hegde/sendhook (public). [Pull request #1](https://github.com/nihar-hegde/sendhook/pull/1) was merged on 2026-12-06 with **"Squash and merge"** (not the planned "Rebase and merge"), so `main` holds all of Milestone 1 as one commit, `4a71ddc Milestone 1: Skeleton (#1)`. After the merge, CI on `main` passed, including the Postgres 15–19 matrix.
- **The per-step commits** (`56636e2` … `0af2e3b`, plus `aefa2ed` with step 11's notes) are no longer on any branch. They're kept by the **local** tag `m1-steps` (not pushed). Step 11's notes reached `main` in the follow-up PR `docs: milestone 1 wrap-up`, which also brought this file up to date.
- **History was rewritten once, before the first push (2026-12-06):** from the core commit on, to drop a realistic-looking fake Stripe key from `packages/core/src/tokens.test.ts`, which GitHub push protection rejects. The pre-rewrite branch `backup/before-first-push` was deleted in the cleanup.
- **Branches:** `main`, and the local branch `fix/post-m1-review` (see "Post-M1 fixes"). `m1/skeleton` (local and remote) and `backup/before-first-push` were deleted after their content was confirmed to be on `main`.
- **CodeQL:** its one alert (#1, `js/insufficient-password-hash` on `hashToken`) was dismissed as a false positive with the author's OK, citing ADR 0012: API keys are 256 random bits, hashed with SHA-256 for an indexed lookup. A real password (M4's admin password) must get a slow hash.
- **Dependabot (2026-12-06):** the security PRs for minimatch (#2) and cross-spawn (#3) were merged. The other five alerts were in dev and test tooling only (esbuild via drizzle-kit; glob 10 and older minimatch via Testcontainers' archiver), and their parents pin the vulnerable versions, so Dependabot can't update them. They're fixed with pnpm `overrides` in `pnpm-workspace.yaml`, each checked against how its parent uses the package. A Testcontainers directory copy (the archiver path) was run by hand with the new versions. Drop an override once its parent ships a fixed range.
- **Post-M1 fixes (2026-12-06), on `fix/post-m1-review`, uncommitted, waiting for the author's "commit it".** `pnpm check`, `pnpm test:integration` (84 tests) and `pnpm knip` pass.
  - **`tenant.delete` audit action.** Deleting a tenant emits one audit event after the delete. `targetId` is the internal `ten_` ID and the new optional `externalId` is the operator's own ID (`cus_123`), because the `ten_` ID never appears in the API and can't be looked up after a delete. `tenants.delete` in `packages/db` now returns the deleted ID instead of a boolean. CLAUDE.md's audit list and spec §12 say so.
  - **Core purity lint.** The `packages/core/**` override in `.oxlintrc.json` now also bans `node:tls` and `node:dgram`, allows only `BlockList` and `isIP` from `node:net` (`allowImportNames`), and bans the globals `fetch`, `WebSocket`, `EventSource`, `setTimeout`, `setInterval` and `setImmediate`. Each was proved with a probe file, then the probe was deleted.
  - **SSRF ranges.** Cross-checked against the IANA IPv4 and IPv6 special-purpose registries. Added `192.88.99.0/24`, `::ffff:0:0:0/96` (IPv4-translated; not in the registry, added because it carries an IPv4 address), `100:0:0:1::/64`, `3fff::/20`, `5f00::/16`, and widened `2001::/32` to `2001::/23`. Spec §8 lists them.
  - Suggested commits: `feat(sendhook): audit tenant deletes`, `build: tighten the core purity lint rule`, `fix(core): block the remaining non-global address ranges`, `docs: record the post-M1 fixes`. No changeset: no package is published yet.
- **Next:**
  1. Commit the post-M1 fixes and open a PR (when the author says so).
  2. Plan Milestone 2 (the happy path: ingest, queue, worker, signing, SSRF-safe delivery) as `docs/plans/milestone-2-….md`, the same way as M1. Settle the M2 decisions in "Open items" first, as ADRs.

## How we work

- The author approves each step ("Yes, start step N") and each commit ("Yes, commit it"). Never start a step or commit without that.
- Commits: Conventional Commits, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Before committing: `pnpm check` must pass, plus `pnpm test:integration` when the step touches the database or the server.
- At the end of each step: write its "Step N notes" in the plan, mark its row ✅ in §10, and update the spec, CLAUDE.md and ADRs if behaviour or decisions changed.
- Ask before adding any dependency that isn't on CLAUDE.md's approved list. A required peer of an approved package was added in step 7 and recorded there (`openapi-types`).
- Explain non-obvious choices. The author wants to understand every line.
- After writing a step, inject a few real bugs to prove the tests catch them, then revert.

## Environment

- Run `source ~/.nvm/nvm.sh && nvm use` before any `pnpm` command. The nvm default is Node 24, and `engine-strict` refuses it. `.nvmrc` selects Node 26.13.1.
- Integration tests need Docker (OrbStack) running.
- There's no `.env` in the repo. `pnpm dev` reads one if present (copy `.env.example` and set `SENDHOOK_ENCRYPTION_KEYS`). For a one-off run, pass the env vars inline instead.
- Throwaway checks go in a temporary file inside the repo (they need workspace imports) and are deleted afterwards.
- Accept an intended OpenAPI change with `pnpm vitest run --project integration apps/server/src/test/openapi.int.test.ts -u`, then review the diff.

## Map of what exists (end of Milestone 1)

- **Packages:** core, config, contracts, db, testing (internal, source-only); `sendhook` and `@sendhook/cli` (private until release, no build yet); `apps/server`.
- **CI:** `.github/workflows/ci.yml` (`check`, `integration`, `postgres`), `codeql.yml`, `zizmor.yml` and `.github/actions/setup`. Branch protection should require `check`, `integration` and `codeql`.
- **CLI:** `pnpm sendhook init | migrate`. `init` prints only the key on stdout.
- **GitHub settings** (applied in step 11): the ruleset "Main Protect V1" on the default branch (no deletion or force push, linear history, PRs with resolved conversations, required checks `check`, `integration` and `codeql` from GitHub Actions); secret scanning with push protection; Dependabot alerts and security updates; private vulnerability reporting; read-only workflow token; SHA-pinned actions required; rebase and squash merges only; branches deleted on merge.

## Open items and follow-ups

- **M6:** the Node 22/24/26 CI matrix, run against the tsdown builds (CI is Node 26 only until then, the author's decision of 2026-12-01). `pino-pretty` is still deferred.
- **Keep in step:** when Dependabot bumps the Compose Postgres image, update the default image in `packages/testing/src/global-setup.ts` to match.
- **Ask the author:** M1 has no user-facing way to revoke an API key until the M4 admin API. `sendhook api-keys revoke` would close the gap.
- **Spec §6 / CLAUDE.md:** rate-limiting authentication failures is still M5 (plan §12). API keys are 256-bit, so this is about load, not guessing.
- **M2:** the published `.d.ts` for `sendhook`. oxc isolated declarations can't infer the contract types (`z.output<typeof schema>`). Choose between tsdown's `tsgo` declaration emit and explicit interfaces. `sendhook` stays `private: true` until then. The CLI's `worker` command arrives with the worker.
- **M3:** deleting a tenant or endpoint cascades in one statement. With large delivery histories, that can hit the 10 s `statement_timeout`. Revisit with retention batching.

**From the post-M1 review (2026-12-06).** Nothing here is a bug in M1's behaviour. Each item is either a small fix or a decision for M2.

- **Small fixes:** done on `fix/post-m1-review` (see "Where we are").
- **Decide as ADRs while writing the M2 plan** (M2 is the first milestone that writes the busy tables, and the schema is free to change only until 0.1.0):
  - **Payload storage.** `jsonb` reorders keys and drops duplicate keys. Also, Fastify and `pg` parse JSON with `JSON.parse`, so integers above 2^53 lose precision before delivery. Keeping the raw body as text would deliver exactly what the operator sent.
  - **IDs and partitioning** (spec §15): text ULIDs or UUIDv7 columns, and whether `attempts` is partitioned by time.
  - **Scoping columns:** `deliveries` has no `project_id` (so a project-wide `GET /v1/deliveries` has no index to use), and `attempts` has no `tenant_id` (so portal reads join through `deliveries`).
  - **Failed attempts in M2:** retries arrive in M3, so M2 needs a placeholder rule.
  - **SSRF, IPv6 allow-list:** only `2000::/3` is global unicast, so allowing just that (minus the blocked ranges inside it) would fail closed when IANA carves out a new block, as it did with `5f00::/16`. It needs a second `BlockList` per family, because an IPv6 rule that contains `::ffff:0:0/96` also matches every IPv4 address. Decide with M2's DNS-time check.
  - **Dependencies:** the `{ tx }` helper tests need Prisma, Kysely and postgres.js, none of which are on the approved list.
- **Later (M4/M5):** set Fastify's `trustProxy` before the per-IP login rate limit. Give `/docs` (Swagger UI) a CSP. In the CLI's `run.ts`, an error from `pool.end()` can hide the original error.
- **Repository:** the ruleset allows both rebase and squash merges, which is how PR #1 got squashed. Decide whether to keep both.
