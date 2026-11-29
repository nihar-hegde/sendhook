# 0005. undici with SSRF-validated, pinned DNS for delivery

- Status: Accepted
- Date: 2026-11-29

## Context
Operators' customers choose the endpoint URLs, so every send is a potential SSRF. Checking an address and then letting the HTTP client resolve DNS again is a time-of-check/time-of-use bug that DNS rebinding exploits. Node's global `fetch` resolves again at connect time. A 2026 Budibase advisory was exactly this mistake: the check was pinned on a Node agent that undici never used.

## Decision
Deliveries use the `undici` package directly, through one `Agent` with `connect: { lookup, timeout: 3000 }`.
- The custom `lookup` resolves the hostname and checks every address against `node:net` `BlockList` rules from `packages/core`. Only checked addresses go to the socket.
- DNS errors fail closed.
- No redirects. The response body is read up to 4 KB, then the socket is destroyed.

## Consequences
- The address we check is the address we connect to.
- `undici` is an approved dependency maintained by the Node.js project.
- No other HTTP client may ever be used for user-supplied URLs. Code review and an integration test (a rebinding resolver) guard this.
