# Milestone 2 plan: Happy path

- Status: **approved** by the author on 2026-12-06, including the §2 decisions D1 to D10. Steps 0 to 9 are done. Each step's notes are in §9.
- Date: 2026-12-06
- Spec: §14 row 2, §5, §7 and §8. Rules: `CLAUDE.md`. Decisions: ADRs 0013 to 0018.

**Goal.** An event handed to Sendhook is saved, queued, signed and delivered to the right customer's endpoints, and every try is recorded. One try per delivery; retries come in milestone 3.

**Done when.**
1. CI is green on GitHub.
2. On a fresh clone, `pnpm install && pnpm check && pnpm test` passes.
3. This works by hand (with `SENDHOOK_ALLOW_PRIVATE_URLS=true` in `.env`, because the receiver is on localhost):
   ```bash
   pnpm dev                                  # Postgres + the server (API and worker)
   pnpm mock-receiver                        # a receiver on 127.0.0.1:4000 that prints what it gets
   KEY=$(pnpm --silent sendhook init)
   curl -X POST localhost:8080/v1/tenants -H "authorization: Bearer $KEY" \
        -H "content-type: application/json" -d '{"id":"cus_123"}'
   curl -X POST localhost:8080/v1/tenants/cus_123/endpoints -H "authorization: Bearer $KEY" \
        -H "content-type: application/json" -d '{"url":"http://127.0.0.1:4000/hooks"}'
   curl -X POST localhost:8080/v1/events -H "authorization: Bearer $KEY" \
        -H "content-type: application/json" \
        -d '{"tenantId":"cus_123","eventType":"invoice.paid","payload":{"invoiceId":"inv_9"}}'
   ```
   The receiver prints a signed request, and `GET /v1/events/msg_…` shows the delivery as `succeeded`.

---

## 1. What this milestone does, in plain words

1. **Your app sends an event**, over HTTP (`POST /v1/events`) or with `sendhook.send(…)` inside a Node app.
2. **Ingest saves it.** Sendhook finds that customer's active endpoints that want this event type, then saves the message and one delivery per endpoint, all together or not at all.
3. **The deliveries wait in the queue**, which is the `deliveries` table itself.
4. **A worker takes one** and locks it, so no other worker sends the same one.
5. **The worker checks the address is safe.** It refuses anything that resolves to a private or internal address.
6. **The worker signs and sends**, with a 3 second connect limit and a 10 second total limit.
7. **The result is recorded**: one attempt row per try, and the delivery is marked.

Words used below: a **tenant** is one of the operator's customers; an **endpoint** is a URL of theirs; a **message** is one event; a **delivery** is one message going to one endpoint; an **attempt** is one HTTP try.

---

## 2. Decisions to confirm

All ten were confirmed by the author on 2026-12-06. D5 and D6 change a rule in `CLAUDE.md`. Both edits landed in step 6, because the claim is the first engine operation (see its notes).

| # | Decision | Recommendation | Why |
| --- | --- | --- | --- |
| D1 | Which read routes are in M2 | `GET /v1/events/:id` and `GET /v1/deliveries/:id`. Lists wait for M3 and M4. | Without one read route you can't see by hand that a delivery worked. Lists need indexes we add when they arrive (ADR 0016). |
| D2 | What happens when a send fails | Use the final outcome table with a budget of one attempt: 2xx is `succeeded`; SSRF-blocked and 410 are `failed`; anything else is `dead` at once. | The statuses mean what they will always mean. M3 only raises the budget to 8 and adds waiting between tries. |
| D3 | `idempotencyKey` on `POST /v1/events` | Not accepted until M3. | The roadmap puts idempotency in M3. Accepting the field without honouring it would be a silent lie. |
| D4 | Must an event type be in the catalog before it can be sent? | No. Only the name's format is checked. | The spec calls it a catalog, for the portal to show. Requiring it would break sends whenever a team forgets to register a new type. |
| D5 | The worker reads and writes deliveries across all tenants | Name a third kind of unscoped data access in `CLAUDE.md`: **engine operations** (claim, load for sending, record), in one module of `packages/db`, used only by the worker. | Today the rule lists only `ensureProject` and `lookupApiKey`. The worker can't be scoped to one tenant, so the rule has to say so openly and keep the exception small. |
| D6 | `packages/queue` needs the `deliveries` table | Allow `queue` to import `db`. The direction becomes `core` ← `config`, `contracts`, `db` ← `queue` ← `sendhook`. | The Postgres queue *is* that table. The alternative is to repeat table and column names as strings in a second package. |
| D7 | How attempts are numbered | The delivery row is the counter. Recording takes `attempt_count + 1` while holding that row's lock. A worker that lost its lease still records its attempt and bumps the counter, but changes nothing else. | Two workers can't write the same number, and every request that really reached a receiver is on record. |
| D8 | A delivery whose endpoint was paused after the event was accepted | Push it back 60 seconds without counting an attempt. Until M3 decides otherwise, a `disabled` endpoint is treated the same. | The spec says it stays pending. Nothing disables an endpoint before M3, so that branch only needs to be safe. |
| D9 | Where the mock receiver lives | The receiver is code in `packages/testing`. `apps/mock-receiver` is a few lines that start it. | Apps may not import each other, and the server's tests need the receiver. |
| D10 | How the server and CLI reach the engine | `packages/sendhook` gets a second entry point, `sendhook/internals`, for this repo's apps. The main entry point becomes the public API only. | The public API is a contract (ADR 0018). The server needs more than the public API offers, and that shouldn't leak into it. `internals` is left out of the published package when the build arrives (M6). |

---

## 3. In and out

**In milestone 2**
- Schema changes from ADRs 0013 and 0016.
- Signing, payload serialization, the outcome table, in `packages/core`.
- `POST /v1/events`, `GET /v1/events/:id`, `GET /v1/deliveries/:id`.
- `packages/queue`: the `Queue` interface and `PostgresQueue`, woken by LISTEN/NOTIFY with polling as the fallback.
- The sender: undici with the SSRF-checking, address-pinning DNS lookup.
- The worker, in-process (`SENDHOOK_ROLE=all` or `worker`) and as `sendhook worker`.
- The library: `new Sendhook(…)`, `send`, `{ tx }` with `fromDrizzle`, `fromKysely` and `fromPostgresJs`.
- The mock receiver and `waitFor`.

**Not in milestone 2**
- **M3:** retries and backoff, replay, idempotency keys, 429 and `Retry-After`, disabling an endpoint on 410, the circuit breaker, per-endpoint limits, retention, the scheduler, the full shutdown deadline, the chaos tests.
- **M4 and M5:** the dashboard, lists of events and deliveries, the portal, rate limits.
- **M6:** metrics, the tsdown build, the Node 22/24/26 matrix, `fromPrisma`.
- **Later:** `POST /v1/endpoints/:id/test`, secret rotation, Redis.

---

## 4. Design

### 4.1 Rules for this milestone's code
The author asked for code that is clean, readable and free of repetition. Concretely:
- **One ingest path.** `send()` always runs its statements through a `SqlExecutor`. Without `{ tx }`, Sendhook opens its own transaction and wraps it as an executor. There is no second copy of the SQL.
- **One queue test suite**, written against the `Queue` interface, so the Redis backend reuses it in M7.
- **One place for each helper.** The mock receiver and `waitFor` live in `packages/testing`. Test factories (`createTenant`, `createEndpoint`, `sendEvent`) are small functions, not shared fixtures.
- **Expected failures are values.** A 500, a timeout or a blocked address comes back as a result, never as an exception.
- **Small modules.** One concept per file, named for what it is. Comments say why.

### 4.2 Schema (ADRs 0013 and 0016)
Migration `0002`:
- `messages.payload` changes from `jsonb` to `text`.
- `deliveries` gains `project_id text not null` and a foreign key `(project_id, tenant_id)` → `tenants (project_id, id)`, cascading on delete.

No database has delivery rows yet, because nothing creates them before this milestone, so the new column needs no backfill.

### 4.3 `packages/core`
| File | Holds |
| --- | --- |
| `signing.ts` | Standard Webhooks v1: parse a `whsec_` secret, sign `{id}.{timestamp}.{body}` with HMAC-SHA256. |
| `payload.ts` | `serializePayload(value)` for the library; `serializeRequestPayload(rawBody)` for REST, which keeps every number as written (ADR 0013); `buildWebhookBody(…)`, which splices the stored text in as `data`. |
| `delivery-outcome.ts` | The outcome table from spec §8: what a response or a network error means for the delivery. Pure, and takes the attempt budget as a parameter. |
| `domain.ts` | Adds the attempt error codes: `ssrf_blocked` from the spec, plus `timeout`, `dns_error`, `tls_error` and `connection_error` (names proposed here). A redirect needs none: it is recorded by its 3xx status. |

`core` also turns on `isolatedDeclarations` and fixes the five errors that reports (ADR 0018).

