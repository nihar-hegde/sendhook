# Sendhook

Open-source (MIT), TypeScript-native outbound webhook delivery. Your app hands Sendhook an event; Sendhook stores it in Postgres, signs it ([Standard Webhooks](https://www.standardwebhooks.com/)), delivers it to every subscribed endpoint, retries, dead-letters what can't be delivered, and logs every attempt. Run it as a library inside a Node app or as a standalone server.

> **Status: under construction.** Milestone 1 (skeleton) is in progress. Nothing is published yet. See the [roadmap](docs/spec.md#14-roadmap).

## Docs

- [Technical spec](docs/spec.md): design, data model, APIs and guarantees
- [Architecture decisions](docs/decisions/README.md)
- [Contributor rules](CLAUDE.md): coding, security and testing standards

## Development

Prerequisites: Node 26 (see `.nvmrc`), pnpm 11 and Docker.

```bash
nvm use
pnpm install
pnpm check
```

`pnpm check` runs formatting, lint and typecheck. More commands arrive with the code; the full list is in [CLAUDE.md](CLAUDE.md#commands).

## License

[MIT](LICENSE)
