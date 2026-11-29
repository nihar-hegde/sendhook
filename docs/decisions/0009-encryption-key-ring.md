# 0009. Encryption key ring with key IDs in the ciphertext

- Status: Accepted
- Date: 2026-11-29

## Context
Endpoint secrets must be decryptable to sign, so they are encrypted (AES-256-GCM), not hashed. With one `SENDHOOK_ENCRYPTION_KEY`, the key could never be rotated without downtime, and config is a public contract, so the format has to be right before 0.1.0.

## Decision
- `SENDHOOK_ENCRYPTION_KEYS` holds comma-separated `<keyId>:<base64 32 bytes>` pairs. The first key encrypts; every key can decrypt.
- Ciphertext format: `v1.<keyId>.<base64url(iv ‖ ciphertext ‖ tag)>`, with a random 12-byte IV and the row ID as additional authenticated data.
- A rekey job (milestone 8) re-encrypts rows under the newest key.

## Consequences
- Rotating a key is just a config change: add a new first key.
- A ciphertext can't be moved to another row.
- The format is versioned (`v1`), so the algorithm can change later.