### 4.4 Ingest
- **`SqlExecutor`** is the interface from spec §5: `query(text, params)` returning rows.
- **The statements live in `packages/db`**, built with Drizzle's query builder, compiled with `toSQL()` and run through the executor. Every one filters on the project. They bind only strings (ADR 0017).
- **In one transaction:** upsert the tenant, read its matching active endpoints, insert the message, insert one delivery per endpoint, and call `pg_notify`. Rows that come back from the executor are parsed with Zod, because in `{ tx }` mode they come from someone else's driver.
- **The service** (`packages/sendhook`) validates first: the tenant ID and event type formats, and the payload size against `SENDHOOK_MAX_PAYLOAD_BYTES`.
- A tenant that doesn't exist yet is created. A tenant with no matching endpoint gets a message and no deliveries, and that isn't an error.

### 4.5 REST
| Route | Does |
| --- | --- |
| `POST /v1/events` | `{tenantId, eventType, payload}` → 202 `{messageId}` |
| `GET /v1/events/:id` | The message, with each delivery's endpoint, status and attempt count |
| `GET /v1/deliveries/:id` | The delivery and its attempts |

- `POST /v1/events` also keeps the raw request body, so the payload can be serialized with its numbers intact. Fastify's own JSON parser still runs first, so prototype-poisoning protection is untouched.
- Attempts are returned only by the scoped delivery read (ADR 0016). There is no attempts repository.
- A message or delivery in another project is a 404.

### 4.6 Queue (`packages/queue`)
- The `Queue` interface from spec §8: `enqueue`, `claim`, `ack`, `schedule`, `close`.
- **`PostgresQueue.claim`** is the `UPDATE … FOR UPDATE SKIP LOCKED` statement from spec §8. It leases rows for 60 seconds and gives each a fresh `lock_token`.
- **Waking up:** a worker listens on `sendhook_deliveries` over its own connection (`SENDHOOK_DATABASE_DIRECT_URL` when set) and also polls, every 500 ms, backing off to 5 s when idle.
- The lease length and poll times are options, so tests can shorten them without sleeping.

### 4.7 Sender
- One undici `Agent`. Its `lookup` resolves the name, checks **every** address with `isBlockedAddress`, and hands the socket only checked addresses, so the address checked is the address connected to.
- 3 s to connect, 10 s in total, no redirects, at most 4 KB of the response read before the socket is destroyed.
- It returns a result: a status with headers and body, or one of the error codes. It never throws for those.
- `SENDHOOK_ALLOW_PRIVATE_URLS=true` turns the address check off, for local development and for tests that deliver to localhost.
- The DNS resolver is a parameter, so the SSRF tests can fake DNS, which is the one fake `CLAUDE.md` allows there.

### 4.8 Worker
For each claimed delivery:
1. **Load** the delivery, its message and its endpoint (an engine operation, D5).
2. **Pre-flight:** if the endpoint isn't `active`, push the delivery back (D8).
3. **Build** the body and sign it. The endpoint's secret is decrypted here and never logged.
4. **Send**, with no database transaction open.
5. **Record** in one short transaction: update the delivery where `id` and `lock_token` both match, then insert the attempt (D7).
6. **Decide** the status from the outcome table (D2).

- Concurrency comes from `SENDHOOK_WORKER_CONCURRENCY` (default 20).
- `stop()` stops claiming and waits for sends in flight. The 15 second deadline and its tests are M3.
- Log lines carry `messageId`, `deliveryId`, `endpointId` and `tenantId`.

### 4.9 Library
```ts
const sendhook = new Sendhook({ databaseUrl, encryptionKeys, project: "default" });
await sendhook.migrate();
await sendhook.send({ tenantId: "cus_123", eventType: "invoice.paid", payload });
await sendhook.send({ … }, { tx: fromDrizzle(tx) });
const worker = sendhook.startWorker();
await worker.stop();
await sendhook.close();
```
- Also `tenants`, `endpoints` and `eventTypes`, which call the milestone 1 services.
- The public types are written by hand, with the compile-time check against the contract types (ADR 0018).
- Options are parsed with the same Zod schemas as the env vars.
- The helpers take the caller's transaction by shape and import none of those libraries.
- `portal` arrives in M5. The package stays `private` until its build exists (M6).

### 4.10 Config and CLI
- New variables: `SENDHOOK_DATABASE_DIRECT_URL` and `SENDHOOK_WORKER_CONCURRENCY`. `SENDHOOK_ROLE` accepts `worker`, and `all` now means API plus worker.
- `sendhook worker` runs the worker as its own process. It needs the encryption keys, so it loads more than `DATABASE_URL`.
- A root script, `pnpm mock-receiver`.

---

## 5. Tests

**Unit (`packages/core`), table-driven**
1. Signing matches the Standard Webhooks test vectors.
2. Payload serialization keeps `9007199254740993`, `1.0`, `1e2` and `-0`; refuses a `BigInt`, a cycle and a top-level `undefined`. A fast-check property: parsing the serialized text gives back the value.
3. The built body parses to `{type, timestamp, data}` and contains the payload text unchanged.
4. The outcome table, one row per case.

**Integration (real Postgres, the real mock receiver over HTTP)**
5. An event creates one delivery for each matching active endpoint of **its own tenant** and none for another tenant's, a paused one, or one that filters on a different type.
6. A tenant with no endpoints: 202, a message, no deliveries. An unknown tenant is created.
7. A body over the limit is 413. A bad event type name is 400.
8. Queue suite: two claimers never get the same delivery; an expired lease is claimed again; a delivery that isn't due isn't claimed; a new delivery wakes a waiting worker.
9. End to end: the receiver gets the request, and its signature verifies with the official Standard Webhooks library. The delivery is `succeeded` with one attempt.
10. **Guarantee 3:** with two tenants and two receivers, each receiver gets only its own tenant's event.
11. A large integer in the payload arrives at the receiver unchanged.
12. A 500 records an attempt with the status and a body cut to 4 KB. A receiver that hangs records a `timeout`. A redirect isn't followed.
13. SSRF: a name that resolves to a private address is never contacted, and the address checked is the one connected to (DNS rebinding).
14. A message or delivery from another project is a 404, attempts included.
15. `send(…, { tx })`: committed means delivered, rolled back means no message and no delivery. Run for a `pg` client, Drizzle, Kysely and postgres.js.
16. `sendhook worker` starts and delivers one event.
17. The OpenAPI snapshot, updated on purpose.

Failure tests assert the attempt row, which stays true in M3, and not only the delivery's final status.

---

## 6. Steps

**How each step runs.** The author asked for subagents to do the coding, with Opus as the advisor.
1. Opus writes the step's brief: the design, the files, the tests to write first.
2. A Sonnet subagent implements it, tests first. Haiku takes mechanical work: config edits, gathering facts, running checks.
3. Opus writes the security-critical parts itself or reviews them line by line: signing, payload serialization, the SSRF lookup, the claim statement and tenant scoping in ingest.
4. Opus reviews the whole diff, runs `pnpm check` and the integration tests, and injects two or three real bugs to prove the tests catch them.
5. The step's notes go into this file, `docs/state.md` is updated, and the author approves the commit.

| # | Step | Built by | Verify | Commit |
| --- | --- | --- | --- | --- |
| 0 | ✅ **Done 2026-12-06.** **Decisions.** ADRs 0013 to 0018 accepted, spec and `CLAUDE.md` updated, this plan | Opus | read-through | `docs: accept the milestone 2 decisions and add its plan` |
| 1 | ✅ **Done 2026-12-06** (notes in §9). **Schema.** Migration `0002` (§4.2); the schema files; `db:check` | Sonnet; Opus reads the SQL | `pnpm test:integration` | `feat(db): payload as text and a project on deliveries` |
| 2 | ✅ **Done 2026-12-06** (notes in §9). **Core.** Signing, payload, body, outcome table, error codes; `isolatedDeclarations` in core; tests 1 to 4 | Sonnet, from Opus's function signatures; Opus reviews line by line | `pnpm check` | `feat(core): signing, payload serialization and delivery outcomes` |
| 3 | ✅ **Done 2026-12-08** (notes in §9). **Test kit.** The mock receiver and `waitFor` in `packages/testing`; `apps/mock-receiver`; `pnpm mock-receiver` | Sonnet | a smoke test of the receiver | `test: mock receiver and waitFor` |
| 4 | ✅ **Done 2026-12-08** (notes in §9). **Ingest.** `SqlExecutor`, the ingest statements, the events service, the contracts for the three routes | Sonnet; Opus designs and reviews the scoping | covered by step 5 | `feat(sendhook): transactional event ingest` |
| 5 | ✅ **Done 2026-12-09** (notes in §9). **API.** The three routes, the raw-body handling, the OpenAPI snapshot; tests 5 to 7, 14 and 17 | Sonnet | `pnpm test` | `feat(server): events and delivery routes` |
| 6 | ✅ **Done 2026-12-09** (notes in §9). **Queue.** `packages/queue`, `PostgresQueue`, LISTEN/NOTIFY; test 8. The two config variables moved to step 8 | Sonnet; Opus writes the claim statement | `pnpm test:integration` | `feat(queue): Postgres queue with leases` |
| 7 | ✅ **Done 2026-12-09** (notes in §9). **Sender.** The undici agent and the SSRF lookup; tests 12 and 13 | Opus writes the lookup; Sonnet the rest | `pnpm test:integration` | `feat(sendhook): SSRF-safe sender` |
| 8 | ✅ **Done 2026-12-09** (notes in §9). **Worker.** The loop, the engine operations in `packages/db`, the `worker` role, the two config variables (from step 6); tests 9 to 11 | Sonnet; Opus reviews the record step | `pnpm test` | `feat(sendhook): delivery worker` |
| 9 | ✅ **Done 2026-12-10** (notes in §9). **Library.** The `Sendhook` class, the public types and their check, the three helpers, `kysely` and `postgres` as dev dependencies; test 15 | Sonnet | `pnpm test` | `feat(sendhook): library entry point and transaction helpers` |
| 10 | **CLI and docs.** `sendhook worker`; test 16; spec, `CLAUDE.md` (D5, D6, the layout, the commands) and `docs/state.md` | Sonnet for the CLI; Haiku for the doc sync; Opus reviews | `pnpm check` and `pnpm test` | `feat(cli): worker command` and `docs: record milestone 2` |
| 11 | **Final check.** A fresh clone, the full suite, the demo from "Done when", a last round of injected bugs | Opus | everything in "Done when" | none |

