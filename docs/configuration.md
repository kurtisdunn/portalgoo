# Configuration reference

Generated from the schemas in `packages/core/src/config/schema.ts` and the built-in integrations by `scripts/config-docs.mts`. Do not edit by hand; run `pnpm exec tsx scripts/config-docs.mts` after changing a schema.

Portalgoo reads four files from its config folder (`PORTALGOO_CONFIG_DIR`, `/config` in Docker). Each is optional and may be `.yaml`, `.yml` or `.json`. Any string can refer to an environment variable as `${NAME}`. For editor autocomplete, start a file with `# yaml-language-server: $schema=<PORTALGOO_PUBLIC_URL>/schema/<file>.json`.

Durations are a number and a unit: `15s`, `5m`, `2h`, `2d`, `52w`.

## portalgoo.yaml

Site settings: title, theme, sign-in, history retention, polling, plugins.

| Key | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `title` | string |  | `"Portalgoo"` |  |
| `description` | string |  |  |  |
| `icon` | string |  |  | Path to an image in assets/, used as favicon and in the header |
| `theme` | string |  | `"default"` | A built-in theme or a file name in themes/, without .css |
| `colorScheme` | `system`, `light`, `dark` |  | `"system"` |  |
| `maxColumns` | whole number |  | `4` | 1 to 8 |
| `auth` | object |  |  |  |
| `auth.publicView` | boolean |  | `false` | Anyone who can reach Portalgoo may view the dashboard |
| `auth.oidc` | object |  |  |  |
| `auth.oidc.enabled` | boolean |  | `false` |  |
| `auth.oidc.name` | string |  | `"Single sign-on"` | Shown on the login button: "Sign in with &lt;name&gt;" |
| `auth.oidc.issuer` | URL |  |  | The provider's issuer URL; Portalgoo reads &lt;issuer&gt;/.well-known/openid-configuration |
| `auth.oidc.clientId` | string |  |  |  |
| `auth.oidc.clientSecret` | secret reference |  |  | A secret, by name. Set it in Settings &gt; Keys and passwords or as PORTALGOO_SECRET_&lt;NAME&gt; |
| `auth.oidc.scopes` | list of strings |  | `["openid","profile","email","groups"]` |  |
| `auth.oidc.groupsClaim` | string |  | `"groups"` | The profile claim that lists the person's groups |
| `auth.oidc.adminGroups` | list of strings |  | none | Members are admins, everyone else a viewer; checked at every sign-in |
| `auth.oidc.viewerGroups` | list of strings |  | none | With adminGroups, the only groups allowed in. Both empty: anyone the provider signs in |
| `history` | object |  |  |  |
| `history.raw` | duration |  | `"2d"` |  |
| `history.medium` | duration |  | `"90d"` |  |
| `history.long` | duration |  | `"365d"` |  |
| `history.postgresUnloggedRaw` | boolean |  | `true` |  |
| `polling` | object |  |  |  |
| `polling.tiles` | duration |  | `"15s"` |  |
| `polling.integrationHistory` | duration |  | `"60s"` |  |
| `plugins` | list of strings |  | none |  |
| `discovery` | boolean |  | `true` | Containers with portalgoo.* labels add their own tiles (Docker discovery). Turn off to use only YAML |
| `statusPage` | object |  |  |  |
| `statusPage.enabled` | boolean |  | `false` | Serve a status page at /status |
| `statusPage.public` | boolean |  | `false` | Anyone may open it without signing in. It shows names and states only, never numbers or addresses |
| `statusPage.title` | string |  |  | Defaults to the dashboard title plus "status" |
| `statusPage.description` | string |  |  |  |
| `statusPage.services` | list of strings |  | none | Integration ids to show, in this order. Their status is recorded each minute while listed |
| `statusPage.hosts` | list of strings |  | none | Host ids to show, in this order |
| `statusPage.days` | whole number |  | `90` | Days of history in the bars. 7 to 365 |

