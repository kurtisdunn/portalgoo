# Commands

The `portalgoo` command does the things that don't belong in a browser. In Docker, run it in the container:

```bash
docker compose exec portalgoo portalgoo <command>       # in the running container
docker run --rm portalgoo:latest portalgoo <command>    # without one (generate-key)
```

In a checkout of the repo it's `pnpm portalgoo <command>`.

| Command | Does |
|---|---|
| `generate-key` | Prints a new `PORTALGOO_SECRET_KEY` |
| `rotate-key --old <key> --new <key>` | Re-encrypts every stored secret with a new key in one transaction (it rolls back on a wrong old key). Then set the new key and restart; everyone is signed out |
| `migrate` | Runs database migrations. Portalgoo also does this at every start |
| `create-admin <email> [name]` | Creates the first admin, reading the password from standard input, and closes `/setup`. For installs where nobody should reach `/setup` first |
| `check-config [dir]` | Validates a config folder and prints each problem with its file and line |
| `agent-token <host>` | Creates a token for a host in hosts.yaml and prints it once |
| `agent-token --list [host]` | Lists tokens: hint, created, last used, revoked |
| `agent-token --revoke <token id>` | Revokes a token; its agent is refused from the next send |
| `import homepage <dir> [--out <dir>]` | Turns a Homepage config folder into a new Portalgoo config folder (default `./config-from-homepage`), with notes on what didn't carry over |
| `schema [out-dir]` | Writes the config files' JSON Schemas (default `docs/schema`) |
| `agent-schema [file]` | Writes the agent protocol's JSON Schema |
| `new-integration <type> [name]` | Scaffolds a new integration in the repo: definition, recorded answer, test, icon |
| `dev-setup` | For development: an empty `./config` and `apps/web/.env.local` with a new key |

Examples:

```bash
echo 'a long password' | docker compose exec -T portalgoo portalgoo create-admin me@example.home "Me"
docker compose exec portalgoo portalgoo check-config /config
docker compose exec portalgoo portalgoo agent-token nas
```

## The agent

`portalgoo-agent` has its own few flags:

| Flag | Does |
|---|---|
| `-config <file>` | The config file (default `/etc/portalgoo-agent.yaml`, or `~/Library/Application Support/portalgoo-agent/config.yaml` on a Mac) |
| `-once` | Collects one batch, prints the request it would send, and exits without sending |
| `-version` | Prints the version, platform and Go version |