Steps 3 and 6 don't depend on steps 4 and 5, so their subagents can run at the same time as those, as long as no two touch the same files.

---

## 7. Risks and fallbacks

| Risk | Fallback |
| --- | --- |
| JSON source access (ADR 0013) is missing on Node 22, which isn't installed here | It works on Node 24 and 26. If the M6 Node 22 job shows it missing, detect it at startup and either raise the minimum Node version or document that REST payloads round integers above 2^53 there. The author decides. |
| undici's `lookup` hook doesn't give enough control to pin the address | Step 7 starts with a 30-minute spike. The fallback is to resolve and check first, then connect to the IP with the hostname set for TLS, which ADR 0005 already describes. |
| The rebinding test needs a public address that is safe to connect to in CI | Make the address check a parameter of the lookup in tests, so "public" can mean a second loopback address. Decide in step 7. |
| A helper can't build a query for Kysely or postgres.js without importing the library | Have that helper take the library's own `sql` function from the caller. The published package still imports nothing. |
| LISTEN breaks behind a transaction-mode pooler | Already designed for: without `SENDHOOK_DATABASE_DIRECT_URL` the worker only polls. |
| A foreign driver encodes a parameter in a way we didn't expect | The ingest statements bind only strings (ADR 0017), and test 15 runs every helper against real Postgres. |

---

## 8. What changes in the docs

- **`CLAUDE.md`:** the engine operations (D5), the dependency direction (D6), `isolatedDeclarations` in core, the `mock-receiver` script, the repo layout for `packages/queue` and `apps/mock-receiver`. Each lands with its step.
- **`docs/spec.md`:** §6 (the routes as built), §8 (D2, D7, D8 and the option names), §10 (the two variables and the `worker` role), §13 (the layout).
- **`docs/state.md`:** after every step.

---

## 9. Step notes

### Step 1 notes (2026-12-06)

A Sonnet subagent built this from Opus's brief. Opus read the diff and the SQL, ran the checks, and did the bug round.

**What changed**

- `messages.payload` is now `text`: the exact JSON text a webhook delivers as `data` (ADR 0013).
- `deliveries` has `project_id` (not null). The new foreign key `deliveries_tenant_fk` ties `(project_id, tenant_id)` to `tenants (project_id, id)`, so a delivery can't claim a project its tenant isn't in (ADR 0016).
- Migration `0002_payload_text_delivery_project` holds three statements, all written by drizzle-kit. Only its header comment is hand-written.
- No index on `project_id` yet. ADR 0016 adds `(project_id, id)` with the first project-wide list.

**Things worth knowing**

- **No backfill.** `project_id` is added as `NOT NULL` with no default. That works because no code has ever inserted a delivery; the first that does arrives in step 4.
- **Old payloads survive.** Checked by hand on Postgres 18.7: migrations `0000` and `0001`, one message with a `jsonb` payload, then `0002`. The column became `text` and the row kept its JSON the way Postgres prints `jsonb` (`{"a": 1.0, "b": 1, "s": "é", "big": 12345678901234567890}`: keys reordered, spaces added, the 20-digit integer intact). This isn't kept as a test, because no released version could have written a message.
- **The new key has to cascade.** With `ON DELETE RESTRICT` instead, deleting a tenant fails, even though the message and endpoint keys remove the same deliveries. The bug round showed this.

**Tests**

- One new test in `packages/db/src/schema.int.test.ts`: `refuses a delivery whose project doesn't match its tenant's project`. It failed before the schema change ("Expected the promise to reject") and passes after.
- The test helper `createMessage` now writes the payload as a JSON string, and the two delivery inserts pass `projectId`.

**Bug round** (each bug put into the migration, the tests run, then the files restored and compared with a backup)

| Injected bug | Caught by |
| --- | --- |
| The migration doesn't add the new foreign key | The new test |
| The new foreign key restricts instead of cascading | `deletes a tenant's endpoints, messages, deliveries and attempts with it, and nothing else` |
| The migration file is edited without re-embedding it | `pnpm db:check` |
| `payload` is left as `jsonb` | **Nothing in this step** |

The last row is a known gap, left open on purpose. No code reads or writes a payload yet apart from the test helper, and a database-level test for it would assert the same thing that tests 9 and 11 (the end-to-end signature and large-integer tests) assert later. **To do in the step that lands those tests: repeat this injection and confirm they fail.**

**One line outside `packages/db`**

- `packages/cli/src/cli.int.test.ts` expected `Applied 2 migrations`. With a third migration, `sendhook init` prints `Applied 3 migrations: …`, so that test failed.
- It now matches `/Applied \d+ migrations/`, so the next migration doesn't break it again. The author chose the pattern over changing 2 to 3.
- The brief had limited the subagent to `packages/db`, and the session's permission check refused its edit of that file. Opus made the edit after the author's OK. Lesson for later briefs: search for files outside the package that the change breaks, and name them.

**Checks**

- `pnpm check`: passes (160 unit tests). `pnpm db:check`: passes. `pnpm knip`: clean.
- `pnpm test:integration`: 85 passed (84 before this step, plus the new test).
- No changeset: `packages/db` is internal. No spec change: spec §4 already described both columns.

### Step 2 notes (2026-12-06)

A Sonnet subagent built this from Opus's function signatures. Opus read every line, tidied a few things, ran the checks and did the bug round.

**What `packages/core` gained**

| File | What it does |
| --- | --- |
| `signing.ts` | `signWebhook({ id, body, secret, now? })` returns the three Standard Webhooks headers. One function returns all three, so the timestamp that is signed and the one that is sent can't differ. |
| `tokens.ts` | `endpointSecretKey` (internal) reads the key out of a `whsec_` secret. It refuses a secret with no prefix, with base64 that doesn't round-trip, or with a key under 24 bytes. |
| `json-source.ts` (internal) | `parseJsonKeepingNumbers` parses JSON but keeps each number as the text it was written as. |
| `payload.ts` | `serializePayload` (library path), `serializeRequestPayload` (REST path) and `buildWebhookBody`. |
| `delivery-outcome.ts` | `nextDeliveryStatus(result, attemptsLeft)`: the outcome table of spec §8. |
| `domain.ts` | The five attempt error codes. |
| `errors.ts` | `validationFailed` takes an optional `cause`. |

**Choices made here**

- **`attemptsLeft`, not an attempt number and a maximum.** A replay keeps counting attempt numbers (spec §8), so comparing the number with a fixed maximum would kill a replayed delivery on its first failure. The caller says how many tries are left; M3 decides how a replay refills that.
- **The function returns only a status.** Waiting between tries, 429's `Retry-After` and disabling an endpoint on 410 are M3.
- **One secret per signature.** Spec §7's two signatures during a rotation need a second stored secret, and the schema has one.
- **The body's `timestamp` has milliseconds** (`Date.toISOString()`), like the Standard Webhooks example. The spec's example showed whole seconds and now shows milliseconds. `webhook-timestamp` is the time of each try, so it and the signature change between retries while the body doesn't.
- **A malformed stored secret is `internal_error`.** Only `generateEndpointSecret` writes secrets, so a bad one is corrupt data, and signing with a short key would make signatures forgeable.
- **No JSON source access means `internal_error`.** Failing loudly is better than quietly rounding a customer's number.
- **The library path follows `JSON.stringify`'s rules** (ADR 0013): `NaN` and `Infinity` become `null`, a `Date` becomes its ISO string, and `undefined` members are dropped. Only a value that can't be written at all is refused.

**The signing test vector**

- The official JavaScript library's test file only signs and verifies its own output, and the spec's example doesn't state its secret (both read on 2026-12-06). So there is no official fixed vector to copy.
- The unit test uses one known-answer vector. Its secret is the one the official library's tests use, and Opus computed the expected signature separately with `node:crypto` before writing the brief.
- Test 9 (a later step) verifies our signatures with the official library itself. Spec §7 now says this.

**Isolated declarations in core (ADR 0018): the five fixes**

- `errors.ts`: `errorCodes` lost `satisfies Record<string, number>`. `SendhookError.status` is typed `number` and is assigned from that object, so a wrong value still fails to compile.
- `validation.ts`: the three exported patterns are annotated `RegExp`.
- `redacted.ts`: the `util.inspect` guard is now added with `Object.defineProperty` in a static block of the class. A normal `[inspectSymbol]() {}` method fails with TS9038 even when the constant is typed `unique symbol` (probed). `Redacted` had no test, so `redacted.test.ts` was added and passed **before** the change.

