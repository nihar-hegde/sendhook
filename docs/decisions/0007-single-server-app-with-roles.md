# 0007. One server app with roles; the engine lives in the library

- Status: Accepted
- Date: 2026-11-29

## Context
The first layout had separate `api`, `worker`, `scheduler` and `dashboard` apps. Library mode needs the same worker and scheduler logic, but a package can't import an app. Separate images also mean more to build, version and operate, which cuts against the "no extra service" pitch.

## Decision
- The delivery engine (send, worker, scheduler jobs, migrate) lives in `packages/sendhook`.
- `apps/server` is a thin entrypoint selected by `SENDHOOK_ROLE` (`api`, `worker`, `scheduler`, `all`), shipped as one Docker image.
- Scheduler jobs run under a Postgres advisory-lock leader, so they can run inside any worker and never twice at once.
- Internal packages are private and bundled into the three published packages.

## Consequences
- Library mode and server mode run the same code.
- Small deployments run one container (`all`); large ones scale roles independently.
- `@sendhook/cli` no longer has `serve`, because server mode is the image.
