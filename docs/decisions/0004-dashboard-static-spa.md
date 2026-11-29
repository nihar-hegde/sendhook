# 0004. Dashboard and portal as a static SPA, not Next.js

- Status: Accepted
- Date: 2026-11-29

## Context
The admin dashboard and the customer portal only call our REST API. The portal holds its token in memory, taken from the URL fragment, which is a client-side pattern. Next.js would add a separate Node server process, a larger image, and server-rendering attack surface: React2Shell (CVE-2025-55182, CVSS 10, actively exploited) was an unauthenticated RCE in React Server Components and the Next.js App Router. The portal is exposed to our operators' customers, so that surface matters.

## Decision
`apps/dashboard` is one Vite + React SPA (TanStack Router and Query, Tailwind v4, shadcn/ui), with the admin UI at `/` and the portal at `/portal`. It builds to static files that `apps/server` serves.

## Consequences
- One fewer process and image. The UI can also be hosted on any static host or CDN.
- No server-side React code to patch.
- No SSR, which an authenticated admin tool doesn't need.
- SSE live updates come from the API.