**Tests:** 64 new unit tests (160 → 224): signing 7, payload 19, outcome table 34, `Redacted` 4.

**Bug round** (each bug put in, the tests run, then `packages/core/src` compared with a backup)

| Injected bug | Caught by |
| --- | --- |
| The timestamp is signed in milliseconds | The vector test and the rounding test |
| Numbers are parsed as plain numbers | Five table rows and the number property |
| The body builder re-parses the payload | The exact-body test |
| A 410 is retried like any other status | Two table rows |
| `Redacted` loses its `util.inspect` guard | `redacted.test.ts` |
| A secret with a stray character is accepted | **Nothing at first.** Node's decoder skips the character, and the only bad-base64 row was also too short. Added the row `has a stray character after a valid key`, then confirmed it fails with the bug in place. |

**What Opus changed in review**

- The outcome test states both expected statuses for each group. Before, it recomputed the retry rule, which repeats the code under test.
- The `Redacted` guard moved from a statement after the class into a static block, so the class's behaviour is all in its body.
- Import order, two over-long comments, and the note about `satisfies` moved into the doc block.

**Worth knowing**

- The subagent wrote the tests first but didn't run them before the code existed. The bug round is the evidence that they can fail.
- `catchError` is now copied in three core test files. Step 3 (the test kit) should give it one home.

**Docs:** spec §7 (timestamps, the test sentence) and §8 (the error codes); `CLAUDE.md` (isolated declarations in core).

**Checks:** `pnpm check` passes (224 unit tests). `pnpm knip` is clean. `pnpm test:integration` passes (85).

### Step 3 notes (2026-12-08)

A Sonnet subagent built this from Opus's brief. Opus reviewed it, rewrote how the receiver handles a request, ran the checks and did the bug round.

**What was added**

| Where | What |
| --- | --- |
| `@sendhook/testing/mock-receiver` | `startMockReceiver({ port?, onRequest? })` gives `{ url, requests, respondWith, close }`. It listens on `127.0.0.1` only, records a request once its whole body has arrived, and answers with the status, headers and body set by `respondWith`, or never answers (`"hang"`). `close()` drops open connections and is safe to call twice. |
| `@sendhook/testing` | `waitFor(assertion, timeoutMs = 5000)`. It retries the assertion until it stops throwing. On a timeout it throws the last error, so a failed test shows what was really there. |
| `@sendhook/testing/errors` | `catchError` and `rejectionOf`. They replace seven private copies: five `catchError` (four in core's tests, one in config's) and two `rejectionOf` (db's tests). Core and config gained `@sendhook/testing` as a dev dependency. |
| `apps/mock-receiver` | About 20 lines: read `--port` (default 4000), start the receiver, print each request. Run it with `pnpm mock-receiver`. |

**Choices made here**

- **`waitFor` is a thin layer over Vitest's own `vi.waitFor`.** We wrote no polling loop. The layer exists for one reason: a repo-wide default of 5 seconds (Vitest's is 1), because a delivery passes through the database and a worker.
- **Three entry points, each for a reason.** `errors` has no imports, so core's tests can use it without pulling `pg` into a package that compiles with isolated declarations. `mock-receiver` imports only `node:` modules, so the demo app runs it outside a test run. The main entry keeps the Postgres harness and `waitFor`.
- **The receiver is small on purpose.** Spec §13 describes failure rates and latency too. M2's tests need a status, a body and a hang; M3's retry tests add the rest when a test needs it.
- **The receiver's test runs in the `unit` project.** It needs no Docker, so it runs in `pnpm check`.
- **Only a failed body read is handled** (the client went away). Anything else, such as an invalid status or a throwing `onRequest`, surfaces as an unhandled rejection and fails the run with the real error. The first version caught everything and dropped the connection, which would have hidden a test's own mistake.
- **The receiver binds `127.0.0.1` only**, never all interfaces. The demo in "Done when" now uses `http://127.0.0.1:4000/hooks`, because `localhost` can resolve to `::1` first.
- **No tests for `waitFor`, `catchError` or `rejectionOf` themselves.** They would test Vitest and `try`/`catch`. `waitFor` has its first real use in the receiver's hang test.

**Tests:** 3 new unit tests (224 → 227): the receiver records a request exactly, answers as told, and hangs then drops the request on close.

**Bug round**

| Injected bug | Caught by |
| --- | --- |
| The recorded body is re-serialized | The record test (and the other two, through the unhandled rejection) |
| Configured headers aren't sent | The answer test |
| A hanging receiver answers anyway | The hang test |
| `close()` leaves open connections alone | The hang test, which times out |

**Checked by hand**

- A raw socket that sends half a body and disconnects: the receiver stays up, records nothing for it and answers the next request.
- `pnpm mock-receiver --port 4123` printed a `curl` request's method, path, headers and body.

**Worth knowing**

- The subagent ran the receiver test before the code existed and saw it fail on the missing module.
- Docker was off while the subagent worked, so it couldn't run the db tests it had edited. Opus started OrbStack and ran the whole integration suite.
- `pnpm install` added workspace links only: the new app, and the link from core and config to the test kit.

**Docs:** `CLAUDE.md` gained the `pnpm mock-receiver` command, the two layout lines and the `waitFor` sentence. Its "Current milestone" line also changed from 1 to 2; that wasn't in this plan's list, and the author was told.

**Checks:** `pnpm check` passes (227 unit tests). `pnpm knip` is clean. `pnpm test:integration` passes (85).

### Step 4 notes (2026-12-08)

Opus wrote the two parts that carry the guarantees: the transaction helper and the ingest statements. A Sonnet subagent built the rest from Opus's brief: the contracts, the two read queries, the two services and the wiring. Opus read every line, ran the checks and did the bug round.

**What was added**

| Where | What |
| --- | --- |
| `packages/core` | `SqlExecutor`, the interface from spec §5. Two error codes, `message_not_found` and `delivery_not_found` (both 404). The two sentences a client is told when a tenant ID or an event type is malformed, so the API schema and the service use the same words. |
| `packages/db` | `inTransaction(db, work)`. `ingest.ts`, the statements that store an event. Two new parts of the project scope: `forProject(…).messages` (`ingest`, `find`) and `forProject(…).deliveries` (`find`). |
| `packages/sendhook` | `services.events` (`send`, `get`) and `services.deliveries` (`get`). `createServices` now takes `maxPayloadBytes`. |
| `packages/contracts` | `events.ts` and `deliveries.ts`: the request and response shapes for the three routes of step 5. |

**How an event is stored**

One transaction, five statements, all filtered on the caller's project:

1. Find the tenant by the operator's ID. If there is none, create it.
2. Pick that tenant's endpoints that are `active` and subscribed to this event type (an empty filter means every type).
3. Insert the message.
4. Insert one `pending` delivery per picked endpoint.
5. If a delivery was created, `pg_notify` the workers. Postgres sends it on commit.

`send()` runs these through a `SqlExecutor`. With `{ tx }` that is the caller's transaction. Without it, `inTransaction` opens one and passes its connection. There is one copy of the SQL.

**Choices made here**

- **The tenant is looked up first and inserted only when missing.** The plan said "upsert". One upsert per event would rewrite the tenant row every time, and a tenant's events would wait for one another on that row's lock. The bug round confirmed it: with an upsert on every event, three probe tests failed.
- **The tenant and the picked endpoints are locked `FOR KEY SHARE`.** Without it, deleting a tenant or an endpoint while an event for it is being stored makes the insert fail on a foreign key, and the caller gets a 500. With it, the delete waits. It is the lock a foreign-key check takes anyway, so it blocks neither other sends nor a pause.
- **Deliveries are inserted 1,000 at a time.** A row binds five values and a statement can bind 65,535, so one INSERT would fail for a tenant with about 13,000 endpoints.
- **The message, delivery and new-tenant IDs are made inside the ingest**, not in the service as in milestone 1. Only the ingest knows how many deliveries there are.
- **Every bound value is a string, and every row read back has one column, `id`** (ADR 0017). The probe printed each statement's values and checked their types. A driver that renames columns can't rename `id`.
- **The executor's result is parsed with Zod.** A wrong shape is `internal_error`: it means a broken adapter, not a bad request.
- **`sqlBuilder` is a Drizzle handle with no connection** (`drizzle.mock`). It builds statements and can't run any.
- **`Database` now includes `$client`**, the pool, so `inTransaction` can take a connection without the services holding a second handle.
- **A failed ROLLBACK destroys the connection.** Postgres then aborts the transaction, and the error that caused the rollback is the one reported.
- **`SqlExecutor` lives in `core`.** The public package may expose `core`'s types (ADR 0018), so it needs no second copy.
- **The service checks the two formats again.** The REST schema already did, but `send` is also the library's entry point, and it is the call that creates tenants.
- **The payload limit is measured in bytes of the stored text.** Over the limit is 413 `payload_too_large`, with `details.maxBytes`.

**Contract choices** (nothing is released, so each is still cheap to change)

