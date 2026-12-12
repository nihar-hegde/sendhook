# Sendhook: technical spec

Source of truth for how Sendhook works. `CLAUDE.md` holds the rules for working in the repo, `docs/decisions/` holds the reasons behind choices, and this file holds the design. When code and spec disagree, raise it. Don't silently pick one.

---

## 1. What it is

Sendhook is open-source (MIT), TypeScript-native **outbound** webhook delivery. A SaaS (the **operator**) uses it to send webhooks to its own customers (**tenants**). Sendhook stores each event, fans it out to the tenant's subscribed endpoints, signs it, delivers it, retries failures, dead-letters what can't be delivered, and logs every attempt.

Two run modes, one codebase, one schema:

| Mode | How | For |
| --- | --- | --- |
| Library | `npm i sendhook`, used inside the operator's Node app; workers run in-process or via `npx @sendhook/cli worker` | Node/TS teams that already run Postgres and don't want another service |
| Server | One Docker image (`SENDHOOK_ROLE` = `api` / `worker` / `scheduler` / `all`) plus Postgres: REST API, workers, scheduler, dashboard | Any language; teams that want a separate service |

**Not in scope:** receiving webhooks from third parties (later "inbound mode"), non-HTTP destinations (SQS, Kafka), payload transformations, multi-region, exactly-once delivery.

**Alternatives.**
- Separate services: Svix server (Rust, MIT), Hookdeck Outpost (Go, Apache 2.0), Convoy (Go, ELv2), Hook0 (Rust, SSPL).
- Embeddable Node libraries: Hookgres (TS, MIT; transactional `send`, its own schema; customer portal only in a paid tier) and good-webhooks (TS, MIT). Both are young.

**Why Sendhook:** it is the one option that combines a library with a transactional `send(…, { tx })`, a server mode for any language, a free, embeddable customer portal plus admin dashboard, and reliability claims backed by published chaos tests and load numbers.

---

## 2. Guarantees

1. **No accepted event is lost.** It is committed to Postgres before `send()` resolves or the API returns 202.
2. **At-least-once delivery.** A worker can crash after a successful POST but before recording it, so duplicates are possible. Receivers dedupe on `webhook-id`.
3. **Tenant isolation.** An event goes only to its own tenant's endpoints. A portal session can only see its own tenant's data.
4. **No ordering guarantee** by default; retries reorder events. Per-endpoint FIFO is a later opt-in.
5. **Postgres is the single source of truth.** Redis (when used) holds only IDs and timing. Flushing Redis loses no data.

Every guarantee has a test that tries to break it (§11).

---

## 3. Domain model

```
project (prod, staging, …)
 ├─ api_keys
 ├─ event_types        catalog: invoice.paid, user.created …
 └─ tenants            the operator's customers, addressed by the operator's own ID
     └─ endpoints      URL + event-type filter + signing secret
messages (one per send)  ──fan-out──▶  deliveries (one per message × matching endpoint)
                                         └─ attempts (one per HTTP try)
sessions               admin and portal login sessions
```

- A delivery is created only for endpoints that are `active`, belong to the message's tenant, and whose `event_types` contains the event type. An empty `event_types` means all events.
- Sending to a tenant with no matching endpoints stores the message and creates no deliveries. This is not an error.
- Tenants are auto-created on first `send` (upsert by `external_id`).

---

## 4. Data model (Postgres, Drizzle)

Every table lives in the Postgres schema **`sendhook`**, never `public`, so library mode can't collide with the operator's own tables (`messages`, `tenants` and `endpoints` are common names).

All timestamps are `timestamptz`, stored as UTC. IDs are prefixed ULIDs stored as `text` (ADR 0014): `prj_`, `key_`, `ten_`, `evt_` (event type), `ep_`, `msg_`, `del_`, `att_`, `ses_`. They are generated in `packages/core` from `crypto.randomBytes`.

The schema is defined in `packages/db/src/schema/`, one file per table. Status columns are `text` with a CHECK constraint built from the domain constants in `packages/core/src/domain.ts`, not Postgres enums, which are hard to change. ID columns are typed with the branded ID types, so a query can't mix up a tenant ID and an endpoint ID.

