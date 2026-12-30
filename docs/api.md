# API

Portalgoo's pages use a small JSON API under `/api`. Two parts are meant for other tools: `GET /api/status.json`, a summary for scripts, and the agent protocol, the only contract that stays stable between versions. The rest may change.

## Who may call what

| Route | Who |
|---|---|
| `POST /api/agent/v1/ingest` | An agent token (`Authorization: Bearer hgr_ag_…`) |
| `GET /api/health` | Anyone |
| `GET /api/status.json` | A signed-in user, anyone when `auth.publicView` is on, or `Authorization: Bearer <PORTALGOO_STATUS_TOKEN>` |
| Everything else | A signed-in user (or anyone with `publicView`). Without one: `401 {"error": "…"}` |

## For scripts

### `GET /api/status.json`

One call for everything Portalgoo watches. App numbers come from the same 15-second cache the dashboard uses, so polling it costs the apps nothing extra.

```bash
curl -s -H "Authorization: Bearer $PORTALGOO_STATUS_TOKEN" https://portalgoo.example.home/api/status.json
```

```ts
{
  version: 1
  generatedAt: string                 // ISO time
  portalgoo: { version: string; commit: string }
  hosts: Array<{ id; name; state; reason; lastSeen: number | null       // state: up, needs-a-look, asleep, not-responding, unknown
                 metrics: Record<string, number>; states: Record<string, string> }>
  integrations: Array<{ id; type; name; host: string | null
                        status; detail: string | null                     // status: up, degraded, down, asleep, unknown
                        fields: Record<string, number | string | null>; fetchedAt: number | null }>
  health: Array<{ kind; title; status; summary; items: Array<{ name; status; detail? }>; checkedAt: number }>
}
```

Set `PORTALGOO_STATUS_TOKEN` to a long random value (`openssl rand -hex 32`) to read it without a session.

### `GET /api/health`

`{"ok": true}` when the server is up and the database answers. For uptime monitors and the container healthcheck.

## The agent protocol

`POST /api/agent/v1/ingest`, gzip-compressed JSON, at most 1 MB uncompressed. The body has the agent's details, an optional inventory, up to 60 one-minute batches of numbers and states, and up to 20 events. The answer is `200 {"next": 60}` (seconds until the next send), with `actions` for an agent that offers them; `401` for a wrong or revoked token; `422 {"error": …}` for a body that doesn't match.

The full schema is [agent-protocol.schema.json](agent-protocol.schema.json), generated from the server's own validation and tested against the Go agent's encoder. Changes only ever add optional fields, so an older agent keeps working with a newer Portalgoo and the other way round. `portalgoo-agent -once` prints a real request. To write your own agent, see [Host agent](agent.md#the-protocol).

## Used by the pages

These are stable enough to script against but not promised.

| Route | Returns |
|---|---|
| `GET /api/hosts` | `{ now, hosts }`: every host with its state, words, gauges and latest snapshot |
| `GET /api/hosts/:id/series?keys=cpu.percent,disk.*.used&range=24h` | History. `range` is `1h`, `24h`, `7d`, `30d` or `1y`; up to 50 keys, `*` matches anything. Every series has the same points, each `[ts, avg, min, max]`, with nulls where there's no data |
| `GET /api/hosts/:id/events?range=30d` | Changes: power, containers, VMs, backups, disk health, actions. Newest first, up to 500 |
| `GET /api/integrations/:id/series?keys=…&range=7d` | An app's history, the same shape, with each series' label and format |
| `GET /api/tiles/:id` | A tile's numbers: `{ id, status, fields: [{ key, label, value, display }], detail?, fetchedAt }`. `:id` is `<group index>.<tile index>` |
| `GET /api/widgets/:index` | A health widget's cards |
| `GET /api/search?q=disk%20>80` | The answers the search box shows |
| `GET /schema/<file>.json` | JSON Schema for each config file, for editor completion |
