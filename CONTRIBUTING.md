# Contributing

Thanks for helping. Portalgoo is a pnpm monorepo: a Next.js app, a worker, shared packages and a Go agent. [SPEC.md](SPEC.md) is the design; read the part of the spec you're touching first, and change it in the same commit if a decision changes.

## Set up

Node 22 (22.19 or newer), pnpm 9, Docker (for the database tests) and Go (for the agent).

```bash
pnpm install
pnpm portalgoo dev-setup
pnpm dev
```

## Before you send a change

```bash
scripts/ci.sh              # typecheck, lint, unit tests, generated files up to date
DB=1 scripts/ci.sh         # also SQLite, Postgres 17 and MySQL 8.4 (needs Docker)
GO=1 scripts/ci.sh         # also the agent's tests and its Go 1.20 build
```

Generated files must be up to date: `pnpm portalgoo schema` (config schemas), `pnpm exec tsx scripts/config-docs.mts` (the configuration reference), `pnpm portalgoo agent-schema` (the agent protocol), `pnpm exec tsx scripts/plugins.mts` (the plugin list) and `pnpm --filter @portalgoo/integrations icons`.

## Rules the code keeps

- **Three databases.** Every query and migration works on SQLite, Postgres 17 and MySQL 8.4; use the helpers in `packages/db`.
- **Write budget.** No per-request logs; log changes of state, not states; one insert per batch.
- **Status colours are reserved** for status; charts use `--chart-1` to `--chart-5` in order, with one y-axis.
- **The agent stays Go 1.20 compatible**, for macOS 10.13 to 12.
- **Secrets never reach the browser or the logs.**
- **The agent protocol only ever gains optional fields.**

## Adding an app

`pnpm portalgoo new-integration <type>` scaffolds the folder: the definition, a recorded answer, a test and an icon. Record real answers with anything private replaced, and pass the standard failure cases. See [docs/integrations.md](docs/integrations.md).

## Writing

Docs and messages are plain words: sentence-case headings, tables for reference, short sentences, and say what to do next when something fails. No em dashes.

## Licence

Portalgoo is AGPL-3.0. By sending a change you agree it's shared under the same licence.

## Security

Please report security problems privately, not in a public issue: see [SECURITY.md](SECURITY.md).