- The paths will be `/v1/events/:messageId` and `/v1/deliveries/:deliveryId`, like `:endpointId` today.
- **An event read doesn't return the payload.** See the first open question below.
- An event read gives `id`, `tenantId`, `eventType`, `createdAt` and, per delivery, `id`, `endpointId`, `status` and `attemptCount`.
- A delivery read gives `id`, `messageId`, `endpointId`, `tenantId`, `status`, `attemptCount`, `lastAttemptAt`, `createdAt` and its attempts, oldest first. An attempt gives `id`, `attemptNo`, `startedAt`, `durationMs`, `responseStatus`, `responseBody`, `errorCode` and `errorMessage`.
- Never returned: the lease columns, and an attempt's request and response headers. M3 and M4 add fields when a screen needs them.
- `errorCode` is a string, not an enum. During a rolling deploy an older server must be able to return a code a newer worker wrote.
- A delivery and its attempts are read in one statement, so the project filter is in the statement that reads the attempts (ADR 0016).

**Tests: none in this commit.** The plan has step 5 cover this step through the REST API. To check the code now, Opus wrote a throwaway file of 12 tests that call the services against real Postgres, ran it, and deleted it. It passed three times in a row.

| The probe checked | |
| --- | --- |
| Fan-out | Only the tenant's own active, subscribed endpoints get a delivery. Not a paused one, not one for another type, not another tenant's, not the same tenant ID in another project. |
| Stored exactly | The payload text is stored unchanged (`9007199254740993`, `1.0`, `1e2`). |
| Unknown tenant | Created once. A second event doesn't touch the tenant row. |
| `{ tx }` | Rollback stores nothing. Before commit nothing is visible. After commit everything is. |
| `inTransaction` | 25 failing runs leave no row and return every connection. A failing statement surfaces its own error. |
| Input | Bad formats are 400 with both paths. Over the limit is 413; exactly the limit passes; multi-byte text is counted in bytes. |
| A broken executor | Wrong column, wrong ID prefix, no `rows`, or nothing at all: `internal_error`. |
| Reads | Another project gets 404 for the message and for the delivery. Attempts come back in order, without headers. |
| Notify | One notification when a delivery was created, none otherwise. |
| Races | 20 first events for one new tenant make one tenant. Deleting a tenant and two endpoints during 30 sends fails no send (5 rounds). |
| Large fan-out | 2,001 endpoints get 2,001 deliveries. |

**Bug round** (each bug put in, the probe run, the file restored and compared with a backup)

| Injected bug | Caught by |
| --- | --- |
| Endpoints not filtered by tenant | Ten tests. The database refuses the cross-tenant delivery first. |
| Tenant looked up without the project | **Nothing at first.** See below. |
| Paused endpoints get deliveries | Fan-out |
| The event-type filter is ignored | Fan-out |
| No `FOR KEY SHARE` | Races (deletes during sends) |
| Notify with no deliveries | Notify |
| The batch loop skips a row | Large fan-out |
| A failed transaction is committed | `inTransaction` |
| The connection is never released | Seven tests |
| The payload is measured in characters | Input |
| The message read has no project filter | Reads |
| The delivery read has no project filter | Reads |
| The payload is re-serialized | Stored exactly |
| The tenant is upserted on every event | Unknown tenant, and both race tests |

**The bug that got through.** With the project filter taken off the tenant lookup, all 11 tests still passed. Both projects had a tenant `cus_fan`, and Postgres happened to return the caller's own row first. A twelfth test fixed it: project A sends an event for a tenant ID that exists **only** in project B. With the bug, the lookup finds B's tenant and the database refuses the message (`messages_tenant_fk`). Without it, A gets its own new tenant and B's endpoint gets nothing.

**Carry into step 5**

- Test 5 must include that case: a tenant ID that exists only in another project.
- Repeat this bug round against the real tests.
- Four probe cases aren't in the plan's test list: the two races, the large fan-out and the broken executor. Opus recommends keeping them as real tests. The author decides.
- The probe file is `/private/tmp/claude-501/s/191337389692/scratchpad/ingest.probe.int.test.ts`. It is outside the repo and can disappear.

**Open questions for the author**

1. **Should `GET /v1/events/:messageId` return the payload?** `CLAUDE.md` lists full payloads among the things never returned. ADR 0013 expects reads that show one. Until that is settled, it isn't returned.
2. **There is no cap on endpoints per tenant.** Fan-out, an event read and the delivery insert all grow with it. A cap would bound all three.
3. **`pg_notify` at commit.** Postgres takes one cluster-wide lock while it commits a transaction that called NOTIFY, so those commits run one at a time. Spec §8 chose NOTIFY; M6's k6 run should measure it.

**Worth knowing**

- The OpenAPI snapshot changed: the two new error codes, and the `Health` block moved further down. Components are listed in the order the contract files load, and `events.ts` now loads `tenants.ts` earlier. The subagent stopped and reported the extra change instead of accepting it; Opus read the diff and accepted it.
- No statement in ingest uses `LIMIT`, because Drizzle binds its number as a value.

**Docs:** spec §8, step 1 (the order inside the transaction, the lock, when the notification is sent).

**Checks:** `pnpm check` passes (227 unit tests). `pnpm knip` is clean. `pnpm db:check` passes. `pnpm test:integration` passes (85).

### Step 5 notes (2026-12-09)

Opus wrote the brief and the one part that touches a security rule, the raw-body parser. A Sonnet subagent wrote the tests first, saw all 11 fail on the missing routes, then wrote the routes. Opus read every line, tidied four things in the tests, ran the checks and did the bug round.

**What was added**

| Where | What |
| --- | --- |
| `apps/server/src/http/raw-json-body.ts` | `keepRawJsonBody(app)`: for the routes of one plugin, a JSON parser that keeps the body text in `request.rawBody` and then runs Fastify's own parser. `requireRawBody(request)`. |
| `apps/server/src/http/routes/v1/events.routes.ts` | `POST /v1/events` (202 `{messageId}`) and `GET /v1/events/:messageId`. |
| `apps/server/src/http/routes/v1/deliveries.routes.ts` | `GET /v1/deliveries/:deliveryId`. |
| Tests | `events.routes.int.test.ts` (9), `deliveries.routes.int.test.ts` (2), the body cases in `errors.int.test.ts` now run on both `/v1/tenants` and `/v1/events` (plus a `constructor.prototype` case), the isolation test covers the two new routes, and `packages/db/src/transaction.int.test.ts` (1). |

**How the payload keeps its numbers**

Fastify reads the body as text. The events plugin's parser keeps a copy of that text, then hands it to Fastify's default JSON parser, the same one every other route uses. The route passes the kept text to `serializeRequestPayload`, which takes the `payload` member with every number spelled as sent (ADR 0013). The parsed body is only validated; nothing stored comes from it.

**Choices made here**

