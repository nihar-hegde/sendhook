# 0010. Internal packages are source-only

- Status: Accepted
- Date: 2026-11-29

## Context
The monorepo has several private packages (`core`, `config`, `db`, `testing`, and later `contracts`) used by the apps and by the three published packages. Building every one to `dist/` would mean watch processes, stale builds and source maps, all for code that is never published on its own. Node 26 runs TypeScript directly (type stripping), and it resolves pnpm's workspace symlinks to their real paths. Vitest and tsdown read TypeScript natively. Step 0 of milestone 1 confirmed all of this.

## Decision
- Internal packages are `"private": true` and export their source: `"exports": { ".": "./src/index.ts" }`. They have no build step.
- Relative imports use the `.ts` extension (`allowImportingTsExtensions` + `noEmit`), as Node's type stripping requires. Only erasable TypeScript syntax is allowed.
- Each package typechecks with `tsc --noEmit` through Turborepo. A "transit" task makes a change in a dependency invalidate the cached typecheck of every dependent. There are no project references.
- Published packages are built by tsdown, which inlines the internal packages. So internal packages are listed as **devDependencies** of published ones: tsdown bundles devDependencies and externalizes `dependencies`.

## Consequences
- Edit a file in `core` and the server, the tests and the typecheck see it immediately, with no build.
- A dependent's typecheck also checks its dependencies' source. That's slower than prebuilt `.d.ts` files, but TS 7 is fast enough not to matter.
- Internal packages can't use `enum`, `namespace` or parameter properties.
- If an app is ever deployed without bundling, its internal dependencies ship as TypeScript, which Node 26 runs.
