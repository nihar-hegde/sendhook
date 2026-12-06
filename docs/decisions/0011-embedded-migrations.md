# 0011. Migrations are embedded in code

- Status: Accepted
- Date: 2026-11-29
- Supersedes: the "shipped inside the `sendhook` package" part of ADR 0003

## Context
ADR 0003 planned to ship migration `.sql` files inside the `sendhook` npm package and read them from disk at runtime. In library mode, operators bundle their apps with esbuild, webpack, Next.js or Vercel's file tracing, and those tools quietly leave out files the code never imports. A missing migration directory would only show up as a failure at boot, in production. Reading files relative to `import.meta.url` also breaks once a bundler moves the code.

## Decision
- drizzle-kit still writes SQL files into `packages/db/migrations/`, which are reviewed like code.
- `packages/db/scripts/embed-migrations.ts` turns them into `src/migrations.generated.ts`: an ordered array of `{ name, checksum, sql }`. Order comes from drizzle-kit's journal, and the checksum is SHA-256 of the SQL.
- `pnpm db:generate` runs both steps. `pnpm db:check` (and CI) fails if the generated module doesn't match the SQL files.
- The runner applies the embedded list. It reads no files at runtime.

## Consequences
- Any bundler that includes the code includes the migrations. Nothing extra to configure.
- The generated module is committed. It's excluded from Prettier, but it's typechecked and linted.
- Forgetting to regenerate after editing SQL fails CI, not production.