| Table | Columns | Constraints / notes |
| --- | --- | --- |
| `projects` | id, slug, name, portal_branding jsonb, portal_allowed_origins text[], created_at | unique (slug); slug matches `^[a-z0-9][a-z0-9-]{0,62}$`. Library mode and `sendhook init` address a project by slug (`default`). |
| `api_keys` | id, project_id, key_hash, prefix, name, last_used_at, created_at, revoked_at | Key format `shk_` + base62(32 random bytes) + 6-char base62 CRC32 (ADR 0012); store SHA-256 only; unique (key_hash); show the key once |
| `tenants` | id, project_id, external_id, name, metadata jsonb, created_at, updated_at | unique (project_id, external_id); unique (project_id, id) is the target of the tenant-pinning foreign keys below |
| `event_types` | id, project_id, name, description, example_payload jsonb, created_at, archived_at | unique (project_id, name); name like `invoice.paid` (lowercase, dotted) |
| `endpoints` | id, project_id, tenant_id, url, description, event_types text[], secret_encrypted, status, rate_limit_per_sec, disabled_reason, circuit_open_until, created_at, updated_at | status: `active` / `paused` / `disabled`; `https` required unless private URLs are allowed; rate_limit_per_sec > 0 when set |
| `messages` | id, project_id, tenant_id, event_type, payload text, idempotency_key, created_at | unique (project_id, idempotency_key) where key is not null (partial index); `payload` is the exact JSON text delivered as the envelope's `data`, serialized once at ingest (ADR 0013) |
| `deliveries` | id, project_id, message_id, endpoint_id, tenant_id, status, attempt_count, next_attempt_at, locked_until, locked_by, lock_token, last_attempt_at, created_at, updated_at | status: `pending` / `succeeded` / `failed` / `dead`; unique (message_id, endpoint_id); attempt_count ≥ 0 |
| `attempts` | id, delivery_id, attempt_no, started_at, duration_ms, request_headers jsonb, response_status, response_headers jsonb, response_body, error_code, error_message | unique (delivery_id, attempt_no); attempt_no ≥ 1; response_body at most 4096 bytes (CHECK as a backstop to the app's truncation); request_headers never include the signature secret |
| `sessions` | id, kind, project_id, tenant_id, scope, token_hash, expires_at, created_at, revoked_at | kind: `admin` / `portal`; a CHECK requires admin rows to have no project, tenant or scope and portal rows to have all three; unique (token_hash) |
| `schema_migrations` | name, checksum, applied_at | Created and written by the migration runner only, not part of the Drizzle schema |

**Tenant isolation in the database (guarantee 3).** Child rows carry their tenant and use composite foreign keys, so the database itself refuses mismatched rows, even if application code has a bug:
- `endpoints`, `messages` and portal `sessions` reference `tenants (project_id, id)`: their project must be their tenant's project.
- `deliveries` reference `messages (tenant_id, id)` and `endpoints (tenant_id, id)`: a delivery can't pair one tenant's message with another tenant's endpoint. They also reference `tenants (project_id, id)`, which pins `project_id` so project-wide lists can be indexed (ADR 0016).
- `attempts` carry no scope column. An attempt has one parent, and it is only ever read through its delivery, whose scope is checked in the same statement (ADR 0016).
- Every foreign key cascades on delete. Deleting a project or tenant removes everything under it, including delivery history, and deleting an endpoint removes its deliveries and attempts.

Indexes. Every foreign key column leads some index, so cascades and joins never scan a whole table. Because IDs are ULIDs, `(tenant_id, id)` also serves "newest first" lists, so no `created_at` index is needed.
- `deliveries (next_attempt_at) WHERE status = 'pending'`: the queue scan
- `deliveries (endpoint_id, status)`, `deliveries (tenant_id, id)`
- `messages (tenant_id, id)` (unique, also a foreign-key target), `messages (project_id, idempotency_key) WHERE idempotency_key IS NOT NULL` (unique)
- `endpoints (tenant_id, id)` (unique, also a foreign-key target), `api_keys (project_id)`, `sessions (tenant_id)`

Table settings: `deliveries` is a high-churn queue table. Migration `0001_deliveries_storage` sets `fillfactor = 80`, which leaves room for HOT updates of the lease columns, and autovacuum thresholds of 2% instead of 20%. Tune both from the k6 results.

**Secrets.** Endpoint secrets are encrypted with AES-256-GCM, because they must be decryptable to sign. Ciphertext format: `v1.<keyId>.<base64url(iv ‖ ciphertext ‖ tag)>`, with a random 12-byte IV and the row's `id` as additional authenticated data (so a ciphertext can't be copied to another row). Keys come from `SENDHOOK_ENCRYPTION_KEYS` (§10): the first key encrypts and every key decrypts, so a key can be rotated by adding a new first key. Never log or return secrets, except once on create or reveal.

**Retention.** A scheduled job deletes messages, deliveries and attempts older than `SENDHOOK_RETENTION_DAYS` (default 30), in batches of about 1,000 rows per statement. No table is partitioned in 0.1.0 (ADR 0015).

**Migrations** (ADRs 0003 and 0011).
- **Generation:** `pnpm db:generate` runs drizzle-kit, which writes SQL into `packages/db/migrations/`, then embeds every file into `packages/db/src/migrations.generated.ts` with its SHA-256 checksum. The SQL ships as code, so operators' bundlers can't drop it. `pnpm db:check` fails if the generated module is out of date.
- **Review:** generated SQL is read in review like any other code. Hand-written migrations come from `drizzle-kit generate --custom`.

The runner (`migrate(pool)` in `packages/db`):
- takes a session-level `pg_advisory_lock` first, so concurrent calls (several pods booting at once) run one at a time; the schema and `schema_migrations` are created only while holding it
- turns off the statement timeout for its own session while it works, and restores it before returning the connection to the pool
- applies each migration in its own transaction, together with the row that records it, with `lock_timeout = 10s`; a failure rolls both back and raises `migration_failed` naming the migration
- refuses to run anything if an applied migration's checksum has changed (`migration_checksum_mismatch`)
- ignores migrations the database has but the code doesn't (a newer version already ran): that's normal during a rolling deploy

Each migration runs inside a transaction, so statements that can't run in one (`CREATE INDEX CONCURRENTLY`) aren't supported yet. Migrations are never edited once released (from 0.1.0). Before that, generated SQL may be adjusted in review: `0000_init` creates the schema with `IF NOT EXISTS`, because the runner creates it first.

**Supported Postgres:** 15 to 19, tested in the CI matrix. Compose uses 18. No extensions required.

---

## 5. Library API (`sendhook` package)

```ts
import { Sendhook, fromDrizzle } from "sendhook";

const sendhook = new Sendhook({
  databaseUrl: process.env.DATABASE_URL,
  encryptionKeys: [{ id: "2026-11", key: process.env.WEBHOOK_KEY_2026_11 }], // 32 bytes, base64; first encrypts, all decrypt
  project: "default",                   // optional; created on first use
});

await sendhook.migrate();

const { messageId } = await sendhook.send({
  tenantId: "cus_123",                  // the operator's own customer ID
  eventType: "invoice.paid",
  payload: { invoiceId: "inv_9" },
});

// Transactional outbox: the event commits together with the business write, or not at all.
await db.transaction(async (tx) => {
  await tx.insert(invoices).values(/* … */);
  await sendhook.send({ /* … */ }, { tx: fromDrizzle(tx) });
});

await sendhook.tenants.upsert({ id: "cus_123", name: "Acme" });
const endpoint = await sendhook.endpoints.create("cus_123", { url, eventTypes: ["invoice.paid"] });
// endpoint.secret (whsec_…) comes back this once; endpoints.revealSecret(endpoint.id) gets it again.

const worker = await sendhook.startWorker({ concurrency: 10 }); // in-process, or run `npx @sendhook/cli worker` separately
await worker.stop();                                            // stops claiming, waits for sends in flight
await sendhook.close();                                         // stops its workers, then closes the pool
```

`tenants`, `endpoints` and `eventTypes` offer the operations of the REST API's matching routes (§6), with the same rules and the same error codes. Every method throws `SendhookError`, whose `code` comes from the registry the API uses. The public types are written by hand and checked against the REST contract types at compile time (ADR 0018).

**Options.** Parsed when the instance is created, with the rules of the matching env vars (§10). A misspelt option is an error, and `config_invalid` lists every problem at once without echoing a value.

