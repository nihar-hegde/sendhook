# 0012. API key format: `shk_` + random body + checksum

- Status: Accepted
- Date: 2026-11-29

## Context
The first spec used `sk_<random>`. That prefix is also used by Stripe's secret keys, so leaked Sendhook keys would be misattributed by people and by secret scanners. Every authentication attempt with a mistyped or made-up key would also cost a database lookup.

## Decision
API keys are `shk_` + base62 of 32 random bytes (43 characters) + a 6-character base62 CRC32 of that body, 53 characters in all. This is the design GitHub uses for its tokens.
- The distinctive prefix lets GitHub secret scanning and similar tools recognise leaked keys.
- The checksum lets the server reject malformed keys before touching the database. It's integrity, not secrecy: CRC32 is public.
- Only the SHA-256 of the full key is stored and looked up (unique index). A slow password hash isn't needed for 256 random bits.
- The first 12 characters (`shk_` + 8) are stored as a non-secret display prefix.

Implemented in `packages/core/src/tokens.ts` (milestone 1, step 2).

## Consequences
- Keys are longer than `sk_` keys, which doesn't matter for machine credentials.
- The format is a public contract: changing it later means supporting both formats for a while.
