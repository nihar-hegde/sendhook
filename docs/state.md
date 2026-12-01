# Working state

The hand-off note between Claude Code sessions. **Read it first in a new session. Update it at the end of every turn that changes anything** (code, docs, decisions, commits, the next step). It records *where we are*. The *why* lives in the plan's step notes, the spec and the ADRs, so link to them instead of copying.

- Last updated: 2026-12-01, step 8 committed; step 9 not started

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
  | 7 | `87f1f4e feat(tests): …` | the operator API server in `apps/server` with its tests (the subject names only the tests) |
  | 8 | `feat(cli): migrate and init commands` | the `sendhook` CLI in `packages/cli` (see "Step 8 notes") |

- **Nothing is in progress.** At the step 8 commit, `pnpm check` (143 unit tests), all 83 integration tests (db 10, server 60, CLI 13) and `db:check` passed, and the plan's "Done when" curl demo ran end to end.
- **Next:** step 9, once the author says "start step 9": CI (GitHub Actions, CodeQL, zizmor, Dependabot, PR template). Settle the Node-version question under "Open items" first, and ask before adding `knip`.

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

## Map of what exists (for step 9)

- **Packages:** core, config, contracts, db, testing (internal, source-only); `sendhook` and `@sendhook/cli` (private until release, no build yet); `apps/server`.
- **What CI must run:** `pnpm install --frozen-lockfile`, `pnpm check` (format, lint, typecheck, unit), `pnpm test:integration` (Testcontainers, so Docker on the runner), `pnpm db:check`, the OpenAPI snapshot (part of the integration tests), and `pnpm build` (no package builds anything yet).
- **CLI:** `pnpm sendhook init | migrate`. `init` prints only the key on stdout.
- **Server tests:** `apps/server/src/test/build-test-app.ts` (`buildTestApp`, `createOperator`, `parseBody`, `anyString`).

## Open items and follow-ups

- **Step 9, Node versions:** CLAUDE.md says CI runs on Node 22, 24 and 26 for the published packages, but the root `package.json` has `engines: >=26.13` with `engineStrict`, so `pnpm install` refuses Node 22/24. Nothing is built or published yet either. Decide with the author, for example: the full pipeline on 26 now, and the 22/24 matrix (against built packages) when tsdown builds arrive.
- **Step 9:** `knip` (from D9) needs the author's approval. `pino-pretty` is deferred.
- **Step 9:** the step 7 commit's subject (`feat(tests): …`) names only the tests. It could be reworded before the first push, if the author wants.
- **Ask the author:** M1 has no user-facing way to revoke an API key until the M4 admin API. `sendhook api-keys revoke` would close the gap.
- **Spec §6 / CLAUDE.md:** rate-limiting authentication failures is still M5 (plan §12). API keys are 256-bit, so this is about load, not guessing.
- **M2:** the published `.d.ts` for `sendhook`. oxc isolated declarations can't infer the contract types (`z.output<typeof schema>`). Choose between tsdown's `tsgo` declaration emit and explicit interfaces. `sendhook` stays `private: true` until then. The CLI's `worker` command arrives with the worker.
- **M3:** deleting a tenant or endpoint cascades in one statement. With large delivery histories, that can hit the 10 s `statement_timeout`. Revisit with retention batching.