## hosts.yaml

The machines Portalgoo watches. Hosts with `agent: true` report through the agent; others can be pinged.

| Key | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `hosts` | list of objects |  | none |  |
| `hosts[].id` | string | yes |  | matches `^[a-z0-9][a-z0-9-]*$` |
| `hosts[].name` | string | yes |  |  |
| `hosts[].role` | string |  |  |  |
| `hosts[].icon` | string |  |  |  |
| `hosts[].agent` | boolean |  | `true` |  |
| `hosts[].ping` | string |  |  | Address to ping when the host has no agent |
| `hosts[].gauges` | list of strings |  |  | at most 4 |
| `hosts[].discovery` | boolean |  |  | Turn off Docker discovery for this host's containers |
| `hosts[].wol` | object |  |  | Wake-on-LAN: admins get a Wake button on the machine view |
| `hosts[].wol.mac` | string |  |  | Default: the first interface the agent reported. matches `^([0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}$` |
| `hosts[].wol.broadcast` | string |  | `"255.255.255.255"` | Where the magic packet goes: the LAN broadcast address |
| `hosts[].wol.port` | whole number |  | `9` | 1 to 65535 |
| `hosts[].links` | list of objects |  | none |  |
| `hosts[].links[].label` | string | yes |  |  |
| `hosts[].links[].url` | URL | yes |  |  |
| `hosts[].schedule` | object |  |  |  |
| `hosts[].schedule.asleep` | list of strings |  |  | Times the host is off on purpose, in the server time zone |
| `hosts[].schedule.sleepsOnIdle` | boolean |  |  | Any silence means asleep, not down |

## integrations.yaml