- **The parser is scoped to the events plugin.** A Fastify plugin registered without `fastify-plugin` gets its own copy of the parsers, so the other routes keep the default parser untouched.
- **Fastify's own parser still runs,** with `__proto__` and `constructor.prototype` set to `"error"`, the default `CLAUDE.md` requires. A parser added without a `bodyLimit` inherits the server's, so the 413 is unchanged.
- **A leading byte order mark is dropped from the kept text.** Fastify's parser skips one, so without this, a body every other route accepts would fail the second parse.
- **The event read returns no payload** (the author's decision, 2026-12-09). Full payloads are among what the API doesn't return (`CLAUDE.md`); ADR 0013's question of how a read shows one waits until a screen needs it (M4).
- **The broken-executor probe case moves to step 9.** It can only be driven through `send(…, { tx })`, the library path, which test 15 covers there. The other three probe cases the author kept are in this step: twenty first events for one new tenant, deletes during sends, and 2,001 endpoints.
- **Attempt rows are inserted directly in two tests,** because nothing writes them before the worker (step 8).
- **`transaction.int.test.ts` tests `inTransaction` directly.** The bug round showed that nothing reachable through the API makes ingest fail halfway, so committing instead of rolling back was caught by no route test. Its database setup repeats the one in `schema.int.test.ts` and `build-test-app.ts`.

**Bug round** (each bug put in, the tests run, the file restored and compared with a backup)

| Injected bug | Caught by |
| --- | --- |
| Endpoints not filtered by tenant | Five tests |
| Tenant looked up without the project | The unknown-tenant test (a tenant ID that exists only in another project) |
| Paused endpoints get deliveries | Fan-out |
| The event-type filter is ignored | Fan-out |
| No `FOR KEY SHARE` | Deletes during sends |
| Notify with no deliveries | **Nothing.** No route shows a notification. Step 6's queue tests should; repeat it there. |
| The batch loop skips a row | 2,001 endpoints |
| A failed transaction is committed | **Nothing at first.** Caught once `transaction.int.test.ts` was added. |
| The connection is never released | Four tests |
| The payload is measured in characters | **Nothing.** The body limit counts the whole body in bytes and always answers first, so REST can't reach the service's check. Step 9 must cover it through the library. |
| The message read has no project filter | Isolation |
| The delivery read has no project filter | Isolation |
| The payload is re-serialized from the parsed body | Both stored-payload tests |
| The tenant is upserted on every event | Twenty first events, and deletes during sends |
| The raw body is parsed with `JSON.parse` | Malformed, empty, `__proto__`, `constructor.prototype` and BOM cases |
| The raw-body parser gets its own 64 MB limit | **Nothing at first:** the service's payload check answered the same 413. Caught once the oversized body became a small payload padded with spaces. |
| The kept text keeps its BOM | The BOM test |
| The delivery read joins every attempt | Three tests |

**Carry into later steps**

- Step 6: repeat "notify with no deliveries".
- Step 9: the broken-executor case (wrong column, wrong ID prefix, no `rows`, nothing at all: `internal_error`), and "the payload is measured in characters" (a multi-byte payload just over the limit is 413; exactly the limit passes).

**Worth knowing**

- The OpenAPI snapshot grew by 479 lines and nothing else moved: three paths and the components `SentEvent`, `Event`, `EventDelivery`, `Delivery` and `Attempt`.
- The race test (5 rounds) takes about 90 ms and the 2,001-endpoint test about 400 ms.

**Docs:** spec §6 (identifiers in paths, the stored payload, `idempotencyKey` arriving in M3, no payload in the event read).

**Checks:** `pnpm check` passes (227 unit tests). `pnpm knip` is clean. `pnpm db:check` passes. `pnpm test:integration` passes (104). The step's test files passed three runs in a row.

### Step 6 notes (2026-12-09)

Opus wrote the brief, the claim statement and `createClient`. A Sonnet subagent wrote the tests first, saw them fail on the missing package, then wrote the queue. Opus read every line, made four small fixes, added two tests after the bug round, ran the checks and updated the docs.

**What was added**

| Where | What |
| --- | --- |
| `packages/db/src/engine.ts` (`@sendhook/db/engine`) | The engine operations module (D5): `claimDeliveries`, the `Claim` type and `deliveriesChannel`, which ingest now imports. |
| `packages/db/src/client.ts` | `createClient`: one connection outside the pool, with the pool's timeouts and TCP keepalive, for LISTEN. |
| `packages/db/src/testing.ts` (`@sendhook/db/testing`) | `migratedTemplate`, the test database template that three test files each had a copy of. |
| `packages/queue` | `Queue` (`claim`, `waitForWork`, `close`) and `createPostgresQueue`. |
| Tests | `packages/queue/src/queue.int.test.ts`: seven in a suite the Redis backend will join (M7), and four for PostgresQueue only. |

**Choices made here**

- **The claim picks its rows in a `MATERIALIZED` CTE,** not `WHERE id IN (subquery)` as the spec's draft had it. The planner may run an `IN` subquery more than once, and with `SKIP LOCKED` a later run can pick other rows, so more than `max` could be leased. A materialized CTE runs once.
- **The lease is a fixed 60 seconds in the SQL,** not an option: tests move `locked_until` back instead of waiting for it, so nothing needs a shorter lease.
- **The interface is `claim`, `waitForWork` and `close`.** The spec's `enqueue`, `ack` and `schedule` would do nothing for Postgres (the row is the queue entry, and the worker's fenced write of the result moves it on), so they arrive with the Redis backend. `waitForWork` is new: how a worker waits is backend-specific (Postgres: a notification or a timer; Redis: a blocking read).
- **A notification that arrives during a claim isn't lost.** It sets a flag that makes the next wait return at once; a claim clears the flag before it starts.
- **The listen connection opens at startup, and startup fails if it can't.** If it drops later, the queue reports it through `onError`, polls meanwhile, and opens it again on the next wait, with no timers of its own. Opening it again counts as a wake-up, because notifications may have been missed.
- **D5 and D6 both landed in `CLAUDE.md` now,** not D5 in step 8: the claim is already unscoped data access, so the rule had to name it in this step.
- **The two config variables moved to step 8** (the author's decision, 2026-12-09). Spec §10 accepts a variable only once code reads it, and nothing reads them before the `worker` role exists. The queue takes them as options: `listen.url` and the worker's `max`.

**Bug round** (each bug put in, the queue tests run, the file restored and compared with its copy)

| Injected bug | Caught by |
| --- | --- |
| Rows picked without any lock | Two workers at once |
| `FOR UPDATE` without `SKIP LOCKED` | **Nothing, as expected.** Workers then wait for each other's rows instead of skipping them; Postgres still re-checks the lease, so no delivery is leased twice. Only speed suffers. |
| Status not checked | Three tests |
| Due time not checked | Not-due-or-not-pending |
| Lease not checked | Two workers at once, and the lease test |
| No `ORDER BY` | **Nothing.** The scan uses `deliveries_due_idx`, which returns rows in due order anyway. The `ORDER BY` is what guarantees it. |
| One more than `max` | Two workers at once, and oldest-first |
| The old lock token kept on a new lease | The lease test |
| The lease already expired when taken | Two workers at once, and the lease test |
| Notify with no deliveries (carried over from step 5) | The notification test |
| No notification at all | Three tests |
| A claim keeps the wake-up flag | The wake-up test |
| A wait ignores the wake-up flag | The lost-connection test |
| A notification wakes nobody | The wake-up test |
| A lost connection is not forgotten | The lost-connection test |
| The abort listener piles up | **Nothing at first.** Caught once the "no listener left on the signal" test was added. |
| The poll timer is not cleared | **Nothing.** A wait that already ended keeps its timer until it fires (at most 5 s). Harmless, but it can hold a process open that long at shutdown. |
| The poll interval never resets | **Nothing.** Only speed in poll-only mode: up to 5 s instead of 0.5 s after the queue was idle. Testing it would mean measuring time. |
| Not listening at startup | Two tests |
| A failed listen at startup ignored | **Nothing at first.** Caught once the "refuses to start" test was added. |

**Carry into step 8**

- **The record step must clear the lease** (`locked_until`, `locked_by`) in its fenced update. Otherwise a delivery pushed back (D8, and every retry in M3) can't be claimed before its 60-second lease runs out, whatever its `next_attempt_at` says.
- The two variables: `SENDHOOK_DATABASE_DIRECT_URL` becomes `listen.url`, and `SENDHOOK_WORKER_CONCURRENCY` caps the claims in flight.
- The worker passes one `AbortSignal` to every wait, claims as many as it has free slots, waits only after a claim that found fewer than it asked for, and closes the queue on `stop()`.
- During a database outage `onError` fires on every wait (every 0.5 to 5 s). The worker may want to log the first and count the rest.

**Worth knowing**

- `claim` is unscoped, so the queue tests mark every delivery `succeeded` after each test, or the next test would claim them.
- The "two workers" test claims in rounds of 20 concurrent claims until all 40 deliveries are leased, because `SKIP LOCKED` lets one round miss rows another claim is holding.
- The notification test listens on a second, "fence" channel: Postgres delivers notifications in commit order, so once the fence arrives, every notification committed before it has arrived too. That is how the test shows that something did *not* happen without waiting.
- The lost-connection test ends the listen connection with `pg_terminate_backend`.

**Docs:** spec §8 (the `Queue` interface, the claim statement, waking workers, a lost listen connection, "In Redis mode, ack the queue entry"); `CLAUDE.md` (the dependency direction, D6; the engine operations as the third kind of unscoped access, D5).

**Checks:** `pnpm check` passes (227 unit tests). `pnpm knip` is clean. `pnpm db:check` passes. `pnpm test:integration` passes (115). The queue tests passed three runs in a row.

### Step 7 notes (2026-12-09)

Opus wrote the IPv6 allow list, the guarded lookup and the brief. A Sonnet subagent wrote the sender's tests first, saw them fail on the missing module, then wrote the sender and the body helper. Opus read every line, made three small fixes (a doubled full stop in the blocked message, a plain `TypeError` turned into a `SendhookError`, a comment), added two tests during the bug round, ran the checks and updated the docs.

**What was added**

| Where | What |
| --- | --- |
| `packages/core/src/validation.ts` | `isBlockedAddress` now allows IPv6 only in global unicast (ADR 0019), with one `BlockList` per family. |
| `packages/core/src/response-body.ts` | `maxResponseBodyBytes` and `toStoredResponseBody`: the receiver's bytes as they can be stored in `attempts.response_body`. |
| `packages/sendhook/src/engine/guarded-lookup.ts` | The SSRF guard: `createGuardedLookup`, the default resolver, `isBlockedByGuard` and `isBlockedLiteralHost`. |
| `packages/sendhook/src/engine/sender.ts` | `createSender`, whose `send` returns the receiver's answer or an attempt error code and never throws for either. Not exported from the package yet: the worker imports it in step 8. |
| Dependencies | `undici` ^7.30.5 (catalog), a dependency of `sendhook`; `@sendhook/testing` and `vitest` as its dev dependencies. |
| Tests | `sender.int.test.ts`: 15 tests (tests 12 and 13). `response-body.test.ts`: one table of 7 rows. `validation.test.ts`: new IPv6 rows. |

**Choices made here**

- **undici 7, not 8.** undici 8 needs Node 22.19 or later, and the published packages support 22.12 and later. Moving to 8 means raising that minimum, which is the author's call (M6, with the Node matrix).
- **The spike confirmed the plan's design** (§7's first undici risk): `connect.lookup` is called with `all: true`, and the socket connects to exactly the address it returns. ADR 0005's fallback isn't needed.
- **One blocked address refuses the whole name.** A name that resolves to a public and a private address is how rebinding tries its luck, and a real receiver loses nothing.
- **IPv6 is an allow list** (the author's decision, 2026-12-09; ADR 0019). IPv4-mapped and NAT64 addresses are now refused, whatever IPv4 address they carry.
- **The sender checks an IP address written in the URL itself,** because Node never calls the lookup for one. A URL that doesn't parse is refused the same way; it can't happen, since endpoint URLs are checked when they're saved.
- **The rebinding test makes the policy a parameter** (§7's risk table): in that test only `127.0.0.1` counts as public, and the resolver answers `127.0.0.1` first and `10.255.255.1` after. The receiver is reached, and the resolver was called once.
- **`allowPrivateUrls` runs the same code** with a policy that blocks nothing.
- **Attempt error messages are fixed sentences plus the error's code** (`ECONNREFUSED`). They never carry an error's own text, a hostname or an address, because tenants can see them. The blocked message names nothing at all.
- **A guard refusal is recognized by identity** (a `WeakSet` of the errors the guard made), so no text from a resolver or a receiver can pass for one.
- **The body is read until 4 KB have arrived, then the loop stops,** which destroys the connection. That can read up to one chunk (about 64 KB) past the limit before it stops. A shorter body ends on its own and leaves the connection reusable.
- **The lookup uses `callbackify`,** so an exception thrown by the socket's callback can't be caught by a promise chain.

**Bug round** (each bug put in, the sender, range and body tests run, the file restored and compared with its copy): 22 bugs, all caught.

| Injected bug | Caught by |
| --- | --- |
| Only the first resolved address checked | Public and private address |
| Resolved again after the check (rebinding) | Connects to exactly the address it checked |
| No address check | Two SSRF tests |
| IP addresses in the URL not checked, in the lookup helper or in the sender | Three literal-address cases |
| IPv6 brackets kept on a literal host | Two literal-address cases |
| A refusal not marked as the guard's | Two SSRF tests |
| IPv6 allow list dropped | 25 range rows |
| Loopback removed from the IPv4 list | Six tests |
| IPv6 checked against the IPv4 list | 30 range rows |
| No total timeout | Never answers |
| Body read without a limit | **Nothing at first.** Caught once the endless-body test was added. |
| Redirects followed | Doesn't follow a redirect |
| TLS, DNS or timeout errors not recognized | One test each |
| The error's own text in the message | The private-address test, which now checks the whole message |
| The guard on when private URLs are allowed | Twelve tests |
| No connect timeout | **Nothing at first.** Caught once the connect-timeout test was given a 2-second limit (below). |
| Cut before decoding; NUL kept; UTF-16 units counted as bytes | The body table |

**Worth knowing**

- **undici acts on the abort signal only once a connection is up.** A request still connecting waits for the connect to succeed or fail, so the connect timeout alone bounds connecting, address lookup included, and it must stay shorter than the total. The connect-timeout test uses a lookup that never answers; its 2-second limit is the assertion, because without the sender's 3-second setting undici's own 10-second default ends the attempt with the same result.
- The endless-body test uses a bare `node:http` server, because the mock receiver only sends whole bodies.

**Carry into step 8**

- The worker makes one sender (one agent, so connections are reused), passes it `SENDHOOK_ALLOW_PRIVATE_URLS`, and closes it on `stop()`.
- The record step writes the result into the attempt row: status, headers, body, `error_code`, `error_message`. Export `SendResult` from `sender.ts` then.
- Response headers are receiver-controlled and bounded only by undici's 16 KB header limit. Decide there whether to keep them all.

**Docs:** spec §8 (the send step's timeouts and stored body; the SSRF guard's lookup rules, error messages and the IPv6 allow list); ADR 0019.

**Checks:** `pnpm check` passes (237 unit tests). `pnpm knip` is clean. `pnpm db:check` passes. `pnpm test:integration` passes (130). The sender tests passed three runs in a row.

### Step 8 notes (2026-12-09)

Opus wrote the three engine operations (load, push back, record), moved the attempt outcome's type into core, and wrote the brief. A Sonnet subagent wrote the worker, the config, the server roles, the test harness's worker and the tests. Opus read every line, made one change to the worker (a claim outage is logged once), added three tests during the bug round, ran the checks and updated the docs.

**What was added**

| Where | What |
| --- | --- |
| `packages/db/src/engine.ts` | `loadDelivery` (fenced by the lock token), `postponeDelivery` (D8) and `recordAttempt` (D7), next to the claim. |
| `packages/core/src/delivery-outcome.ts` | `AttemptOutcome`: what one try produced, in full. The sender returns it and the record step stores it, so the shape is written once. |
| `packages/sendhook/src/engine/worker.ts` | `startWorker`: the claim loop, one delivery at a time per slot, and `stop()`. It takes an `EngineLogger`, which a pino logger satisfies, so the library needs no logging dependency. |
| `packages/sendhook/src/internals.ts` (`sendhook/internals`) | The second entry point (D10), for this repo's apps. |
| `packages/config` | `SENDHOOK_DATABASE_DIRECT_URL`, `SENDHOOK_WORKER_CONCURRENCY` (1 to 1000, default 20) and the `worker` role. |
| `apps/server/src/main.ts` | `api`, `worker` and `all` (the API and the worker). Shutdown closes the API, then stops the worker, then ends the pool. |
| Tests | `apps/server/src/test/delivery.int.test.ts`: tests 9 to 11, a 500 that ends `dead`, and the paused endpoint (D8). `packages/db/src/engine.int.test.ts`: five tests of the load and record rules. |
| Dependencies | `standardwebhooks` ^1.4.2 (the official library, approved for tests; no dependencies, no install scripts) as a dev dependency of `apps/server`. |

**Choices made here**

- **The spec now follows D7.** It said a worker that lost its lease skips the delivery update. It now counts its attempt as well: otherwise the next worker's attempt takes the same number and its insert fails, losing a record of a request that reached the receiver.
- **The record step releases the lease** (carried over from step 6), so a delivery that is due again can be claimed at once.
- **The record step decides the status itself,** from the outcome and the attempt number it just took under the row lock, with a budget of one attempt (D2). M3 raises the budget and adds the backoff.
- **The load is fenced too.** A worker whose lease passed to another drops the delivery before sending, instead of sending it a second time.
- **Response headers are stored in full.** undici caps them at 16 KB.
- **`startWorker` builds its own queue and sender,** so `main.ts`, the test harness and step 9's library start a worker the same way.
- **The paused-endpoint test sends the event first, then pauses the endpoint, then starts the worker.** Ingest skips a paused endpoint, so that order is the only way to reach D8's path.
- **A claim that fails is logged once,** and again when claiming works; during an outage it would otherwise warn a few times a second.
- **`user-agent` is plain `Sendhook`.** Spec §7 wants the version, which arrives with the build (M6); §7 now says so.

**Bug round** (each bug put in, the delivery and engine tests run, the file restored and compared with its copy): 17 bugs, 15 caught.

| Injected bug | Caught by |
| --- | --- |
| The load not fenced by the lock token | **Nothing at first.** Caught once "loads nothing for a claim whose lease another worker took over" was added. |
| The endpoint joined by project instead of by ID (cross-tenant) | Test 10 |
| No delay on a push-back, in the SQL or in the worker | The paused-endpoint test |
| A lost lease not fenced; its attempt not counted | The lost-lease test |
| The lease not released after recording | Two engine tests |
| A budget of two attempts | The 500 test |
| The attempt number taken without the row lock | **Nothing at first.** Caught once "numbers attempts one after the other when two workers record at once" was added. |
| The endpoint's status not checked | The paused-endpoint test |
| A different body signed than sent; `webhook-id` set to the delivery ID | Test 9 (and test 10) |
| The payload re-parsed, as a `jsonb` column read would (step 1's carry-over) | Test 11 |
| The secret decrypted with the wrong context | Four tests |
| The secret sent as a header | **Nothing at first.** Caught once test 9 checked that nothing the receiver gets contains the secret. |
| `stop()` doesn't wait for deliveries in flight | **Nothing.** Showing it needs a receiver that answers slowly. M3 owns the shutdown deadline and its tests. |
| No wait when the queue is drained (a busy loop) | **Nothing.** Only CPU suffers; testing it would mean counting claims over time. |

**Worth knowing**

- The two-recorders test holds the delivery row from a third connection and waits until Postgres shows both recorders waiting on a lock, then lets go. That is how it makes them overlap without timing.
- The delivery tests build a fresh app per test: a worker serves every delivery in its database, so one shared worker would race the paused-endpoint test.
- Errors are logged under `err`, which the server's pino serializer reduces to safe fields (Drizzle errors carry query parameters).

**Carry into later steps**

- **Step 9 (library):** the library's logger needs the same `err` serializer as the server's, or a database error could log query parameters, payloads included.
- **M3:** the shutdown deadline (15 s) and a test with a slow receiver; a dead-letter count once metrics exist.
- **M6:** the `worker` role serves no HTTP, so it has no `/healthz` for a container health check. Decide with the Docker image. The `user-agent` version arrives with the build.

**Docs:** spec §7 (the user agent), §8 (pre-flight and record, D7 and D8) and §10 (the roles); `CLAUDE.md` (`sendhook/internals` is the one entry point that isn't public).

**Checks:** `pnpm check` passes (241 unit tests). `pnpm knip` is clean. `pnpm db:check` passes. `pnpm test:integration` passes (140). The delivery and engine tests passed three runs in a row.

### Step 9 notes (2026-12-10)

Opus wrote the public types and their check, the options parser, the error formatting for any logger, the stderr fallback and the brief. A Haiku subagent moved the service layer to `sendhook/internals`. A Sonnet subagent wrote the `Sendhook` class, the three helpers, `parseInput` and the tests. Opus read every line, made two small changes (the helpers' parameter types stay unexported; the package description), added five tests during the bug round, ran the checks and updated the docs.

**What was added**

| Where | What |
| --- | --- |
| `packages/sendhook/src/index.ts` (`sendhook`) | The public API only (D10): `Sendhook`, `fromDrizzle`, `fromKysely`, `fromPostgresJs`, `SendhookError`, `isSendhookError` and the public types. The service layer moved to `sendhook/internals`, and the server and CLI import it from there (13 files, one line each). |
| `packages/sendhook/src/library/types.ts` | The public types, written by hand (ADR 0018). `contract-types.test.ts` checks each against its REST contract type in both directions, and also compares the input types' keys. |
| `packages/sendhook/src/library/sendhook.ts` | The class. It parses every argument with the REST schemas (`parseInput`, new in contracts), creates the project on first use, and logs audit lines at `info` with the actor `library`. |
| `packages/sendhook/src/library/transaction-helpers.ts` | The three helpers, by shape, importing none of those libraries (ADR 0017). |
| `packages/sendhook/src/library/stderr-logger.ts` | The logger used without a `logger` option: warnings and errors as JSON lines on stderr. |
| `packages/config/src/library-config.ts` | `loadLibraryConfig` and `loadLibraryWorkerConfig`: the env vars' rules for typed options. `encryption-keys.ts` now shares its key checks between the env var and the option. |
| `packages/db/src/loggable-error.ts` | `toLoggableError`, the server's error allow-list, moved here. The worker formats every error with it before logging. |
| Tests | `library-config.test.ts` (unit); `library.int.test.ts` (18) and `transaction-helpers.int.test.ts` (test 15, 11); one test in `apps/server/src/logger.int.test.ts`. |
| Dependencies | `kysely` ^0.29.9 and `postgres` ^4.2.0 (resolved 4.3.0) in the catalog, test-only (ADR 0017). `zod` becomes a dependency of `sendhook`; the test libraries are its dev dependencies. |

**Choices made here**

- **`startWorker()` is async** (`await sendhook.startWorker()`): starting a worker connects to the database. Spec §5 now says so.
- **Not in the types until they're built:** the `queue` option (after 0.1.0), `idempotencyKey` (M3), `{ scheduler: false }` (M3) and `portal` (M5). The options are strict, so passing one today is `config_invalid` or `validation_failed`, not silently ignored.
- **`endpoints.create` returns one object** with the endpoint's fields and its `secret`, like the REST API. Spec §5's example showed `{ endpoint, secret }`; it now matches.
- **Any logger is safe.** The worker formats each error before logging it, so a logger without Sendhook's serializers never sees query values. The formatter returns an object it already made as it is, so the server's pino serializer doesn't format it twice.
- **`allowPrivateUrls` needs `NODE_ENV` development or test.** The library doesn't own `NODE_ENV`, so an unknown value (`staging`) isn't an error; it just isn't a development one. Unset refuses, like the server's default of production.
- **The logger is checked, not parsed.** Parsing would copy a pino logger and cut it off from its state, so `loadLibraryConfig` only checks it has the five methods, and the class keeps the reference.
- **Every argument is parsed with the REST schemas,** so a call that bypasses TypeScript gets the same `validation_failed` as a bad request. IDs are parsed through the params schemas, so the error's path names the argument.
- **A failed project setup isn't remembered.** A call made before `migrate()` fails, and the next one tries again.
- **`close()` stops the instance's workers, then ends the pool,** and returns the same promise if called again.
- **A worker delivers for every project in its database,** because claiming is project-blind (D5). Spec §5 says so: two applications sharing a database must share encryption keys.
- **`fromPostgresJs` accepts string parameters only.** postgres.js types `unsafe`'s parameters as a closed union, and the ingest statements bind only strings (ADR 0017). Any other value is `internal_error`, never a silent conversion.

**How each helper drives the caller's transaction**

- `fromDrizzle(tx)` calls `tx.execute()` with an object whose `getSQL().toQuery()` returns the text and the values. That is what Drizzle's `execute` reads, on node-postgres (`{ rows }`) and postgres.js (an array). It depends on Drizzle's internal query object, so test 15 is what tells us when a Drizzle release changes it.
- `fromKysely(trx)` calls `trx.executeQuery()` with an object shaped like Kysely's `CompiledQuery.raw`.
- `fromPostgresJs(sql)` calls `sql.unsafe(text, values)`: the values are bound, not interpolated.
- The plan's fallback (taking the caller's own `sql`) wasn't needed.

**Bug round** (each bug put in, the library and config tests run, the file restored and compared with its copy): 19 bugs, all caught, seven only after a test was added.

| Injected bug | Caught by |
| --- | --- |
| `send` ignores `tx` | Test 15 (rollback), the broken-executor tests |
| Every instance uses the project `default` | The project isolation test |
| An endpoint ID not parsed; a `tx` without `query` accepted | The argument table |
| `allowPrivateUrls` allowed in production; the options not strict | The config tests |
| The payload limit measured in characters (step 5's carry-over) | The byte-limit test |
| The worker logs a raw claim error | The claim-failure log test |
| postgres.js or Kysely sent without values; Drizzle's rows dropped | Test 15 |
| The payload replaced | The end-to-end test |
| `close()` leaves workers running | **Nothing at first.** Caught once "stops the workers it started when it closes" was added. |
| Only the first encryption key kept | **Nothing at first.** Caught once "reads secrets written under an older key once a new key is put first" was added. |
| `revealSecret` returns the endpoint; `tenants.update` drops the changes; `eventTypes.update` updates another type; audit lines say `cli` | **Nothing at first.** Caught once "manages tenants, endpoints and event types, and audits each change as the library" was added. |
| A failed project setup remembered | **Nothing at first.** Caught once "works once migrate() has run, even after a call that failed before it" was added; it also runs `migrate()` on an empty database. |

**Worth knowing**

- The config error reports every schema problem at once, but the key ring and the `NODE_ENV` rule are checked only once the schema passes, unlike the env var, where they are checked together.
- A call on a closed instance fails with node-postgres's own error, not a `SendhookError`. The one exception, since the fix below, is `startWorker`, which rejects with `instance_closed`.

**Carry into later steps**

- **Step 10 (CLI worker):** `sendhook worker` builds the same worker the library does; reuse `loadServerConfig`'s rules, not the library's.
- **M3:** `idempotencyKey`, `{ scheduler: false }` and the retry budget join the public types.
- **M6:** the published build of `sendhook` (tsdown), with `sendhook/internals` left out, and `zod`, `undici`, `pg` and `drizzle-orm` as its runtime dependencies.

**Docs:** spec §5 (the library: options, async `startWorker`, what arrives later) and §12 (the engine formats errors).

**Checks:** `pnpm check` passes (265 unit tests). `pnpm knip` is clean. `pnpm db:check` passes. `pnpm test:integration` passes (170). The library tests passed three runs in a row.

**Fix after the review (2026-12-12).** The review found that `close()` could end the pool under a running worker, three ways: `startWorker()` called after `close()`; `close()` called while `startWorker()` was still starting (the worker joined the list only once started); and `close()` called while a worker's own `stop()` was still waiting for a send (it left the list before its stop finished). The first two left a worker polling an ended pool forever, its timer keeping the process alive; the third lost the record of the send in flight. Opus wrote the brief and reviewed the diff; a Sonnet subagent wrote the tests first, then the fix.

- `#workers` holds each worker's *start*, added before the first `await`, so `close()` sees a worker that is still starting, waits for it and stops it. A worker leaves the list only once its `stop()` has finished.
- `startWorker()` checks before the start and again after it, and rejects with `instance_closed` if `close()` has begun. The code is new in the registry, a 500 like `config_invalid`, so the OpenAPI document doesn't change.
- `close()` skips a start that failed: its error has already gone to `startWorker()`'s caller.
- Four tests, in `library.int.test.ts`. Three failed before the fix; "closes cleanly when a worker fails to start" passed before it and guards the skip.

| Injected bug | Caught by |
| --- | --- |
| No check before the start | "refuses to start a worker once it is closed" (no `Worker started.` line) |
| No check after the start | "stops a worker that was still starting when it closed" |
| A start joins the list only once started | "stops a worker that was still starting when it closed" |
| A worker leaves the list before its stop finishes | "closes the pool only after a stopping worker has recorded its send" |
| `close()` doesn't skip a failed start | "closes cleanly when a worker fails to start" |

**Checks after the fix:** `pnpm check` passes (265 unit tests). `pnpm knip` is clean. `pnpm test:integration` passes (174). The library tests passed three runs in a row. Spec §5 says what `close()` and `startWorker()` now do.
