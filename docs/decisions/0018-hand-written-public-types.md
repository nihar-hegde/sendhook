# 0018. Published packages declare their public types by hand

- Status: Accepted
- Date: 2026-12-06

## Context
`sendhook` will be built with tsdown, which inlines the source-only internal packages (ADR 0010) and writes the `.d.ts` with oxc's isolated-declarations emit, so no TypeScript API is needed (ADR 0008). The REST resource types are inferred from Zod schemas in `packages/contracts` (`type Tenant = z.output<typeof tenantSchema>`), and the milestone 1 services return those types. Isolated declarations can't describe an inferred type.

A spike on 2026-12-06 (tsdown 0.23.8, rolldown-plugin-dts 0.30.4, TypeScript 7.0.2, Zod 4.6.7, Node 26) tried three ways:

| Approach | Result |
| --- | --- |
| Re-export the inferred type, default (oxc) emit | The build fails: `TS9010: Variable must have an explicit type annotation`, reported on the internal package's schema. |
| Same source, `dts: { generator: "tsgo" }` | Builds only with a separate build tsconfig that includes the internal packages' source and turns `isolatedDeclarations` off. The option is marked experimental, and on TypeScript 7.0 it warns that it is deprecated and needs 7.1. The output imports `zod` and ships the whole schema type; `Tenant` stays `z.output<typeof tenantSchema>`. |
| A hand-written `interface Tenant` in the published package, default emit | Builds in about 20 ms. The `.d.mts` holds the plain interface and mentions neither `zod` nor the internal package. |

Run with `--isolatedDeclarations`, the internal packages report 5 errors in `core`, 73 in `contracts` and 104 in `db`.

## Decision
- The public types of a published package are hand-written `interface`s in that package. Its entry point never re-exports a type from `@sendhook/contracts` or `@sendhook/db`.
- A module that the entry point doesn't export checks, at compile time, that each public type and its contract type are assignable to each other. A change on either side fails `pnpm typecheck`. Where the library deliberately differs from the REST shape, that type has no check and a comment says why.
- Declarations keep coming from the default oxc emit.
- Whatever a published package exposes from `@sendhook/core` (`SendhookError` and the error codes at least) must itself pass isolated declarations. `core` turns the option on and fixes its 5 errors in milestone 2.
- The same rule covers `@sendhook/sdk` when it arrives.

## Consequences
- Each public resource type is written twice, once as a schema and once as an interface: about a dozen in all. The compiler keeps the two in step.
- The published types are small and readable, and they don't change when Zod's own types do. Editors show `Tenant`, not a schema expression.
- In the spike the check caught a renamed field, a changed type, a changed nullability and an added field, on both sides. It doesn't see `readonly` differences, because TypeScript ignores `readonly` when it checks assignability. The public types are `readonly` by convention.
- ADR 0008's "no TypeScript API for declarations" still holds, and the build doesn't wait on an experimental generator.
- The milestone 1 services keep using the contract types internally. The public facade in milestone 2 is where the hand-written types begin.
