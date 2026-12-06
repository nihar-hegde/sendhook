# Sendhook

Open-source (MIT), TypeScript-native outbound webhook delivery. Your app hands Sendhook an event; Sendhook stores it in Postgres, signs it ([Standard Webhooks](https://www.standardwebhooks.com/)), delivers it to every subscribed endpoint, retries, dead-letters what can't be delivered, and logs every attempt. Run it as a library inside a Node app or as a standalone server.

> **Status: under construction.** Milestone 1 (skeleton) is done: the operator REST API manages tenants, endpoints and event types, but nothing is delivered yet. Milestone 2 (delivery) is next. Nothing is published yet. See the [roadmap](docs/spec.md#14-roadmap).

## Docs

- [Technical spec](docs/spec.md): design, data model, APIs and guarantees
- [Architecture decisions](docs/decisions/README.md)
- [Contributor rules](CLAUDE.md): coding, security and testing standards

## Development

Prerequisites: Node 26 (see `.nvmrc`), pnpm 11 and Docker.

```bash
nvm use
pnpm install
pnpm check              # format check, lint, typecheck and unit tests
pnpm test               # also the integration tests (real Postgres in Docker)
```

To try the API locally, copy `.env.example` to `.env`, set `SENDHOOK_ENCRYPTION_KEYS` (the file says how), then:

```bash
pnpm dev                # Postgres in Docker + the server on http://127.0.0.1:8080 (docs at /docs)
pnpm sendhook init      # migrates, creates the "default" project and prints an API key once
```

The full command list is in [CLAUDE.md](CLAUDE.md#commands).

## License

[MIT](LICENSE)
