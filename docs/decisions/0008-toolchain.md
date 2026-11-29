# 0008. Toolchain: Node 26, TypeScript 7, Oxlint, pnpm 11, tsdown, trusted publishing

- Status: Accepted
- Date: 2026-11-29

## Context
As of 2026-11:
- Node 22 reaches end of life in 2027-04, and Node 26 became LTS in 2026-10.
- TypeScript 7 (the native compiler) is stable and 8–12× faster, but has no programmatic API until 7.1.
- tsup is unmaintained.
- npm suffered several supply-chain compromises in 2025 and 2026.

## Decision
- **Node:** Node 26 for dev and the image. Published packages support Node ≥ 22.12 (which can `require()` ESM). ESM-only output.
- **TypeScript:** TS 7 `tsc` for typechecking, with `erasableSyntaxOnly`, plus `isolatedDeclarations` in published packages, so `.d.ts` generation needs no TS API.
- **Lint and format:** Oxlint with type-aware rules (stable since 2026-07; `no-floating-promises` matters for a delivery engine), plus Prettier.
- **Packages:** pnpm 11 (1-day `minimumReleaseAge` by default) with catalogs, and Turborepo.
- **Builds and release:** tsdown for builds. Changesets with npm trusted publishing (OIDC, provenance) from a protected environment.
- **CI:** Actions pinned to SHAs, `permissions: {}`, zizmor, CodeQL, and Dependabot with a cooldown.

## Consequences
- Fast typecheck and lint.
- No long-lived npm tokens, and fresh releases of our dependencies are held back for at least a day.
- Tools that need the TypeScript API must wait for TS 7.1 or be avoided.
- Contributors need Node 26 locally (`.nvmrc`).
