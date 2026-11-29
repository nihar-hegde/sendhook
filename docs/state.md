# Working state

The hand-off note between Claude Code sessions. **Read it first in a new session. Update it at the end of every turn that changes anything** (code, docs, decisions, commits, the next step). It records *where we are*. The *why* lives in the plan's step notes, the spec and the ADRs, so link to them instead of copying.

- Last updated: 2026-11-29, step 6 committed; step 7 not started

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
  | 6 | `feat(sendhook): management services` | services in `packages/sendhook`; scoped data access in `packages/db` (see "Step 6 notes") |

- **Nothing is in progress.** The working tree is clean.
- **Next:** step 7, once the author says "start step 7": the server (Fastify app, auth, routes, tests 7–13 and 15). Ask for approval of the D9 dependencies before adding them.

## How we work

- The author approves each step ("Yes, start step N") and each commit ("Yes, commit it"). Never start a step or commit without that.
- Commits: Conventional Commits, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Before committing: `pnpm check` must pass, plus `pnpm test:integration` when the step touches the database.
- At the end of each step: write its "Step N notes" in the plan, mark its row ✅ in §10, and update the spec, CLAUDE.md and ADRs if behaviour or decisions changed.
- Ask before adding any dependency that isn't on CLAUDE.md's approved list.
- Explain non-obvious choices. The author wants to understand every line.

## Environment

- Run `source ~/.nvm/nvm.sh && nvm use` before any `pnpm` command. The nvm default is Node 24, and `engine-strict` refuses it. `.nvmrc` selects Node 26.13.1.
- Integration tests need Docker (OrbStack) running.
- Throwaway checks go in a temporary file inside the repo (they need workspace imports) and are deleted afterwards. A `*.int.test.ts` in `packages/db/src` can import `../../sendhook/src/index.ts` without any package.json change.

## Map of what exists (for step 7)

- `sendhook`: `createServices({ db, secretBox, allowPrivateUrls, audit })` returns `projects`, `apiKeys`, `tenants`, `eventTypes` and `endpoints`.
  - Every scoped method takes a `Caller` `{ projectId, actor }`.
  - `apiKeys.authenticate(key)` returns a `Caller`, or throws `unauthorized`.
  - Audit events go to the `audit` sink. Step 7 wires it to pino with `audit: true`.
- `@sendhook/contracts`: the route schemas (`*Schema`) and their types. Services take the body types and return the resource types. Handlers return `Date`s, and the codec serializes them.
- `@sendhook/core`: `SendhookError` with `code` and `status`, and `validationFailed(issues)`, whose shape step 7's Zod error mapping must reuse. Every 500 goes out as `internal_error`.
- `@sendhook/config`: `loadServerConfig(env)` and `parseEncryptionKeys`.
- `@sendhook/db`: `createPool`, `createDatabase` and `migrate`.

## Open items and follow-ups

- **Step 7:** `DrizzleQueryError` carries `query` and `params`, which hold tenant metadata now and full payloads in M2. The error handler and the pino serializers must never log `params`.
- **Step 7:** get the author's approval for the D9 dependencies (`fastify-plugin`, `pino-pretty`, `knip`) before adding them, and add them to CLAUDE.md's approved list.
- **Step 8:** the CLI validates `--slug` against `^[a-z0-9][a-z0-9-]{0,62}$` before calling `projects.ensure`. A bad slug would otherwise hit the CHECK constraint and come out as a 500.
- **Gap:** M1 has no user-facing way to revoke an API key (the admin API arrives in M4). Consider `sendhook api-keys revoke` in step 8, and ask the author first.
- **M2:** the published `.d.ts` for `sendhook`. oxc isolated declarations can't infer the contract types (`z.output<typeof schema>`). Choose between tsdown's `tsgo` declaration emit and explicit interfaces. `sendhook` stays `private: true` until then.
- **M3:** deleting a tenant or endpoint cascades in one statement. With large delivery histories, that can hit the 10 s `statement_timeout`. Revisit with retention batching.
