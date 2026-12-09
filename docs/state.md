# Working state

The hand-off note between Claude Code sessions. **Read it first in a new session.** It records *where we are*: what's done, decisions in flight, open follow-ups and the next step. The *why* lives in the plan's step notes, the spec and the ADRs, so link to them instead of copying.

**How this file is kept**, so it is never left behind uncommitted (the author's request, 2026-12-08):

- **It goes in the same commit as the work it describes.** Before a commit is made, update this file, worded as it will be true once that commit exists, and stage it with the rest. Write "step 3 is done; next: step 4", never "step 3 waits to be committed" or "step 3 is committed". After a commit the working tree is clean, this file included.
- **It holds nothing that is only known after a commit, and nothing git or GitHub already records.** No commit hashes. For work in flight, no "pushed", no "merged", no pull request number and no CI result. Name the step or the commit's subject instead. A push, a pull request or a merge needs no edit here.
- **Between commits** (mid-step, or after a decision made in chat) edit it as you go. It is then uncommitted together with the work it describes, and both go in with the next commit.
- **If this file is the only uncommitted change when a turn ends,** say so and ask the author whether to commit it.

- Last updated: 2026-12-09. Milestone 2 is under way: the plan ([`plans/milestone-2-happy-path.md`](plans/milestone-2-happy-path.md)) and its ten decisions are approved, and steps 0 to 5 are done. Steps 0 to 3 are on `main`; steps 4 (ingest) and 5 (the API routes and the tests that cover ingest) are on the branch `m2/ingest`, which is ready for a pull request into `main`. Step 6 (the queue) waits for the author's go-ahead.

## Where we are

- **Milestone 1 (Skeleton) is done.** It ran one step at a time from [`plans/milestone-1-skeleton.md`](plans/milestone-1-skeleton.md) §10; each step's decisions are in that file's "Step N notes".
- **On GitHub:** https://github.com/nihar-hegde/sendhook (public). [Pull request #1](https://github.com/nihar-hegde/sendhook/pull/1) was merged on 2026-12-06 with **"Squash and merge"** (not the planned "Rebase and merge"), so `main` holds all of Milestone 1 as one commit, `Milestone 1: Skeleton (#1)`.
- **Milestone 1's per-step commits** are no longer on any branch. They're kept by the **local** tag `m1-steps` (not pushed; `git log m1-steps` lists them). Step 11's notes reached `main` in the follow-up PR `docs: milestone 1 wrap-up`, which also brought this file up to date.
- **History was rewritten once, before the first push (2026-12-06):** from the core commit on, to drop a realistic-looking fake Stripe key from `packages/core/src/tokens.test.ts`, which GitHub push protection rejects. The pre-rewrite branch `backup/before-first-push` was deleted in the cleanup.
- **History was rewritten a second time (2026-12-07), commit messages only:** the author asked for no Claude co-author line on any commit. The line was removed from the Milestone 2 commits, before they were merged, and from the commits behind the local tag `m1-steps`. Files, authors and dates are unchanged.
  - **Three older commits on `main` still carry the line, and that stays** (`git log --grep='Co-Authored-By: Claude' main` lists them). Removing it would mean rewriting `main` from its first commit and force-pushing, which the ruleset "Main Protect V1" blocks. The author decided on 2026-12-08 to leave `main` alone. Don't re-open it.
  - **Local leftovers:** the pre-rewrite commits are kept by the local refs `refs/backup/coauthor-strip/*`, and the merged branch `m2/happy-path` still exists locally with the same content as `main`. Delete them when the author says so.
- **Milestone 2's steps 0 to 2 are on `main`, one commit per step.** They were merged on 2026-12-08 with "Rebase and merge" ([pull request #8](https://github.com/nihar-hegde/sendhook/pull/8)), at the author's request.
- **Branches:** `main` is the only long-lived branch. Each piece of work gets its own branch and pull request into `main`, and GitHub deletes the branch on merge. The earlier branches (`m1/skeleton`, `fix/post-m1-review`, `backup/before-first-push`, `m2/happy-path`) are gone from GitHub.
- **CodeQL:** its one alert (#1, `js/insufficient-password-hash` on `hashToken`) was dismissed as a false positive with the author's OK, citing ADR 0012: API keys are 256 random bits, hashed with SHA-256 for an indexed lookup. A real password (M4's admin password) must get a slow hash.
- **Dependabot (2026-12-06):** the security PRs for minimatch (#2) and cross-spawn (#3) were merged. The other five alerts were in dev and test tooling only (esbuild via drizzle-kit; glob 10 and older minimatch via Testcontainers' archiver), and their parents pin the vulnerable versions, so Dependabot can't update them. They're fixed with pnpm `overrides` in `pnpm-workspace.yaml`, each checked against how its parent uses the package. A Testcontainers directory copy (the archiver path) was run by hand with the new versions. Drop an override once its parent ships a fixed range.
- **Post-M1 fixes (2026-12-06): merged** as [pull request #6](https://github.com/nihar-hegde/sendhook/pull/6), squashed into one commit on `main`. `pnpm check`, `pnpm test:integration` (84 tests) and `pnpm knip` passed before the merge.
  - **`tenant.delete` audit action.** Deleting a tenant emits one audit event after the delete. `targetId` is the internal `ten_` ID and the new optional `externalId` is the operator's own ID (`cus_123`), because the `ten_` ID never appears in the API and can't be looked up after a delete. `tenants.delete` in `packages/db` now returns the deleted ID instead of a boolean. CLAUDE.md's audit list and spec §12 say so.
  - **Core purity lint.** The `packages/core/**` override in `.oxlintrc.json` now also bans `node:tls` and `node:dgram`, allows only `BlockList` and `isIP` from `node:net` (`allowImportNames`), and bans the globals `fetch`, `WebSocket`, `EventSource`, `setTimeout`, `setInterval` and `setImmediate`. Each was proved with a probe file, then the probe was deleted.
  - **SSRF ranges.** Cross-checked against the IANA IPv4 and IPv6 special-purpose registries. Added `192.88.99.0/24`, `::ffff:0:0:0/96` (IPv4-translated; not in the registry, added because it carries an IPv4 address), `100:0:0:1::/64`, `3fff::/20`, `5f00::/16`, and widened `2001::/32` to `2001::/23`. Spec §8 lists them.
- **Next:** step 6 (`packages/queue`, `PostgresQueue` with LISTEN/NOTIFY, the two config variables, test 8), once the author says to start it. Before that, `m2/ingest` can go to `main` in one pull request, since it now holds ingest together with its tests.
- **M2 step 5 (commit `feat(server): events and delivery routes`):** `POST /v1/events`, `GET /v1/events/:messageId` and `GET /v1/deliveries/:deliveryId`; `keepRawJsonBody`, the events routes' JSON parser that keeps the body text and still runs Fastify's own parser; tests 5 to 7, 14 and 17, the three probe cases the author kept, and an `inTransaction` rollback test in `packages/db`; spec §6. Opus wrote the raw-body parser, Sonnet the routes and tests. The bug round put in 18 bugs: 16 are caught, and the two that aren't (notify with no deliveries; the payload measured in characters) can't be reached through REST and go to steps 6 and 9. `pnpm check` (227 unit tests), `pnpm knip`, `pnpm db:check` and `pnpm test:integration` (104) pass. Details: the plan's §9, "Step 5 notes".
- **Decided 2026-12-09 (the author):** `GET /v1/events/:messageId` returns no payload, and the four extra probe cases from step 4 become real tests. Three are in step 5; the broken-executor case needs `send(…, { tx })`, so it goes with test 15 in step 9.
- **M2 step 4 (the ingest commit, the one before step 5's on `m2/ingest`):** `SqlExecutor` in core; `inTransaction` and the ingest statements in `packages/db`, with the scoped reads `forProject(…).messages` and `.deliveries`; `services.events` (`send`, `get`) and `services.deliveries` (`get`); the contracts for the three routes; two error codes (`message_not_found`, `delivery_not_found`); spec §8 step 1. No route exists yet and no test was added: the plan has step 5 cover it. Opus checked it with a throwaway probe of 12 tests and a round of 14 injected bugs. `pnpm check` (227 unit tests), `pnpm knip`, `pnpm db:check` and `pnpm test:integration` (85) pass. Details: the plan's §9, "Step 4 notes".
- **M2 step 3 (commit `test: mock receiver and waitFor`):** the mock receiver (`@sendhook/testing/mock-receiver`), `waitFor` (`@sendhook/testing`), `catchError` and `rejectionOf` (`@sendhook/testing/errors`, replacing seven private copies in the core, config and db tests), and the demo app `apps/mock-receiver` behind `pnpm mock-receiver`. `pnpm check` (227 unit tests), `pnpm knip` and `pnpm test:integration` (85) pass. Details: the plan's §9, "Step 3 notes".
- **`CLAUDE.md`'s "Current milestone" line now says 2.** It still said 1. Opus changed it in step 3 and told the author, who can revert it.
- **M2 step 2 (commit `feat(core): signing, payload serialization and delivery outcomes`):** new core modules (`signing.ts`, `payload.ts`, `json-source.ts`, `delivery-outcome.ts`) with their tests, the attempt error codes, `isolatedDeclarations` on in core, and doc edits in spec §7 and §8 and in `CLAUDE.md`. `pnpm check` (224 unit tests), `pnpm knip` and `pnpm test:integration` (85) pass. Details: the plan's §9, "Step 2 notes".
- **Two choices in step 2, shown to the author before they committed it:** the body's `timestamp` is written with milliseconds (the spec's example showed whole seconds), and the signing unit test uses one known-answer vector, because the official JavaScript library's tests and the spec's example hold no fixed vector with a stated secret. The author approves each commit and each next step.
- **M2 step 1 (commit `feat(db): payload as text and a project on deliveries`):** migration `0002_payload_text_delivery_project`, the two schema files, the embedded migrations, one new schema test, and one line in `packages/cli/src/cli.int.test.ts` (it now matches `/Applied \d+ migrations/` instead of a fixed count, the author's choice). The code now matches spec §4 (`messages.payload` is `text`; `deliveries` has `project_id`). `pnpm check`, `pnpm db:check`, `pnpm knip` and `pnpm test:integration` (85 tests) all pass. Details: the plan's §9, "Step 1 notes".

## How we work

- The author approves each step ("Yes, start step N") and each commit ("Yes, commit it"). Never start a step or commit without that.
- Commits: Conventional Commits, with **no** `Co-Authored-By: Claude …` line or other Claude attribution (the author's request, 2026-12-07).
- Before committing: `pnpm check` must pass, plus `pnpm test:integration` when the step touches the database or the server.
- At the end of each step: write its "Step N notes" in the plan, mark its row ✅ in §10, and update the spec, CLAUDE.md and ADRs if behaviour or decisions changed. Update this file too, before the commit, so all of it goes in the step's own commit (see "How this file is kept" at the top). The plan's status line follows the same wording rule.
- Ask before adding any dependency that isn't on CLAUDE.md's approved list. A required peer of an approved package was added in step 7 and recorded there (`openapi-types`).
- Explain non-obvious choices. The author wants to understand every line. Explain in plain words first; a dense summary of the draft ADRs lost them on 2026-12-06.
- **Who writes the code (the author's request, 2026-12-06):** Opus is the advisor. It writes each step's brief, reviews every diff and writes the security-critical parts. Sonnet subagents implement, tests first; Haiku takes mechanical work. A subagent's edit outside the files its brief names can be refused by the permission check, and Opus then asks the author instead of making that edit itself. So a brief should name every file the change can break (search for dependents first). The code should be clean, readable and free of repetition. The M2 plan's §6 spells this out per step.
- After writing a step, inject a few real bugs to prove the tests catch them, then revert.

## Environment

- Run `source ~/.nvm/nvm.sh && nvm use` before any `pnpm` command. The nvm default is Node 24, and `engine-strict` refuses it. `.nvmrc` selects Node 26.13.1.
- Integration tests need Docker (OrbStack) running.
- There's no `.env` in the repo. `pnpm dev` reads one if present (copy `.env.example` and set `SENDHOOK_ENCRYPTION_KEYS`). For a one-off run, pass the env vars inline instead.
- Throwaway checks go in a temporary file inside the repo (they need workspace imports) and are deleted afterwards.
- Accept an intended OpenAPI change with `pnpm vitest run --project integration apps/server/src/test/openapi.int.test.ts -u`, then review the diff.

## Map of what exists (end of Milestone 1)

- **Packages:** core, config, contracts, db, testing (internal, source-only); `sendhook` and `@sendhook/cli` (private until release, no build yet); `apps/server`; `apps/mock-receiver` (since M2's step 3).
- **CI:** `.github/workflows/ci.yml` (`check`, `integration`, `postgres`), `codeql.yml`, `zizmor.yml` and `.github/actions/setup`. Branch protection should require `check`, `integration` and `codeql`.
- **CLI:** `pnpm sendhook init | migrate`. `init` prints only the key on stdout.
- **GitHub settings** (applied in step 11): the ruleset "Main Protect V1" on the default branch (no deletion or force push, linear history, PRs with resolved conversations, required checks `check`, `integration` and `codeql` from GitHub Actions); secret scanning with push protection; Dependabot alerts and security updates; private vulnerability reporting; read-only workflow token; SHA-pinned actions required; rebase and squash merges only; branches deleted on merge; auto-merge allowed (turned on 2026-12-08).

## Open items and follow-ups

- **M6:** the Node 22/24/26 CI matrix, run against the tsdown builds (CI is Node 26 only until then, the author's decision of 2026-12-01). `pino-pretty` is still deferred.
- **Keep in step:** when Dependabot bumps the Compose Postgres image, update the default image in `packages/testing/src/global-setup.ts` to match.
- **Ask the author:** M1 has no user-facing way to revoke an API key until the M4 admin API. `sendhook api-keys revoke` would close the gap.
- **Spec §6 / CLAUDE.md:** rate-limiting authentication failures is still M5 (plan §12). API keys are 256-bit, so this is about load, not guessing.
- **M2:** the published `.d.ts` for `sendhook` is covered by draft ADR 0018. `sendhook` stays `private: true` until its build exists. The CLI's `worker` command arrives with the worker.
- **M3:** deleting a tenant or endpoint cascades in one statement. With large delivery histories, that can hit the 10 s `statement_timeout`. Revisit with retention batching.

**From the post-M1 review (2026-12-06).** Nothing here is a bug in M1's behaviour. Each item is either a small fix or a decision for M2.

- **Small fixes:** done on `fix/post-m1-review` (see "Where we are").
- **M2 decisions: accepted by the author on 2026-12-06** ("go ahead with your recommendations for all 6"), including the two test-only dependencies and the Unlicense exception in ADR 0017.
  - [0013](decisions/0013-payload-as-json-text.md): `messages.payload` is `text`, serialized once at ingest.
  - [0014](decisions/0014-ids-stay-prefixed-ulid-text.md): IDs stay prefixed ULID `text`. `COLLATE "C"` is an M6 option if k6 says so.
  - [0015](decisions/0015-no-partitioning-before-0-1-0.md): no partitioning in 0.1.0; an M6 k6 retention run can reopen it.
  - [0016](decisions/0016-delivery-and-attempt-scoping-columns.md): `deliveries.project_id`; `attempts` is read only through its delivery.
  - [0017](decisions/0017-transaction-helper-test-dependencies.md): `fromDrizzle`, `fromKysely`, `fromPostgresJs` and the raw `pg` client in M2; `fromPrisma` before 0.1.0, as its own proposal.
  - [0018](decisions/0018-hand-written-public-types.md): hand-written public types with a compile-time check; `core` turns on `isolatedDeclarations` in M2's step 2.
  - The evidence (the declaration spike, the npm facts) was gathered in the session scratchpad and isn't kept. Its results are in ADRs 0017 and 0018.
- **Plan-level decisions** (the failure rule, attempt numbering, engine operations, paused endpoints and more) are D1 to D10 in the M2 plan's §2. The author confirmed all ten on 2026-12-06. D5 and D6 change `CLAUDE.md`, in steps 8 and 6.
- **Carry into step 6, from step 5's bug round:** sending a notification when no delivery was made is caught by no test yet. Repeat that injection against the queue tests.
- **Carry into step 9, from step 5's bug round:** the broken-executor case (wrong column, wrong ID prefix, no `rows`, nothing at all: `internal_error`), and "the payload is measured in characters", which REST can't reach because the body limit answers first (a multi-byte payload just over the limit is 413; exactly the limit passes).
- **Ask the author (from step 4):**
  - **No cap on endpoints per tenant.** Fan-out, an event read and the delivery insert all grow with it.
  - **`pg_notify` at commit** makes those commits run one at a time in Postgres. Spec §8 chose NOTIFY; measure it in M6's k6 run.
- **Carry into the step that lands tests 9 and 11:** in step 1's bug round, leaving `payload` as `jsonb` was caught by nothing. Repeat that injection there and confirm the end-to-end tests fail.
- **The demo and `localhost`:** the mock receiver binds `127.0.0.1` only, so the plan's demo uses `http://127.0.0.1:4000/hooks`. Step 11 runs that demo end to end.
- **Still open for M3:** disabled endpoints' pending deliveries, and the maximum delivery age (both spec §15).
- **SSRF, IPv6 allow-list:** only `2000::/3` is global unicast, so allowing just that (minus the blocked ranges inside it) would fail closed when IANA carves out a new block, as it did with `5f00::/16`. It needs a second `BlockList` per family, because an IPv6 rule that contains `::ffff:0:0/96` also matches every IPv4 address. Decide in M2's step 7 (the sender).
- **Later (M4/M5):** set Fastify's `trustProxy` before the per-IP login rate limit. Give `/docs` (Swagger UI) a CSP. In the CLI's `run.ts`, an error from `pool.end()` can hide the original error.
- **Repository:** the ruleset allows both rebase and squash merges, which is how PR #1 got squashed. Decide whether to keep both.
- **GitGuardian flags the signing test vector (pull request #8, 2026-12-08).** Its check reports a "Stripe Webhook Secret" in `packages/core/src/signing.test.ts`. That value is the Standard Webhooks library's own public test secret (the comment above it says so), not a live credential, so nothing needs revoking and history must not be rewritten for it. The check is not one of the three required ones, so it doesn't block a merge. Ask the author: mark the incident as a false positive in GitGuardian's dashboard, or add an ignore rule for that file.
