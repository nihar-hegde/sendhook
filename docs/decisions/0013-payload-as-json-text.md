# 0013. Event payloads are stored as JSON text, serialized once at ingest

- Status: Accepted
- Date: 2026-12-06

## Context
`messages.payload` is `jsonb` today, and the worker would rebuild the request body from it on every attempt. That changes what the operator sent, in ways nobody sees until a receiver complains:
- `jsonb` reorders object keys, drops duplicate keys and rewrites number spellings such as `1e2`.
- Fastify (on the way in) and node-postgres (on the way out) both use `JSON.parse`, so an integer above 2^53 is silently rounded. 64-bit IDs sent as JSON numbers by Go, Java or Python backends are the usual case. Checked on Node 26: `9007199254740993` comes back as `9007199254740992`.
- `jsonb` can't hold `\u0000` inside a string, which is why spec §6 bans NUL in JSON values.
- In `{ tx }` mode the insert runs through the operator's own driver (spec §5). Drivers treat a value bound to a `jsonb` parameter differently: some encode it a second time, and some need an explicit cast. A `text` parameter behaves the same in all of them.

## Decision
- `messages.payload` becomes `text`. It holds the exact JSON text that is delivered as the envelope's `data` (spec §7).
- That text is produced once, at ingest, and never parsed again for delivery:
  - **Library:** `JSON.stringify(payload)`.
  - **REST:** the request body is parsed a second time with JSON source access (the `JSON.parse` reviver's `context.source` and `JSON.rawJSON`), so every number keeps the spelling the operator sent. The `payload` member is then stringified. Fastify's own parser still runs first, so prototype-poisoning protection stays at its defaults.
- The worker builds the body by splicing strings: `{"type":…,"timestamp":…,"data":` + payload + `}`. The body is byte-identical on every retry of a message.
- `SENDHOOK_MAX_PAYLOAD_BYTES` applies to this text. A payload that can't be serialized (a `BigInt`, a cycle, `undefined` at the top level) is `validation_failed`.
- There is no database CHECK for JSON validity. The only writer produces the text with `JSON.stringify`, and `IS JSON` needs Postgres 16 while we support 15.
- `tenants.metadata`, `event_types.example_payload` and the attempt headers stay `jsonb`. They are never delivered as stored.

## Consequences
- Receivers get the numbers the operator sent. Checked on Node 24 and 26: `9007199254740993`, `1.0`, `1e2` and `-0` all survive.
- Three things still follow JavaScript's rules, because the text is re-serialized, not copied: integer-like keys move to the front of their object, a duplicate key keeps its last value, and whitespace is dropped. None of them changes what a JSON parser reads.
- The NUL rule no longer applies to event payloads: `\u0000` is stored as its six-character escape. It still applies to the `jsonb` fields.
- Payloads can't be searched with `jsonb` operators or a GIN index. The spec has no payload search. If one is added, an expression index on `payload::jsonb` is the way in.
- Reads that show a payload (`GET /v1/events/:id`, the dashboard) parse the text. Whether those responses also keep big numbers is decided when that route is built.
- TypeScript's `es2024` lib has no types for `JSON.rawJSON` or the reviver's third argument, so `packages/core` gets a small typed wrapper.
- JSON source access was run on Node 24 and 26 only. Node 22 ships a V8 (12.4) newer than the one that introduced it (11.4), but it wasn't run here; the Node 22 job in M6 covers it.
