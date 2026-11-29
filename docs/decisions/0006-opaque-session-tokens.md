# 0006. Opaque, revocable session tokens instead of JWTs

- Status: Accepted
- Date: 2026-11-29

## Context
The first spec used HS256 JWTs for portal sessions, signed with an encrypted per-project secret. A JWT can't be revoked before it expires, so an operator that removes a customer's access still leaves an hour of valid tokens. Every portal request already reads Postgres, so a session lookup costs almost nothing.

## Decision
Admin and portal sessions are opaque tokens of 32 random bytes, stored as SHA-256 hashes in `sendhook.sessions` along with kind, project, tenant, scope and expiry.
- Revocation is a column update.
- Portal tokens travel in the URL fragment, are held in memory and are sent as Bearer headers.
- Admin tokens live in an `HttpOnly; Secure; SameSite=Strict` cookie.

## Consequences
- Instant revocation, and deleting a tenant revokes its sessions.
- No per-project signing secret to encrypt or rotate (`projects.portal_secret_encrypted` is gone).
- No JWT library and no algorithm-confusion pitfalls.
- One indexed lookup per request.
