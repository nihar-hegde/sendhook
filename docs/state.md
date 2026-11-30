# Working state

The hand-off note between Claude Code sessions. **Read it first in a new session. Update it at the end of every turn that changes anything** (code, docs, decisions, commits, the next step). It records *where we are*. The *why* lives in the plan's step notes, the spec and the ADRs, so link to them instead of copying.

- Last updated: 2026-11-29, step 7 finished, waiting for commit approval

## Where we are

- **Milestone 1 (Skeleton)**, executed one step at a time from [`plans/milestone-1-skeleton.md`](plans/milestone-1-skeleton.md) §10. Each step's decisions are in that file's "Step N notes".
- **Branch `m1/skeleton`.** There's no git remote yet (GitHub setup comes in steps 9 and 11). Nothing is pushed.
- **Committed:**

  | Step | Commit | What |
  | --- | --- | --- |
  | 0 | none | Toolchain spike (see "Step 0 results") |
  | 1 | `56636e2 chore: scaffold monorepo tooling` | pnpm, Turborepo, TS, Oxlint, Prettier, Vitest, Compose, Changesets |
  | 2 | `7dd95e1 feat(core): …` | errors, IDs, tokens, secret-box, validation |
  | 3 | `eec46a5 feat(config): …` | env parsing → `ServerConfig` |
  | 4 | `fe91564 feat(db): …` | schema, embedded migrations, runner, Testcontainers harness |
  | 5 | `f474841 feat(contracts): REST API schemas` | Zod request/response/error schemas |
  | 6 | `85e015e feat(sendhook): management services` | services in `packages/sendhook`; scoped data access in `packages/db` |

- **Step 7 is done but not committed.** It's the operator API server in `apps/server`. See "Step 7 notes" in the plan.
  - `pnpm check` passes (143 unit tests), the integration tests pass (70: 10 in db, 60 in the server), and `db:check` is clean.
  - A smoke test of the real `main.ts` against Compose Postgres passed.
  - The proposed commit is `feat(server): operator API for tenants, endpoints and event types`.
- **Next:** with the author's OK, commit step 7, then step 8 (CLI: `sendhook migrate`, `sendhook init` + test 14, then the curl demo from the plan's "Done when").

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

## Map of what exists (for step 8)

- **Server:** `apps/server/src/main.ts` (composition root), `http/build-app.ts` (`buildApp`), and the tests' `test/build-test-app.ts` (`buildTestApp`, `createOperator`, `parseBody`, `anyString`).
- **`sendhook`:** `createServices({ db, secretBox, allowPrivateUrls, audit })`.
  - The CLI's init uses `services.projects.ensure({ slug, name })` and then `services.apiKeys.create({ projectId, actor: { kind: "cli" } }, { name })`, which returns `.key` once.
- **`@sendhook/db`:** `createPool`, `createDatabase`, `migrate`, `pingDatabase` and `summarizeDatabaseError`.
- **`@sendhook/config`:** `loadServerConfig(env)`. The CLI needs only `DATABASE_URL` and `SENDHOOK_ENCRYPTION_KEYS`, so step 8 may want a narrower CLI config schema.

## Open items and follow-ups

- **Step 8:** the CLI validates `--slug` against `^[a-z0-9][a-z0-9-]{0,62}$` before calling `projects.ensure`. A bad slug would otherwise hit the CHECK constraint and come out as an internal error.
- **Step 8 (ask first):** M1 has no user-facing way to revoke an API key until the M4 admin API. Consider `sendhook api-keys revoke`.
- **Step 9:** `knip` (from D9) needs the author's approval when CI is set up. `pino-pretty` is deferred.
- **Spec §6 / CLAUDE.md:** rate-limiting authentication failures is still M5 (plan §12). API keys are 256-bit, so this is about load, not guessing.
- **M2:** the published `.d.ts` for `sendhook`. oxc isolated declarations can't infer the contract types (`z.output<typeof schema>`). Choose between tsdown's `tsgo` declaration emit and explicit interfaces. `sendhook` stays `private: true` until then.
- **M3:** deleting a tenant or endpoint cascades in one statement. With large delivery histories, that can hit the 10 s `statement_timeout`. Revisit with retention batching.
