# Apps

What Portalgoo can read live numbers from, and what each one needs. Add them in the setup wizard or Settings > Apps: pick the app, give its address and key, and press **Test connection**. Every option and field is listed in the [configuration reference](configuration.md#integrations).

Give each app the least access that works. Keys and passwords are stored encrypted, or come from `PORTALGOO_SECRET_<NAME>` variables; they never reach the browser.

## Media

| App | Needs | Notes |
|---|---|---|
| Plex | Address and an `X-Plex-Token` | Streams, transcodes and library counts (cached five minutes) |
| Jellyfin, Emby | Address and an API key (Jellyfin: Dashboard, API Keys; Emby: Settings, Advanced, API Keys) | Set `server: emby` for Emby. Streams playing now, transcodes, library counts, and who's watching what in the machine view |

## Downloads

| App | Needs | Notes |
|---|---|---|
| Sonarr, Radarr | Address and the API key (Settings, General) | Wanted, missing, queued, free space |
| Prowlarr | Address and the API key | Grabs and queries; failing indexers make the tile yellow |
| qBittorrent | Address, and username and password unless "Bypass authentication for clients on localhost" is on | Speeds, seeding and leeching |
| NZBGet | Address, username and password | Rate, remaining, downloaded |

## Network

| App | Needs | Notes |
|---|---|---|
| UniFi Network | Address of the console or Network application, and a local account ("View only" is enough) | WAN and LAN throughput, clients, devices, latency. Self-signed certificates: set `verifyTls: false` |
| Pi-hole 6 and later | Address, and an app password (Settings, Web interface / API) unless the API is open | Portalgoo keeps one session, so it uses one of Pi-hole's limited API seats. Pi-hole 5 isn't supported |
| AdGuard Home | Address, the web interface's username and password | Queries, blocked share, response time, rules |

## Home and system

| App | Needs | Notes |
|---|---|---|
| Home Assistant | Address and a long-lived access token (your profile, Security) | People home, lights on, automations, updates waiting |
| Proxmox VE | Address (port 8006), an API token ID (`user@realm!name`) and its secret | The token needs the PVEAuditor role on `/` (read-only). VMs and LXC running, CPU, RAM, storage, and a guests table. Self-signed certificates: `verifyTls: false` |
| TrueNAS | Address and an API key (user menu, API Keys; a read-only user is enough) | Pools, alerts, apps, space used. Uses TrueNAS's REST API, which it marks deprecated from 25.04 |
| Uptime Kuma | Address and a status page slug (the part after `/status/`) | No key: it reads the status page's public data, so make a page with the monitors Portalgoo should count. A monitor down makes the tile yellow, naming it |
| Docker | A socket proxy address (`http://socket-proxy:2375`, allowing CONTAINERS and VERSION) or the socket | Containers by state; unhealthy or restarting ones make the tile yellow. Per-container CPU and memory come from the agent |
| Cockpit | Address | Link and status only |

## Development and data

| App | Needs | Notes |
|---|---|---|
| Gitea, Forgejo | Address and an access token with read access to notifications, issues and repositories | Notifications, open issues and pull requests, repositories |
| Postgres | A monitoring login: `create role portalgoo_monitor login password '...'; grant pg_monitor to portalgoo_monitor;` | Databases, size, connections, transactions per second, replication lag. Reads statistics, never data |
| MySQL 8 | A monitoring login with `PROCESS, REPLICATION CLIENT, SHOW DATABASES` | Databases, size, connections, queries per second, replicas |

## Anything else

**JSON endpoint** (`http-json`) reads any URL that answers JSON and picks fields out with JSONPath:

```yaml
- id: backup-status
  type: http-json
  url: http://server.example.home:8080/status.json
  fields:
    jobs: { path: $.queue.length, label: Jobs, format: integer }
    last: { path: $.lastRun, label: Last run, format: timestamp }
```

A tile can also have a plain check instead of an app: `check: { http: https://… }`, `{ tcp: host:port }` or `{ ping: address }`.

Missing an app? See [Writing an integration](integrations.md): each one is a small typed module with recorded test answers.