| Option | Default | |
| --- | --- | --- |
| `databaseUrl` | required | Sendhook opens its own pool on it. |
| `encryptionKeys` | required | `[{ id, key }]`, `key` the base64 of 32 bytes. The first encrypts, every one decrypts. |
| `project` | `default` | The project's slug. It is created on first use. |
| `directDatabaseUrl` | none | A connection that bypasses a transaction-mode pooler, for LISTEN. Without it workers poll (§8). |
| `maxPayloadBytes` | 256 KiB | Measured in bytes of JSON text. |
| `allowPrivateUrls` | `false` | Turns the SSRF guard's private-address check off. Accepted only when `NODE_ENV` is `development` or `test`. |
| `logger` | warnings and errors to stderr, as JSON lines | Any object with `child`, `debug`, `info`, `warn` and `error(fields, message)`; a pino logger fits. Sendhook formats every error before logging it (the allow-list in §12), so a logger without Sendhook's serializers still never sees query parameters or payloads. Audit lines go to `info`. |

A worker delivers for every project in its database, because claiming is project-blind (§8). Two applications that share a database with different projects must share encryption keys too.

**Closing.** `close()` stops every worker the instance started, including one still starting and one whose own `stop()` is still running, waits for their sends in flight, then ends the pool. After `close()` has been called, `startWorker()` rejects with `instance_closed`.

Arriving later: the `queue` option (`{ redis: url }`, after 0.1.0), `idempotencyKey` on `send` (M3), `{ scheduler: false }` on `startWorker` (with the scheduler jobs, M3) and `portal` (M5).

**`{ tx }`** takes any `SqlExecutor`:

```ts
interface SqlExecutor {
  query(text: string, params: unknown[]): Promise<{ rows: unknown[] }>;
}
```

A node-postgres `PoolClient` inside `BEGIN … COMMIT` already satisfies it. Helpers adapt the rest: `fromDrizzle(tx)`, `fromKysely(trx)` and `fromPostgresJs(sql)` from milestone 2, and `fromPrisma(tx)` before 0.1.0 (ADR 0017). The ingest statements bind only strings, so they don't depend on how a driver encodes other types. Inside `{ tx }`, the library compiles its statements with Drizzle (`toSQL()`) and runs the text and params through the executor, so it never depends on the caller's ORM version. Each helper has an integration test for both commit and rollback. This option is the library mode's main advantage over a separate service.

**Worker and scheduler (M3).** `startWorker()` also runs the scheduler jobs (retention; in Redis mode also the retry mover and outbox sweeper) whenever it holds the scheduler leader lock (`pg_try_advisory_lock`). Pass `{ scheduler: false }` to opt out. This way library mode needs no extra process, and two schedulers never run the same job at once.

---

## 6. REST API

