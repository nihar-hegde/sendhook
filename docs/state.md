# Working state

The hand-off note between Claude Code sessions. **Read it first in a new session. Update it at the end of every turn that changes anything** (code, docs, decisions, commits, the next step). It records *where we are*. The *why* lives in the plan's step notes, the spec and the ADRs, so link to them instead of copying.

- Last updated: 2026-12-06, pushed to GitHub; Milestone 1 open as a pull request into `main`

## Where we are

- **Milestone 1 (Skeleton)**, executed one step at a time from [`plans/milestone-1-skeleton.md`](plans/milestone-1-skeleton.md) §10. Each step's decisions are in that file's "Step N notes".
- **On GitHub:** https://github.com/nihar-hegde/sendhook (public). `main` holds only the first commit (spec, rules, ADRs, plan). All Milestone 1 work is on branch `m1/skeleton`, in a pull request into `main` (find it with `gh pr list`). It gets merged with "Rebase and merge" once CI is green and step 11's settings are in, so every commit below lands on `main` unchanged.
- **History was rewritten once, before the first push (2026-12-06), and never again after it:** from the core commit on, to drop a realistic-looking fake Stripe key from `packages/core/src/tokens.test.ts`, which GitHub push protection rejects. Nothing else changed, but every commit from step 2 on got a new ID (below). The old commits are kept on the local branch `backup/before-first-push`; delete it after the merge.
- **Committed:**

  | Step | Commit | What |
  | --- | --- | --- |
  | 0 | none | Toolchain spike (see "Step 0 results") |
  | 1 | `56636e2 chore: scaffold monorepo tooling` | pnpm, Turborepo, TS, Oxlint, Prettier, Vitest, Compose, Changesets |
  | 2 | `35f2eb4 feat(core): …` | errors, IDs, tokens, secret-box, validation |
  | 3 | `8e3f0df feat(config): …` | env parsing → `ServerConfig` |
  | 4 | `9f4ea32 feat(db): …` | schema, embedded migrations, runner, Testcontainers harness |
  | 5 | `8024ace feat(contracts): REST API schemas` | Zod request/response/error schemas |
  | 6 | `16102d2 feat(sendhook): management services` | services in `packages/sendhook`; scoped data access in `packages/db` |
  | 7 | `342cd03 feat(tests): …` | the operator API server in `apps/server` with its tests (the subject names only the tests; the author kept it) |
  | 8 | `433f3b8 feat(cli): migrate and init commands` | the `sendhook` CLI in `packages/cli` |
  | 9 | `84bb932 ci: lint, typecheck, test, build, CodeQL and zizmor` | CI workflows, Dependabot, PR template, knip |
  | 10 | `593f243 docs: update milestone 1 plan and state notes; …` | the docs pass (see "Step 10 notes") |

- **Next:** watch the pull request's first CI run (`check`, `integration`, CodeQL, zizmor), and fix whatever fails on the branch. Then step 11: a fresh-clone check (`pnpm install && pnpm check && pnpm test`), the curl demo, and the manual GitHub settings under "Map" below, for the author. Then merge with "Rebase and merge", and Milestone 1 is done.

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

## Map of what exists (for step 11)

- **Packages:** core, config, contracts, db, testing (internal, source-only); `sendhook` and `@sendhook/cli` (private until release, no build yet); `apps/server`.
- **CI:** `.github/workflows/ci.yml` (`check`, `integration`, `postgres`), `codeql.yml`, `zizmor.yml` and `.github/actions/setup`. Branch protection should require `check`, `integration` and `codeql`.
- **CLI:** `pnpm sendhook init | migrate`. `init` prints only the key on stdout.
- **Manual GitHub settings for step 11** (plan §8): a ruleset on `main` (require PRs, the `check`, `integration` and `codeql` checks, and linear history; block force pushes and deletion), secret scanning with push protection, Dependabot alerts and security updates, private vulnerability reporting, read-only default workflow permissions, and "require actions pinned to SHAs".

## Open items and follow-ups

- **M6:** the Node 22/24/26 CI matrix, run against the tsdown builds (CI is Node 26 only until then, the author's decision of 2026-12-01). `pino-pretty` is still deferred.
- **Keep in step:** when Dependabot bumps the Compose Postgres image, update the default image in `packages/testing/src/global-setup.ts` to match.
- **Ask the author:** M1 has no user-facing way to revoke an API key until the M4 admin API. `sendhook api-keys revoke` would close the gap.
- **Spec §6 / CLAUDE.md:** rate-limiting authentication failures is still M5 (plan §12). API keys are 256-bit, so this is about load, not guessing.
- **M2:** the published `.d.ts` for `sendhook`. oxc isolated declarations can't infer the contract types (`z.output<typeof schema>`). Choose between tsdown's `tsgo` declaration emit and explicit interfaces. `sendhook` stays `private: true` until then. The CLI's `worker` command arrives with the worker.
- **M3:** deleting a tenant or endpoint cascades in one statement. With large delivery histories, that can hit the 10 s `statement_timeout`. Revisit with retention batching.
