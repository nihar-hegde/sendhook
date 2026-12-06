# Working state

The hand-off note between Claude Code sessions. **Read it first in a new session. Update it at the end of every turn that changes anything** (code, docs, decisions, commits, the next step). It records *where we are*. The *why* lives in the plan's step notes, the spec and the ADRs, so link to them instead of copying.

- Last updated: 2026-12-02, step 10 finished, waiting for commit approval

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
  | 8 | `8f08c25 feat(cli): migrate and init commands` | the `sendhook` CLI in `packages/cli` |
  | 9 | `6696a4d ci: lint, typecheck, test, build, CodeQL and zizmor` | CI workflows, Dependabot, PR template, knip |

- **Step 10 (docs pass) is done but not committed.** Every spec, ADR and link reference resolves. Eight stale statements are fixed across CLAUDE.md, the spec (§6, §13, §14), the README and the plan's header. See "Step 10 notes" in the plan.
  - `pnpm check` and knip pass. Only Markdown changed.
  - The proposed commit is `docs: record milestone 1 decisions`.
- **Next:** with the author's OK, commit step 10, then step 11, the final check: a fresh clone → `pnpm install && pnpm check && pnpm test`, the curl demo, and the list of manual GitHub settings (under "Map" below). Then Milestone 1 is done, apart from the first real CI run once the author creates the GitHub repository.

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

## Map of what exists (for steps 10 and 11)

- **Packages:** core, config, contracts, db, testing (internal, source-only); `sendhook` and `@sendhook/cli` (private until release, no build yet); `apps/server`.
- **CI:** `.github/workflows/ci.yml` (`check`, `integration`, `postgres`), `codeql.yml`, `zizmor.yml` and `.github/actions/setup`. Branch protection should require `check`, `integration` and `codeql`.
- **CLI:** `pnpm sendhook init | migrate`. `init` prints only the key on stdout.
- **Manual GitHub settings for step 11** (plan §8): a ruleset on `main` (require PRs, the `check`, `integration` and `codeql` checks, and linear history; block force pushes and deletion), secret scanning with push protection, Dependabot alerts and security updates, private vulnerability reporting, read-only default workflow permissions, and "require actions pinned to SHAs".

## Open items and follow-ups

- **M6:** the Node 22/24/26 CI matrix, run against the tsdown builds (CI is Node 26 only until then, the author's decision of 2026-12-01). `pino-pretty` is still deferred.
- **Before the first push:** the step 7 commit's subject (`feat(tests): …`) names only the tests. It could be reworded, if the author wants.
- **Keep in step:** when Dependabot bumps the Compose Postgres image, update the default image in `packages/testing/src/global-setup.ts` to match.
- **Ask the author:** M1 has no user-facing way to revoke an API key until the M4 admin API. `sendhook api-keys revoke` would close the gap.
- **Spec §6 / CLAUDE.md:** rate-limiting authentication failures is still M5 (plan §12). API keys are 256-bit, so this is about load, not guessing.
- **M2:** the published `.d.ts` for `sendhook`. oxc isolated declarations can't infer the contract types (`z.output<typeof schema>`). Choose between tsdown's `tsgo` declaration emit and explicit interfaces. `sendhook` stays `private: true` until then. The CLI's `worker` command arrives with the worker.
- **M3:** deleting a tenant or endpoint cascades in one statement. With large delivery histories, that can hit the 10 s `statement_timeout`. Revisit with retention batching.