Connections to apps. Each instance has the common keys below plus the options of its `type`, listed under [Integrations](#integrations).

| Key | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `integrations` | list of objects |  | none |  |
| `integrations[].id` | string | yes |  | matches `^[a-z0-9][a-z0-9-]*$` |
| `integrations[].type` | string | yes |  |  |
| `integrations[].host` | string |  |  | The host this runs on (an id from hosts.yaml) |
| `integrations[].name` | string |  |  | Display name; defaults to the integration's name |
| `integrations[].history` | list of strings |  |  | History to keep for this instance; default: all it offers |

## dashboard.yaml

What the page shows: widgets, groups of tiles and footer links.

| Key | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `widgets` | list of objects |  | none |  |
| `widgets[].type` | string | yes |  |  |
| `groups` | list of objects |  | none |  |
| `groups[].name` | string | yes |  |  |
| `groups[].icon` | string |  |  |  |
| `groups[].order` | whole number |  |  |  |
| `groups[].collapsed` | boolean |  |  |  |
| `groups[].tiles` | list of objects |  | none |  |
| `groups[].tiles[].integration` | string |  |  |  |
| `groups[].tiles[].name` | string |  |  |  |
| `groups[].tiles[].href` | URL |  |  |  |
| `groups[].tiles[].icon` | string |  |  |  |
| `groups[].tiles[].description` | string |  |  |  |
| `groups[].tiles[].fields` | list of strings |  |  | at most 4 |
| `groups[].tiles[].span` | whole number |  |  | Columns wide; capped at maxColumns. 1 to 8 |
| `groups[].tiles[].order` | whole number |  |  |  |
| `groups[].tiles[].check` | object |  |  |  |
| `groups[].tiles[].check.http` | URL |  |  |  |
| `groups[].tiles[].check.tcp` | string |  |  |  |
| `groups[].tiles[].check.ping` | string |  |  |  |
| `footer` | list of objects |  | none | Links shown under the groups. at most 12 |
| `footer[].label` | string | yes |  |  |
| `footer[].url` | URL | yes |  |  |

## alerts.yaml



| Key | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `channels` | list of objects |  | none |  |
| `rules` | list of objects |  | none |  |
| `quietHours` | string |  |  | Non-urgent alerts wait until this ends, server time zone: 23:00-07:00. matches `^([01]\d\|2[0-3]):[0-5]\d-([01]\d\|2[0-4]):[0-5]\d$` |
| `repeat` | duration |  |  | Default reminder interval for every rule |

## Integrations

Every instance in `integrations.yaml` takes `id`, `type`, and optionally `host`, `name` and `history`, plus the options below. Secret options take a secret reference, `{ secret: <name> }`, never the value itself.

| Type | Name | Category |
|---|---|---|
| [`adguard`](#adguard) | AdGuard Home | network |
| [`cockpit`](#cockpit) | Cockpit | system |
| [`docker`](#docker) | Docker | system |
| [`gitea`](#gitea) | Gitea | dev |
| [`homeassistant`](#homeassistant) | Home Assistant | home |
| [`http-json`](#http-json) | JSON endpoint | other |
| [`jellyfin`](#jellyfin) | Jellyfin | media |
| [`mysql`](#mysql) | MySQL | data |
| [`nzbget`](#nzbget) | NZBGet | downloads |
| [`pihole`](#pihole) | Pi-hole | network |
| [`plex`](#plex) | Plex | media |
| [`postgres`](#postgres) | Postgres | data |
| [`prowlarr`](#prowlarr) | Prowlarr | downloads |
| [`proxmox`](#proxmox) | Proxmox VE | system |
| [`qbittorrent`](#qbittorrent) | qBittorrent | downloads |
| [`radarr`](#radarr) | Radarr | downloads |
| [`sonarr`](#sonarr) | Sonarr | downloads |
| [`truenas`](#truenas) | TrueNAS | system |
| [`unifi`](#unifi) | UniFi | network |
| [`uptimekuma`](#uptimekuma) | Uptime Kuma | system |

### adguard

AdGuard Home (https://adguard.com/adguard-home/overview.html).

| Key | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `url` | URL | yes |  | Address of AdGuard Home, like http://adguard.example.home |
| `username` | secret reference | yes |  | Web interface username |
| `password` | secret reference | yes |  | Web interface password |

Fields for tiles (default: `queries`, `blocked`, `blocked_percent`, `response`):

| Field | Label | Format | Meaning |
|---|---|---|---|
| `queries` | Queries | integer | DNS queries in the statistics interval |
| `blocked` | Blocked | integer | Queries blocked by any rule |
| `blocked_percent` | Blocked | percent | Share of queries blocked |
| `response` | Response | number | Average processing time |
| `protection` | Protection | text | on or off |
| `rules` | Rules | integer | Rules in enabled filter lists and your own |

History: `queries`, `blocked`, `response`.

### cockpit

Cockpit (https://cockpit-project.org).

| Key | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `url` | URL | yes |  | Address of Cockpit, like https://server.example.home:9090 |
| `verifyTls` | boolean |  | `true` | Check the HTTPS certificate. Turn off for an app with a self-signed certificate you can't replace |


### docker

Docker (https://docs.docker.com/reference/api/engine/).

| Key | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `url` | string | yes |  | Docker API address, like http://192.168.1.10:2375 or unix:///var/run/docker.sock. matches `^(https?:\/\/\|unix:\/\/\/)` |

Fields for tiles (default: `running`, `stopped`, `total`):

| Field | Label | Format | Meaning |
|---|---|---|---|
| `running` | Running | integer |  |
| `stopped` | Stopped | integer | Created, exited or dead |
| `total` | Total | integer |  |
| `unhealthy` | Unhealthy | integer | Failing their health check, or restarting |

History: `running`.

### gitea

Gitea (https://about.gitea.com).

| Key | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `url` | URL | yes |  | Address of Gitea, like https://git.example.home |
| `token` | secret reference | yes |  | Access token, from Settings &gt; Applications |

Fields for tiles (default: `notifications`, `issues`, `pulls`, `repositories`):

| Field | Label | Format | Meaning |
|---|---|---|---|
| `notifications` | Notifications | integer | Unread notifications |
| `issues` | Issues | integer | Open issues |
| `pulls` | Pull requests | integer | Open pull requests |
| `repositories` | Repositories | integer |  |

### homeassistant

Home Assistant (https://www.home-assistant.io).

| Key | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `url` | URL | yes |  | Address of Home Assistant, like http://homeassistant.example.home:8123 |
| `token` | secret reference | yes |  | Long-lived access token, from your profile &gt; Security |

Fields for tiles (default: `people_home`, `lights_on`, `automations_on`, `updates`):

| Field | Label | Format | Meaning |
|---|---|---|---|
| `people_home` | People home | integer |  |
| `lights_on` | Lights on | integer |  |
| `automations_on` | Automations on | integer |  |
| `updates` | Updates | integer | Updates waiting to install |
| `entities_unavailable` | Unavailable | integer | Entities Home Assistant cannot reach |
| `version` | Version | text |  |

History: `lights_on`, `people_home`.

### http-json

JSON endpoint.

| Key | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `url` | URL | yes |  | Address that answers JSON |
| `method` | `GET`, `POST` |  | `"GET"` |  |
| `headers` | object |  |  | Extra request headers (no secrets here) |
| `body` | string |  |  | Request body, for POST |
| `apiKey` | secret reference |  |  | Optional secret sent in a header |
| `apiKeyHeader` | string |  | `"Authorization"` | Header that carries the secret |
| `apiKeyPrefix` | string |  | `""` | Text before the secret, like "Bearer " |
| `fields` | object | yes |  | Values to show, by name |


An instance can declare more fields in its own options.

### jellyfin

Jellyfin (https://jellyfin.org).

| Key | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `url` | URL | yes |  | Address of the server, like http://jellyfin.example.home:8096 |
| `apiKey` | secret reference | yes |  | API key |
| `server` | `jellyfin`, `emby` |  | `"jellyfin"` | Which server this is |

Fields for tiles (default: `streams`, `movies`, `series`, `episodes`):

| Field | Label | Format | Meaning |
|---|---|---|---|
| `streams` | Streams | integer | Sessions playing now |
| `transcodes` | Transcodes | integer | Streams being transcoded |
| `movies` | Movies | integer |  |
| `series` | Series | integer |  |
| `episodes` | Episodes | integer |  |
| `songs` | Songs | integer |  |

History: `streams`, `transcodes`.

### mysql

MySQL (https://dev.mysql.com/doc/refman/8.4/en/performance-schema.html).

| Key | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `hostname` | string | yes |  | Server name or address |
| `port` | whole number |  | `3306` | 1 to 65535 |
| `user` | string |  | `"portalgoo_monitor"` | A user with PROCESS, REPLICATION CLIENT, SHOW DATABASES |
| `password` | secret reference |  |  | Password for that user |
| `ssl` | `disable`, `require`, `verify` |  | `"disable"` | disable, require (encrypt, no certificate check) or verify (encrypt and check the certificate) |
| `timeoutSeconds` | whole number |  | `8` | Seconds to wait for the server before calling it down. 1 to 60 |

Fields for tiles (default: `databases`, `size`, `connections`, `qps`):

| Field | Label | Format | Meaning |
|---|---|---|---|
| `databases` | Databases | integer |  |
| `size` | Size | bytes | InnoDB tablespaces on disk |
| `connections` | Connections | integer |  |
| `qps` | Queries | perSecond | Statements per second |
| `replicas` | Replicas | integer | Replicas connected |
| `uptime` | Uptime | duration |  |

History: `connections`, `qps`, `size`, `database_sizes`.

### nzbget

NZBGet (https://nzbget.com).

| Key | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `url` | URL | yes |  | Address of NZBGet, like http://server.example.home:6789 |
| `username` | secret reference |  |  | ControlUsername from NZBGet settings |
| `password` | secret reference |  |  | ControlPassword from NZBGet settings |

Fields for tiles (default: `rate`, `remaining`, `downloaded`):

| Field | Label | Format | Meaning |
|---|---|---|---|
| `rate` | Rate | bytesPerSecond | Download speed |
| `remaining` | Remaining | bytes | Left to download in the queue |
| `downloaded` | Downloaded | bytes | Downloaded since NZBGet started |
| `paused` | Paused | text |  |
| `free_space` | Free | bytes | Free space in the destination folder |

History: `rate`.

### pihole

Pi-hole (https://pi-hole.net).

| Key | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `url` | URL | yes |  | Address of Pi-hole, like http://pihole.example.home |
| `password` | secret reference |  |  | App password (or the web password). Leave empty if the API needs no login |

Fields for tiles (default: `queries`, `blocked`, `blocked_percent`, `clients`):

| Field | Label | Format | Meaning |
|---|---|---|---|
| `queries` | Queries | integer | DNS queries in the last 24 hours |
| `blocked` | Blocked | integer | Queries blocked in the last 24 hours |
| `blocked_percent` | Blocked | percent | Share of queries blocked |
| `clients` | Clients | integer | Clients seen recently |
| `domains` | Blocklist | integer | Domains on the blocklists |
| `blocking` | Blocking | text | enabled or disabled |

History: `queries`, `blocked`.

### plex

Plex (https://www.plex.tv).

| Key | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `url` | URL | yes |  | Address of the server, like http://server.example.home:32400 |
| `token` | secret reference | yes |  | X-Plex-Token |

Fields for tiles (default: `streams`, `movies`, `tv`, `albums`):

| Field | Label | Format | Meaning |
|---|---|---|---|
| `streams` | Streams | integer | People watching or listening now |
| `movies` | Movies | integer |  |
| `tv` | TV | integer | TV shows |
| `albums` | Albums | integer |  |
| `transcodes` | Transcodes | integer | Streams being converted on the fly |
| `bandwidth` | Bandwidth | bitsPerSecond | Total bandwidth of the streams |

History: `streams`, `transcodes`.

### postgres

Postgres (https://www.postgresql.org/docs/current/monitoring-stats.html).

| Key | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `hostname` | string | yes |  | Server name or address |
| `port` | whole number |  | `5432` | 1 to 65535 |
| `user` | string |  | `"portalgoo_monitor"` | A role with pg_monitor |
| `password` | secret reference |  |  | Password for that role |
| `database` | string |  | `"postgres"` | Database to connect to |
| `ssl` | `disable`, `require`, `verify` |  | `"disable"` | disable, require (encrypt, no certificate check) or verify (encrypt and check the certificate) |
| `timeoutSeconds` | whole number |  | `8` | Seconds to wait for the server before calling it down. 1 to 60 |

Fields for tiles (default: `databases`, `size`, `connections`, `tps`):

| Field | Label | Format | Meaning |
|---|---|---|---|
| `databases` | Databases | integer |  |
| `size` | Size | bytes | All databases together |
| `connections` | Connections | integer | Client connections |
| `tps` | Transactions | perSecond | Commits and rollbacks per second |
| `cache_hit` | Cache hit | percent | Reads served from memory, since the last reset |
| `replication_lag` | Behind | bytes | Replication lag in WAL bytes |
| `slots` | Slots | integer | Replication slots |

History: `connections`, `tps`, `size`, `replication_lag`, `database_sizes`.

### prowlarr

Prowlarr (https://prowlarr.com).

| Key | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `url` | URL | yes |  | Address of the app, like http://server.example.home:8989 |
| `apiKey` | secret reference | yes |  | API key, from Settings &gt; General in the app |

Fields for tiles (default: `grabs`, `queries`, `failed_grabs`, `failed_queries`):

| Field | Label | Format | Meaning |
|---|---|---|---|
| `grabs` | Grabs | integer | Releases sent to a download client |
| `queries` | Queries | integer | Searches sent to indexers |
| `failed_grabs` | Failed grabs | integer |  |
| `failed_queries` | Failed queries | integer |  |
| `indexers` | Indexers | integer | Indexers turned on |
| `indexers_failing` | Failing | integer | Indexers disabled for now after errors |

History: `grabs`, `queries`.

### proxmox

Proxmox VE (https://www.proxmox.com/en/proxmox-virtual-environment).

| Key | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `url` | URL | yes |  | Address of the Proxmox web interface, like https://pve.example.home:8006 |
| `tokenId` | string | yes |  | API token ID: user@realm!name. matches `^[^@\s]+@[^!\s]+![^\s]+$` |
| `tokenSecret` | secret reference | yes |  | API token secret (the UUID shown once when the token is made) |
| `verifyTls` | boolean |  | `true` | Check the HTTPS certificate. Turn off for an app with a self-signed certificate you can't replace |

Fields for tiles (default: `nodes`, `vms`, `containers`, `cpu`):

| Field | Label | Format | Meaning |
|---|---|---|---|
| `nodes` | Nodes | text | Nodes online of all nodes: "2/3" |
| `vms` | VMs | integer | Virtual machines running |
| `containers` | LXC | integer | LXC containers running |
| `cpu` | CPU | percent | CPU used across the online nodes |
| `ram` | RAM | percent | Memory used across the online nodes |
| `storage` | Storage | percent | Space used on available storage |
| `guests_stopped` | Stopped | integer | Guests not running (templates left out) |

History: `cpu`, `ram`, `vms`, `containers`.

### qbittorrent

qBittorrent (https://www.qbittorrent.org).

| Key | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `url` | URL | yes |  | Address of the Web UI, like http://server.example.home:8080 |
| `username` | secret reference |  |  | Web UI username (leave out if localhost needs no login) |
| `password` | secret reference |  |  | Web UI password |

Fields for tiles (default: `leeching`, `download`, `seeding`, `upload`):

| Field | Label | Format | Meaning |
|---|---|---|---|
| `leeching` | Leeching | integer | Torrents not yet complete |
| `download` | Download | bytesPerSecond |  |
| `seeding` | Seeding | integer | Complete torrents |
| `upload` | Upload | bytesPerSecond |  |
| `ratio` | Ratio | ratio | All-time share ratio |
| `free_space` | Free | bytes | Free space in the download folder |

History: `download`, `upload`.

### radarr

Radarr (https://radarr.video).

| Key | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `url` | URL | yes |  | Address of the app, like http://server.example.home:8989 |
| `apiKey` | secret reference | yes |  | API key, from Settings &gt; General in the app |

Fields for tiles (default: `wanted`, `missing`, `queued`, `movies`):

| Field | Label | Format | Meaning |
|---|---|---|---|
| `wanted` | Wanted | integer | Monitored, available, no file yet |
| `missing` | Missing | integer | Monitored with no file, released or not |
| `queued` | Queued | integer | Items in the download queue |
| `movies` | Movies | integer | Movies with a file |
| `free_space` | Free | bytes | Free space on the fullest root folder |

History: `queued`, `wanted`.

### sonarr

Sonarr (https://sonarr.tv).

| Key | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `url` | URL | yes |  | Address of the app, like http://server.example.home:8989 |
| `apiKey` | secret reference | yes |  | API key, from Settings &gt; General in the app |

Fields for tiles (default: `wanted`, `queued`, `series`):

| Field | Label | Format | Meaning |
|---|---|---|---|
| `wanted` | Wanted | integer | Monitored episodes that have aired with no file |
| `queued` | Queued | integer | Items in the download queue |
| `series` | Series | integer |  |
| `missing` | Missing | integer | Episodes with no file, aired or not, monitored or not |
| `episodes` | Episodes | integer | Episodes with a file |
| `free_space` | Free | bytes | Free space on the fullest root folder |

History: `queued`, `wanted`.

### truenas

TrueNAS (https://www.truenas.com).

| Key | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `url` | URL | yes |  | Address of TrueNAS, like https://nas.example.home |
| `apiKey` | secret reference | yes |  | API key |
| `verifyTls` | boolean |  | `true` | Check the HTTPS certificate. Turn off for an app with a self-signed certificate you can't replace |

Fields for tiles (default: `pools`, `alerts`, `apps`, `storage`):

| Field | Label | Format | Meaning |
|---|---|---|---|
| `pools` | Pools | text | Healthy pools of all pools: "2/2" |
| `alerts` | Alerts | integer | Warnings and worse, not dismissed |
| `apps` | Apps | integer | Apps running |
| `storage` | Used | percent | Space used across pools |
| `free` | Free | bytes | Free space across pools |
| `last_scrub` | Scrubbed | timestamp | The oldest of the pools’ last scrubs |

History: `storage`, `pool_used`.

### unifi

UniFi (https://ui.com).

| Key | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `url` | URL | yes |  | Address of the console or Network application, like https://192.168.1.1 |
| `username` | secret reference | yes |  | Local UniFi account (View only is enough) |
| `password` | secret reference | yes |  | Password for that account |
| `site` | string |  | `"default"` | Site name in the URL, usually "default" |
| `verifyTls` | boolean |  | `true` | Check the HTTPS certificate. Turn off for an app with a self-signed certificate you can't replace |
| `throughputPanel` | boolean |  | `false` | Show live WAN and LAN throughput on the tile |

Fields for tiles (default: `uptime`, `wan`, `wired_clients`, `wifi_clients`):

| Field | Label | Format | Meaning |
|---|---|---|---|
| `uptime` | Uptime | duration | The gateway's uptime |
| `wan` | WAN | text | Up or Down |
| `wired_clients` | Wired | integer | Wired clients |
| `wifi_clients` | Wi-Fi | integer | Wi-Fi clients |
| `wan_down` | WAN down | bitsPerSecond |  |
| `wan_up` | WAN up | bitsPerSecond |  |
| `lan_down` | LAN down | bitsPerSecond | What wired and Wi-Fi devices download |
| `lan_up` | LAN up | bitsPerSecond |  |
| `latency` | Ping | number | Latency to the internet |
| `devices_online` | Online | integer | Wired and Wi-Fi clients together |
| `gateway_cpu` | Gateway CPU | percent |  |
| `gateway_mem` | Gateway memory | percent |  |
| `gateway_temp` | Gateway temp | celsius | The hottest sensor the gateway reports |
| `devices_offline` | Offline | integer | UniFi devices (APs, switches) not online |
| `updates` | Updates | integer | UniFi devices with a firmware update waiting |

History: `wan_down`, `wan_up`, `latency`, `devices_online`, `gateway_cpu`, `gateway_mem`, `gateway_temp`.

### uptimekuma

Uptime Kuma (https://uptime.kuma.pet).

| Key | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `url` | URL | yes |  | Address of Uptime Kuma, like http://kuma.example.home:3001 |
| `slug` | string | yes |  | Status page slug: the part after /status/. matches `^[a-z0-9-]+$` |

Fields for tiles (default: `up`, `down`, `response`, `uptime`):

| Field | Label | Format | Meaning |
|---|---|---|---|
| `up` | Up | integer | Monitors up |
| `down` | Down | integer | Monitors down |
| `pending` | Pending | integer | Monitors retrying |
| `maintenance` | Maintenance | integer | Monitors in a maintenance window |
| `response` | Response | number | Average latest response time |
| `uptime` | Uptime | percent | Average uptime over 24 hours |

History: `down`, `response`.