### Conventions
- JSON only: a body of any other type is 415 `unsupported_media_type`; malformed or empty JSON (and a `__proto__` key) is 400 `invalid_json`; a body over `SENDHOOK_MAX_PAYLOAD_BYTES` is 413 `payload_too_large`; an unknown route is 404 `not_found`.
- Auth: `Authorization: Bearer shk_…` (operator API key, ADR 0012), `Bearer <portal token>` (portal), or the admin session cookie (admin). Every authentication failure is the same 401 `unauthorized` with `WWW-Authenticate: Bearer`, and it's checked before the body is read.
- Every response carries `X-Request-Id` (`req_…`, the ID in the server's log lines; a client-sent one is ignored) and `X-Content-Type-Options: nosniff`. Operator API responses also send `Cache-Control: no-store`, since they carry tenant data and, on create and reveal, a signing secret.
- Errors: `{"error": {"code": "endpoint_not_found", "message": "…", "details": {…}}}` with the right HTTP status. Codes are stable and listed in the OpenAPI document. A 500 always goes out as `internal_error` with a generic message: the real code is logged, never returned.
- Validation failures are 400 `validation_failed`, with `details.issues` giving each problem's path and message, never the rejected value.
- Identifiers in paths: endpoints, messages and deliveries by Sendhook's prefixed ID (`/v1/endpoints/ep_…`, `/v1/events/msg_…`, `/v1/deliveries/del_…`); tenants by the operator's own ID (`/v1/tenants/cus_123`); event types by name (`/v1/event-types/invoice.paid`). A tenant's `id` in responses is the operator's ID; Sendhook's internal tenant and event-type IDs are never exposed. A malformed ID is a 400; an ID that doesn't exist in the caller's project is a 404.
- A single resource is a bare object. A list is `{"data": […], "nextCursor": "…" | null}`, paged with `?limit=` (1 to 200, default 50) and `?cursor=` (the previous page's `nextCursor`, opaque to clients; a cursor that wasn't returned by the API is 400 `invalid_cursor`). Paging is keyset-based, so items created while a client pages never shift or repeat.
- Lists are newest first, ordered by ID. IDs are ULIDs, so that's creation order to the millisecond: items created in the same millisecond come in a stable but arbitrary order. The event-type catalog is the exception: it's alphabetical by name.
- PATCH: a missing field is left unchanged, and `null` clears a nullable field. Object fields such as tenant `metadata` are replaced whole (`{}` clears them).
- Field names are camelCase. Timestamps are ISO 8601 in UTC with milliseconds (`2026-11-29T08:00:00.000Z`).
- Strings can't contain the NUL character (U+0000), which Postgres can't store; that includes the strings and keys inside JSON values such as `examplePayload`. An event's `payload` is the exception: it's stored as JSON text, where NUL is an ordinary escape sequence (ADR 0013).
- Limits, enforced by the schemas: tenant `name` up to 256 characters; tenant `metadata` up to 50 keys, keys up to 40 characters, string values up to 500; `description` up to 500 characters; an endpoint's `eventTypes` up to 100 names, without repeats; endpoint URLs up to 2,048 characters.
- Request params, queries and bodies are validated with Zod (`z.strictObject`, unknown fields rejected) by the server's own validator compiler, which reports `validation_failed` issues; `fastify-type-provider-zod` types the handlers and serializes responses. Every route declares a response schema, and only listed fields are serialized. The schemas live in `packages/contracts`, and the OpenAPI 3.1 document (`/docs/json`, browsable at `/docs`) is generated from them; a snapshot test fails on any unplanned change.
- During a graceful shutdown, Fastify answers new requests with 503 and `Connection: close`, using its own body rather than the error envelope. Clients should retry any 503 or 5xx without a parseable envelope, as they would one from a proxy.

### Operator API

| Method | Path | Does |
| --- | --- | --- |
| POST | `/v1/events` | `{tenantId, eventType, payload, idempotencyKey?}` → 202 `{messageId}`; a repeated idempotency key → 200 with the original `messageId`. The payload is stored from the request's own text, so every number keeps the digits sent (ADR 0013). `idempotencyKey` arrives in M3; until then it's an unknown field (400). |
| GET | `/v1/events/:id` | Message + per-endpoint delivery status. Not the payload: full payloads are among what the API doesn't return (`CLAUDE.md`), until a screen needs one (M4). |
| POST / GET | `/v1/tenants` | Upsert / list |
| GET / PATCH / DELETE | `/v1/tenants/:tenantId` | Read / update / delete (cascades endpoints, revokes portal sessions) |
| POST | `/v1/tenants/:tenantId/portal-sessions` | `{scope?}` → `{id, url, token, expiresAt}` |
| DELETE | `/v1/portal-sessions/:id` | Revoke a portal session |
| POST / GET | `/v1/tenants/:tenantId/endpoints` | Create (returns the secret once) / list |
| GET / PATCH / DELETE | `/v1/endpoints/:id` | Read / update (url, description, eventTypes, status) / delete. PATCH sets `status` to `active` or `paused` only: `disabled` is set by Sendhook (a 410 or auto-disable), and `active` re-enables. |
| POST | `/v1/endpoints/:id/test` | Send a sample event of a chosen type |
| POST | `/v1/endpoints/:id/reveal-secret` | Return the current secret |
| POST | `/v1/endpoints/:id/rotate-secret` | New secret; the old one stays valid for 24 h (stretch) |
| POST | `/v1/endpoints/:id/replay` | `{since}`: re-send failed/dead deliveries since then |
| GET | `/v1/deliveries` | Filter by tenantId, endpointId, status, eventType, time |
| GET | `/v1/deliveries/:id` | Delivery + all attempts |
| POST | `/v1/deliveries/:id/replay` | Re-send one |
| GET / POST | `/v1/event-types` | List / create the catalog (`{name, description?, examplePayload?}`; a repeated name is 409 `event_type_exists`) |
| PATCH | `/v1/event-types/:name` | Update `description`, `examplePayload` or `archived` |
| GET | `/healthz`, `/readyz`, `/metrics` | Liveness, readiness (DB + queue reachable), Prometheus |

### Portal API (`/portal/v1/*`)
Same shapes as the operator endpoint, delivery, replay, test and event-type routes, minus tenant management. The tenant always comes from the session, never from the URL or body. The `read` scope allows GET only.

### Admin API (`/admin/v1/*`)
The dashboard's API. `POST /admin/v1/login` and `POST /admin/v1/logout` manage the session. It has the same shapes as the operator routes, across all projects, plus project and API-key management and "view as tenant".

---

## 7. What a receiver gets (Standard Webhooks)

```
POST <endpoint url>
content-type: application/json
user-agent: Sendhook/<version>
webhook-id: msg_01J…            (same across retries of one message → the dedupe key)
webhook-timestamp: 1764400000   (unix seconds, when this try is made)
webhook-signature: v1,<base64 HMAC-SHA256(secret, "{webhook-id}.{webhook-timestamp}.{body}")>

{"type":"invoice.paid","timestamp":"2026-11-29T08:00:00.000Z","data":{…}}
```

Until the published build exists (M6), the user agent is plain `Sendhook`, without a version.

- Secret format: `whsec_<base64 of 24 random bytes>`; the bytes after the prefix are the HMAC key.
- During secret rotation, send two signatures separated by a space (`v1,old v1,new`).
- Tests check a known-answer vector, and verify our signatures with the official Standard Webhooks library.
- The body's `timestamp` is when the event was accepted, in UTC with milliseconds (`Date.toISOString()`), and is the same on every retry. `webhook-timestamp` is when the try is made, so it and the signature differ between retries.
- The body is the stored payload text spliced in as `data`. It's never re-parsed, so it's byte-identical on every retry of a message, and numbers keep the spelling the operator sent (ADR 0013).

---

## 8. Delivery engine

### Lifecycle
1. **Ingest.** Validate, and enforce the payload limit (`SENDHOOK_MAX_PAYLOAD_BYTES`, default 256 KB, measured on the stored JSON text). Then, in ONE transaction: find the tenant or create it, pick its matching endpoints, and insert the message and its deliveries (`status=pending`, `next_attempt_at=now()`). The tenant and the picked endpoints are locked `FOR KEY SHARE`, so deleting one of them waits for the transaction instead of failing it. In Postgres mode, the same transaction runs `pg_notify('sendhook_deliveries', '')` when it created a delivery; the notification fires on commit. In Redis mode, `XADD` the delivery IDs after commit.
2. **Claim.** A worker takes a batch of due delivery IDs from the queue. Each claimed row gets a fresh random `lock_token`, the fencing token.
3. **Pre-flight.** Load the delivery with its message and endpoint, in one statement and only while the row still carries this claim's `lock_token`. If it doesn't (the lease passed to another worker, or the delivery was deleted), drop it.
   - **Paused endpoint:** the delivery stays `pending`: it is pushed back 60 s and its lease released, without counting an attempt.
   - **Disabled endpoint:** see §15. Until that is decided (M3), it is treated like a paused one.
   - **Circuit open** (`circuit_open_until > now()`): reschedule to `circuit_open_until` without counting an attempt.
   - **Endpoint already at its in-flight limit on this worker** (`SENDHOOK_ENDPOINT_CONCURRENCY`): reschedule 1 s later without counting an attempt. This stops one slow endpoint from taking every worker slot.
4. **Send.** Sign and POST through the undici Agent, with the SSRF-validating lookup (below), a 3 s connect timeout and a 10 s total timeout (`AbortSignal.timeout`). Don't follow redirects (a 3xx counts as a failure). Read at most 4 KB of the response body, then destroy the socket. The connect timeout covers the address lookup, TCP and TLS; undici acts on the total timeout's signal only once a connection is up, so the connect timeout must stay the shorter. The stored body is decoded as UTF-8 (invalid bytes become U+FFFD), stripped of NUL characters (Postgres `text` can't hold them) and cut to 4096 UTF-8 bytes at a character boundary (`toStoredResponseBody` in core).
5. **Record.** In one short transaction: lock the delivery row, give the attempt the number after `attempt_count`, and insert it.
   - **The row still carries this claim's `lock_token`:** set `attempt_count`, `status`, `last_attempt_at` (and, for a retry, `next_attempt_at`), and release the lease (`locked_until`, `locked_by`, `lock_token`), so a delivery that is due again can be claimed at once. This holds even if the lease ran out meanwhile: nobody took the delivery over, so the result is still ours to write.
   - **The token changed:** the lease was lost to another worker. Keep the attempt, because the request may really have reached the receiver, and count it, so the other worker's attempt gets the next number. Change nothing else, and log at `warn`.
   - **The delivery is gone** (its tenant or endpoint was deleted during the send): store nothing.
   - In Redis mode, ack the queue entry.
6. **Classify.**

| Result | Action |
| --- | --- |
| 2xx | `succeeded` |
| 410 Gone | `failed`; endpoint → `disabled` (disabled_reason `gone`) |
| 429 | retry at `max(Retry-After, next backoff step)` |
| other status, timeout, DNS, TLS, connection error | retry |
| SSRF-blocked | `failed`, no retry; error_code `ssrf_blocked` |

   A try that got no response records why in `attempts.error_code`: `ssrf_blocked`, `timeout` (the connect or total limit), `dns_error`, `tls_error`, or `connection_error` (anything else before a full response: refused, reset, malformed).

7. **Retry or dead.** Delays after each attempt: 5 s, 30 s, 2 min, 10 min, 30 min, 2 h, 7 h, so 8 attempts over at most about 9 h 43 min. **Equal jitter:** the actual delay is random between 50% and 100% of the step, which spreads load but never retries instantly. After the 8th failure the delivery is `dead`.
8. **Replay.** Set the delivery back to `pending`, reset `next_attempt_at`, keep its attempts, and keep counting attempt numbers from where they were.

### Queue backends (`packages/queue`, one interface)

```ts
interface Queue {
  claim(workerId: string, max: number): Promise<Claim[]>;  // Claim = { id, lockToken }
  waitForWork(signal: AbortSignal): Promise<void>;         // a notification, the poll interval, an abort or close()
  close(): Promise<void>;
}
```

The Redis backend adds `enqueue` (after ingest commits), `ack` (after the result is recorded) and `schedule` (a retry's time). The Postgres queue needs none of them: the `deliveries` row is the queue entry, and the worker's fenced write of the result moves it on.

- **PostgresQueue** (default, and the only backend through 0.1.0). The `deliveries` table is the queue. A claim is one statement (`packages/db/src/engine.ts`):
  ```sql
  WITH due AS MATERIALIZED (
    SELECT id FROM sendhook.deliveries
    WHERE status = 'pending' AND next_attempt_at <= now()
      AND (locked_until IS NULL OR locked_until < now())
    ORDER BY next_attempt_at
    LIMIT $2
    FOR UPDATE SKIP LOCKED)
  UPDATE sendhook.deliveries AS delivery
  SET locked_until = now() + interval '60 seconds', locked_by = $1, lock_token = gen_random_uuid()
  FROM due
  WHERE delivery.id = due.id
  RETURNING delivery.id, delivery.lock_token;
  ```
  An expired `locked_until` means a crashed worker's rows are picked up again, so no outbox sweep is needed. The rows are picked in a materialized CTE, which runs once. Written as `WHERE id IN (subquery)`, the planner may run the subquery more than once, and with `SKIP LOCKED` a later run can pick other rows, leasing more than `max`.
  - **Waking workers:** each worker `LISTEN`s on `sendhook_deliveries` over a dedicated connection and also polls as a fallback: 500 ms after a claim that found work, doubling after each claim that found none, up to 5 s. A notification that arrives while a claim runs makes the next wait return at once, so it isn't lost.
  - **A lost listen connection** is reported (the worker logs it at `warn`) and opened again on the worker's next wait; until then the worker polls. The first one is opened at startup, and startup fails if it can't be.
  - **Poolers:** LISTEN needs a session connection, and transaction-mode poolers (PgBouncer, pooled Supabase or Neon URLs) break it. LISTEN therefore uses `SENDHOOK_DATABASE_DIRECT_URL` when set; without it, workers only poll.
  - **Serverless Postgres:** polling keeps it awake. Document this.
- **RedisStreamsQueue** (after 0.1.0). Client: node-redis. Tested on Redis 8 and Valkey 9.
  - **Keys:** all share the hash tag `{sendhook}`, so the Lua scripts work on Redis Cluster.
  - **Ready queue:** stream `{sendhook}:deliveries:ready` with consumer group `workers`. Workers use `XREADGROUP BLOCK`, and `XAUTOCLAIM` takes over entries idle for more than 60 s.
  - **Ack:** `XACK` + `XDEL` in one Lua script. `XACK` alone never removes entries, and `XACKDEL` exists only in Redis 8.2+, not in Valkey or the Rust Redis.
  - **Retries:** sorted set `{sendhook}:deliveries:scheduled` (score = epoch ms). The scheduler moves due IDs to the stream with an atomic Lua script.
  - **Outbox sweeper:** re-enqueues pending deliveries whose `next_attempt_at` is more than 30 s overdue. This covers a crash between commit and `XADD`, and a Redis flush.
  - No BullMQ.
- **RustRedisQueue:** later; the same RESP commands against the author's Rust Redis.

### Circuit breaker (per endpoint)
`closed` → after 5 consecutive failures → `open` (no sends) → after 60 s → `half-open` (one probe) → success → `closed`; failure → `open` again with the wait doubled (cap 1 h).
- Each worker counts consecutive failures in memory. The worker that opens the breaker writes `endpoints.circuit_open_until`, which every worker reads in pre-flight. The open state is therefore shared and lives in Postgres in both queue modes.
- For the half-open probe, the first worker to claim after `circuit_open_until` takes the probe with a conditional update (`SET circuit_open_until = now() + interval '15 seconds' WHERE id = $1 AND circuit_open_until <= now()`). Everyone else sees the circuit as still open.
- If an endpoint keeps failing for 5 days, auto-disable it (stretch).

### Outbound HTTP and SSRF guard
- All deliveries go through one undici `Agent` with `connect: { lookup, timeout: 3000 }` (`packages/sendhook/src/engine/guarded-lookup.ts`). The custom `lookup` resolves the hostname once and checks **every** address. If any of them is blocked, the whole name is refused; otherwise the socket gets exactly the addresses that were checked. The check and the connect therefore use the same IP, which prevents DNS rebinding. TLS still uses the hostname for SNI and certificate checks.
- Node never calls the `lookup` when the URL's host is already an IP address, so the sender checks such a host itself before sending.
- A DNS failure is a retryable network error. Nothing is sent (fail closed).
- An attempt's `error_message` is a fixed sentence plus the error's code (`ECONNREFUSED`), never the error's own text, a hostname or an address: it can reach a tenant, and must not reveal what internal names resolve to.
- Where Sendhook may deliver (`packages/core/src/validation.ts`, using `node:net` `BlockList`):
  - **IPv4, a block list:** 0.0.0.0/8, 10.0.0.0/8, 100.64.0.0/10, 127.0.0.0/8, 169.254.0.0/16, 172.16.0.0/12, 192.0.0.0/24, 192.0.2.0/24, 192.88.99.0/24 (deprecated 6to4 relay anycast), 192.168.0.0/16, 198.18.0.0/15, 198.51.100.0/24, 203.0.113.0/24, 224.0.0.0/4, 240.0.0.0/4. It covers every block the IANA IPv4 special-purpose registry marks as not globally reachable (cross-checked 2026-12-06).
  - **IPv6, an allow list** (ADR 0019): only global unicast, 2000::/3, minus the blocks inside it that the IANA IPv6 special-purpose registry lists: 2001::/23 (IETF protocol assignments: Teredo, benchmarking, ORCHID and the rest), 2001:db8::/32 and 3fff::/20 (documentation), 2002::/16 (6to4). Everything outside 2000::/3 is refused, so a block IANA sets aside there later is refused without a code change. That includes every form that carries an IPv4 address: IPv4-mapped (`::ffff:a.b.c.d`), IPv4-translated, IPv4-compatible and NAT64. 2001::/23 is blocked whole, which also blocks a few public anycast services inside it; none of them is a webhook receiver.
  - Each family has its own `BlockList`: one list holding both would cross-match, because `BlockList` checks an IPv4-mapped address against IPv4 rules and an IPv4 address against IPv6 rules that cover `::ffff:0:0/96`.
  - Anything that isn't an IP address counts as blocked (fail closed).
  - When IANA adds a block inside 2000::/3 or to the IPv4 registry, add it to the code, its tests and this list.
- Check on endpoint create and update, and again at every send.
- `SENDHOOK_ALLOW_PRIVATE_URLS=true` turns the guard off for local development only. Config validation rejects it when `NODE_ENV=production`.

### Graceful shutdown
On SIGTERM/SIGINT: stop claiming, wait for in-flight sends (up to 15 s), record and ack them, close pools, exit 0. Anything unfinished is reclaimed by lock expiry or `XAUTOCLAIM`.

---

## 9. Customer portal

**Flow:**
1. The operator's backend calls `POST /v1/tenants/:tenantId/portal-sessions`.
2. Sendhook returns `{id, url, token, expiresAt}`, where `url` is `<SENDHOOK_PUBLIC_URL>/portal#token=<token>`.
3. The operator embeds the URL in an iframe or opens it in a new tab.
4. The portal reads the token from the fragment and clears it from the address bar (`history.replaceState`). It holds the token in memory and sends it as a Bearer header to `/portal/v1/*`.

**Session:** an opaque token `pst_<32 random bytes, base62>`, stored as a SHA-256 hash in `sessions` (kind `portal`, project, tenant, scope `read` | `read-write`, expiry 1 h). It can be revoked with `DELETE /v1/portal-sessions/:id`, and deleting the tenant revokes all of its sessions. There are no cookies, which avoids iframe third-party-cookie problems. ADR 0006 explains why this isn't a JWT.

**Pages:** Endpoints (create/edit/pause/delete, choose event types), Endpoint detail (reveal/rotate secret, success rate, circuit state, test send), Deliveries (filter, search by message ID, attempt timeline), Failed and dead (replay one or many), Event catalog (descriptions + example payloads), Verify guide (Node/Python/Go snippets).

**Branding:** `projects.portal_branding` = `{name, logoUrl, primaryColor, theme}`.

**Security:**
- Every portal query goes through one tenant-scoped data-access layer in `packages/db` (`forTenant(projectId, tenantId).endpoints.list()`). Route handlers never build unscoped queries.
- A resource from another tenant returns 404, not 403 (don't leak that it exists).
- `Content-Security-Policy: frame-ancestors <portal_allowed_origins>`, `Referrer-Policy: no-referrer`.
- Receiver response bodies are shown as plain text only.
- Rate limits per tenant: replay 10/min, test-send 10/min.
- Admin "view as tenant" mints a `read` session.

**Admin dashboard auth:**
- `POST /admin/v1/login` checks `SENDHOOK_ADMIN_PASSWORD` by comparing hashes with `timingSafeEqual`, at most 5 attempts per minute per IP.
- A successful login creates a `sessions` row (kind `admin`, 12 h) and sets an `HttpOnly; Secure; SameSite=Strict` cookie. Logout revokes the session.
- Admin routes that change state also require a custom request header, as CSRF defence in depth.

**Lives in:** `apps/dashboard`, one Vite + React SPA with the admin UI at `/` and the portal at `/portal`, sharing components. It builds to static files that `apps/server` serves. `@sendhook/portal-react` is a later option.

---

## 10. Configuration

Env vars are validated with Zod at startup in `packages/config` (`loadServerConfig`). Library options use the same schemas.

Rules that apply to every variable:
- **Fail fast, all at once.** One `config_invalid` error lists every problem, naming the variable and the rule it breaks, never the value.
- **Empty means unset.** `PORT=` in an env file falls back to the default.
- **Strict booleans.** Only `true` or `false`; `yes` and `1` are rejected, not coerced.
- **No unknown `SENDHOOK_*` variables.** One that isn't in this table is an error, because it's almost always a typo that would otherwise be silently ignored.
- **Secrets are redacted.** The database URL is held in a `Redacted` wrapper and the encryption keys inside a `SecretBox`, so logging or serializing the parsed config never prints them.
- **Variables land with their feature.** A variable is accepted only once the code that reads it exists. The "Since" column says when each one arrives.

| Var | Default | Since | Purpose |
| --- | --- | --- | --- |
| `DATABASE_URL` | required | M1 | Postgres connection, `postgres://` or `postgresql://` (may be pooled) |
| `SENDHOOK_ENCRYPTION_KEYS` | required | M1 | Comma-separated `<keyId>:<base64 of 32 bytes>`. Key IDs match `[a-z0-9-]{1,32}`; the first key encrypts, all keys decrypt. Generate one with `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"`. |
| `SENDHOOK_ROLE` | `all` | M1 | Server image only. `api`, `worker`, or `all` (the API and the worker in one process). `scheduler` arrives with the scheduler (M3). |
| `SENDHOOK_MIGRATE_ON_BOOT` | `true` | M1 | Run migrations (under the advisory lock) before the server starts |
| `HOST` | `127.0.0.1` | M1 | Address to listen on. The Docker image sets `0.0.0.0`. |
| `PORT` | `8080` | M1 | HTTP port (api role), 1 to 65535 |
| `SENDHOOK_MAX_PAYLOAD_BYTES` | `262144` | M1 | Largest accepted request body, 1 KiB to 16 MiB |
| `SENDHOOK_ALLOW_PRIVATE_URLS` | `false` | M1 | Dev only: disables the SSRF guard; rejected when `NODE_ENV=production` |
| `NODE_ENV` | `production` | M1 | `production`, `development` or `test`. Treated as production when unset. |
| `LOG_LEVEL` | `info` | M1 | pino level: `fatal`, `error`, `warn`, `info`, `debug`, `trace` or `silent` |
| `SENDHOOK_DATABASE_DIRECT_URL` | unset | M2 | Direct, non-pooled connection for LISTEN/NOTIFY; without it, workers only poll |
| `SENDHOOK_WORKER_CONCURRENCY` | `20` | M2 | In-flight sends per worker |
| `SENDHOOK_ENDPOINT_CONCURRENCY` | `5` | M3 | In-flight sends per endpoint per worker |
| `SENDHOOK_RETENTION_DAYS` | `30` | M3 | Data retention |
| `SENDHOOK_ADMIN_PASSWORD` | required when the api role runs | M4 | Single admin login; at least 16 characters |
| `SENDHOOK_PUBLIC_URL` | `http://localhost:8080` | M5 | Base URL for portal links |
| `SENDHOOK_QUEUE` | `postgres` | M7 | `postgres` or `redis` |
| `REDIS_URL` | required if queue=redis | M7 | Redis connection |

### CLI (`@sendhook/cli`, command `sendhook`)

The CLI reads only `DATABASE_URL` (`loadCliConfig`). It usually shares an env file with the server, so the server's other settings are neither required nor checked.

| Command | Does |
| --- | --- |
| `sendhook migrate` | Applies the embedded migrations, under the advisory lock, so it's safe to run from several places at once. Reports what it applied. |
| `sendhook init [--slug <slug>] [--name <name>]` | Migrates, creates the project if no project has this slug (default `default`; the name defaults to the slug and is used only on create), then mints an API key. Running it again prints a new key for the same project. |
| `sendhook worker` | M2: runs the delivery worker as its own process. |

- **Output:** stdout carries the command's result and nothing else: for `init`, the API key on one line, so `KEY=$(sendhook init)` works. The key is shown only this once, because only its hash is stored. Progress, notes and an `audit:` line per security-relevant change go to stderr.
- **Exit codes:** `0` success; `1` failure (bad configuration, database unreachable, migration failed); `2` wrong usage (unknown command or flag, invalid `--slug` or `--name`), which also prints the usage.
- **Errors:** described in one line. Database errors are named by Postgres code and constraint only, never by message, so no query value, password or key reaches the terminal.
- **Flags:** parsed strictly (`node:util` `parseArgs`), so a mistyped flag is an error, never ignored. Secrets come from the environment, never from flags, which would show up in `ps` and shell history.

---

## 11. Testing

The principles are in `CLAUDE.md` → Testing: integration tests first, behaviour over implementation, no granular or coverage-driven tests. The tests below are the ones the guarantees need.

- **Unit (Vitest), `packages/core` only; table-driven or property-based:**
  - signing, against the Standard Webhooks test vectors
  - backoff and jitter bounds (property test)
  - the classification table
  - SSRF ranges, including IPv6, mapped, NAT64 and 6to4 addresses
  - circuit-breaker transitions
  - ID format
- **Integration (Testcontainers, real Postgres; one shared suite per queue backend once Redis exists):**
  - ingest → delivered with a signature that verifies with the official Standard Webhooks library
  - an event reaches only its tenant's matching endpoints
  - a repeated idempotency key → one message, the same ID
  - fail ×2 then succeed → 3 attempts, `succeeded`
  - always fail → `dead` after 8 attempts (time moved by shifting `next_attempt_at`); replay delivers it
  - 410 disables the endpoint; 429 honours `Retry-After`
  - `send(…, { tx })` rolled back → no message, no delivery; committed → delivered. Run for every executor helper.
  - several concurrent `migrate()` calls → each migration applied once
  - a worker whose lease expired can't overwrite the newer claim's result
  - SSRF: an endpoint that resolves to a private address is never contacted, including rebinding (first lookup public, second private)
- **Guarantee and chaos tests:**
  - kill a worker mid-send → delivered anyway
  - cut the DB connection mid-record (Toxiproxy) → the delivery is reclaimed and delivered
  - one endpoint hanging 30 s → other endpoints' p99 unchanged
  - (Redis) flush Redis → the sweeper recovers everything
- **Portal isolation:** a tenant-A session gets 404 on every tenant-B resource; expired, revoked, tampered or wrong-project tokens → 401; a `read` session can't mutate.
- **Contract:** a snapshot of the generated OpenAPI document.
- **Load (k6):** ingest throughput and end-to-end p50/p99, with all endpoints healthy and with one endpoint failing 100%. Record the hardware with the results.
- **CI (GitHub Actions):** format, lint, typecheck, unit, the migration check, knip, build and the integration tests (with the contract snapshot) on every PR, plus CodeQL and zizmor. The Postgres matrix (15 to 19) runs on `main`, weekly and on demand. Until the published packages are built (M6), CI runs on Node 26 only. The Node matrix (22, 24, 26) then tests the built packages.

---

## 12. Observability

pino JSON logs, with `messageId`, `deliveryId`, `endpointId` and `tenantId` on delivery lines, and the `requestId` on every line written while serving a request. Errors are logged through an allow-list serializer: database errors keep only the SQL text (placeholders, no values) and Postgres's code, constraint, table and column, because Drizzle's message and Postgres's message and detail can quote the values a query used. The engine formats errors with it before logging, so the library's own logger option gets the same treatment (§5). Audit lines (`audit: true`) cover security-relevant operator and admin actions (see `CLAUDE.md`). The service layer emits them as events (`action`, `actor`, `projectId`, `targetId` and, for a tenant, its `externalId`: IDs only, never values), so a change is audited the same way whether it came from the API, the CLI or the library. Never log secrets, API keys, tokens or full payloads.

Prometheus metrics (prefix `sendhook_`): `events_ingested_total`, `delivery_attempts_total{result}`, `delivery_latency_seconds` (histogram, ingest → 2xx), `attempt_duration_seconds`, `queue_ready_depth`, `queue_scheduled_depth`, `circuit_open`, `dead_deliveries_total`. The Grafana dashboard JSON is committed in `deploy/`.

---

## 13. Repo layout

```
apps/
  server/         one entrypoint, SENDHOOK_ROLE = api | worker | scheduler | all;
                  Fastify operator, portal and admin APIs; serves the dashboard build
  dashboard/      Vite + React SPA: admin UI and /portal
  mock-receiver/  configurable flaky endpoint (failure %, latency, hang, status)
packages/
  sendhook/       the library, published as `sendhook`: send, management, worker, scheduler jobs, migrate
  core/           pure logic: signing, backoff, circuit breaker, classification, SSRF ranges, ids
  config/         Zod schemas for env vars and library options
  contracts/      Zod schemas for the REST API (requests, responses, errors); validation,
                  serialization and the OpenAPI document come from them
  db/             Drizzle schema, SQL migrations, migration runner, tenant-scoped data access
  queue/          Queue interface, PostgresQueue, RedisStreamsQueue
  testing/        test harness: Postgres container per run, database per test file (no Sendhook deps)
  sdk/            @sendhook/sdk: REST client + verify()
  cli/            @sendhook/cli: init, migrate, worker
load/             k6 scripts + results
deploy/           docker-compose.yml (Postgres, server, mock receiver; Prometheus + Grafana in an `observability` profile)
docs/
  spec.md         this file
  decisions/      ADRs
  plans/          milestone plans, with what each step decided
  state.md        where the work stands; the hand-off between sessions
```

- The delivery engine lives in `packages/sendhook`, so library mode and server mode run the same code. `apps/server` is a thin shell around it.
- Published: `sendhook`, `@sendhook/sdk` and `@sendhook/cli`. Every other package is private and bundled into the published ones by tsdown. The migrations ship inside `sendhook` as code, embedded at build time (ADR 0011).
- Server mode ships as the Docker image.

---

## 14. Roadmap

| # | Milestone | Done when |
| --- | --- | --- |
| 1 | **Skeleton.** pnpm 11 monorepo, Turborepo, TS 7 strict configs, Oxlint + Prettier + knip, Vitest + Testcontainers harness, hardened CI (lint, typecheck, test, build, CodeQL, zizmor; Node 26), Dependabot, Compose (Postgres 18), config package, full Drizzle schema + first migration + migration runner, IDs, secret encryption, projects, API keys, tenants, event types, endpoint CRUD through the operator REST API, the CLI (`init`, `migrate`) | CI green; a tenant and an endpoint can be created with curl |
| 2 | **Happy path.** Ingest with the transactional write, PostgresQueue with LISTEN/NOTIFY, worker, undici sender with SSRF pinning, signing, attempts, mock receiver, library entry with `{ tx }` and the executor helpers | An event reaches only its tenant's endpoints; the signature verifies with a Standard Webhooks library |
| 3 | **Reliability (Postgres).** Retries, dead-lettering, replay, idempotency, fencing tokens, circuit breaker, per-endpoint concurrency, graceful shutdown, retention, leader-elected scheduler jobs | All guarantee and chaos tests pass |
| 4 | **Admin dashboard.** Login, overview, tenants, endpoints, events, delivery detail, dead letters with bulk replay, API keys, view-as-tenant, SSE, seed script | A stranger can find a failure and replay it without docs |
| 5 | **Customer portal.** Sessions, Portal API, pages, branding, CSP, rate limits | A customer adds an endpoint, sees a failure and replays it; the isolation suite passes |
| 6 | **Proof + launch.** Metrics, Grafana, k6 numbers, tsdown builds of the published packages and the Node 22/24/26 CI matrix against them, README, docs site, OSS files (LICENSE, CONTRIBUTING, SECURITY, Code of Conduct, issue templates), OpenSSF Scorecard, Docker image, demo, npm 0.1.0 via trusted publishing | README has real numbers; the demo works from a phone |
| 7 | **Redis backend (0.2).** RedisStreamsQueue, retry mover, outbox sweeper, one test suite run against both backends | All chaos tests pass on both backends |
| 8 | **Upgrades.** Rate limits, secret rotation, encryption-key rekey job, portal-react, RustRedisQueue, OpenTelemetry, per-endpoint FIFO, inbound mode | Each ships as a minor release |

---

## 15. Open questions

Decide each before 0.1.0 and record it as an ADR.

- **Maximum delivery age:** while a breaker is open no attempts are counted, so a delivery can stay pending for days. Should it be capped (e.g. `dead` after 72 h with `error_code = expired`)?
- **Disabled endpoints:** what happens to their pending deliveries? Fail them now, or keep them so they can be replayed after re-enabling?
Decided since this list was written: ID storage (ADR 0014) and partitioning (ADR 0015).
