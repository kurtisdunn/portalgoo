# Portalgoo: specification

Portalgoo is a self-hosted dashboard for a homelab. It shows every service and machine on one page, keeps a history of each machine's resources, and opens any machine into a detailed view with charts. It is configured with YAML, set up from a settings page, themed with any [tweakcn](https://tweakcn.com) theme, and extended with plugins.

- **Repo:** https://github.com/kurtisdunn/portalgoo. Licence: AGPL-3.0 ([LICENSE](LICENSE)).
- Milestones M0 to M12 are done and released as 0.5.0; [CHANGELOG.md](CHANGELOG.md) has what came after.

## Contents

1. [Goals and non-goals](#goals-and-non-goals)
2. [Words used in this spec](#words-used-in-this-spec)
3. [Architecture](#architecture)
4. [Repository layout](#repository-layout)
5. [Configuration](#configuration)
6. [Secrets](#secrets)
7. [Authentication](#authentication)
8. [Integrations](#integrations)
9. [Plugins](#plugins)
10. [The host agent](#the-host-agent)
11. [Metrics history](#metrics-history)
12. [Database layer](#database-layer)
13. [Dashboard UI](#dashboard-ui)
14. [The machine view](#the-machine-view)
15. [Charts](#charts)
16. [Themes](#themes)
17. [Settings UI](#settings-ui)
18. [Homepage importer](#homepage-importer)
19. [Search: ask the homelab](#search-ask-the-homelab)
20. [Docker discovery](#docker-discovery)
21. [Alerts](#alerts)
22. [Status page](#status-page)
23. [Actions](#actions)
24. [Setup wizard](#setup-wizard)
25. [API](#api)
26. [Deployment](#deployment)
27. [Logging and write budget](#logging-and-write-budget)
28. [Security](#security)
29. [Testing](#testing)
30. [Milestones](#milestones)
31. [Open questions](#open-questions)

## Goals and non-goals

**Goals**

- One page answers "is anything wrong?" and "what's everything doing?", on a phone and a laptop.
- Click any machine for its full story: live numbers, history up to a year, containers, disks, network, backups, power.
- Everything can be set up from a settings page, and everything the settings page does is also a YAML file you can keep in git.
- Any tweakcn theme works, pasted in. Ships with **Default**; plugins can add more.
- Integrations for the common self-hosted apps, each a small typed module that's easy to add.
- Runs from one Docker Compose file, on SQLite with zero setup, or on Postgres or MySQL.
- Light on the machines it watches and on the database it writes to (see [the write budget](#logging-and-write-budget)).
- Replace the usual pair of a start page and a separate monitor (Homepage beside Beszel, say) with one app. That pair is the first audience for the public release, and the [Homepage importer](#homepage-importer) is their way in.

**Added after v1**

- Alerting and notifications: M9 (see [Alerts](#alerts)).
- A status page, and two actions for admins (wake a machine, restart a container): M10 (see [Status page](#status-page) and [Actions](#actions)). Everything else stays read-only.

**Non-goals**

- Log aggregation. Portalgoo shows metrics, not logs.
- Multi-tenant hosting. One install, one household.
- Runtime-loaded third-party code. Plugins are bundled at build time in v1 (see [Plugins](#plugins)).

## Words used in this spec

| Word | Meaning |
|---|---|
| **Host** | A machine Portalgoo watches: a server, a NAS, a Mac. Has an agent, or is only pinged |
| **Agent** | `portalgoo-agent`, a small program on a host that sends its metrics to Portalgoo every minute |
| **Integration** | A built-in connector to an app (Sonarr, Plex, UniFi). You add an *instance* of it with a URL and a key |
| **Instance** | One configured copy of an integration: "Sonarr at http://127.0.0.1:8989" |
| **Tile** | A card on the dashboard. Usually shows one instance: icon, name, status dot, up to four numbers |
| **Group** | A titled set of tiles ("Download bay") |
| **Widget** | Anything else on the page that isn't a tile: the health row, the fleet row, a hero scene |
| **Plugin** | A package that adds integrations, widgets, collectors, themes or assets: a house's own cards and art, say |
| **Theme** | Colours, fonts, radius and shadows, in tweakcn's CSS-variable format |
| **Series** | One metric over time for one host or instance: "NAS CPU %" |

## Architecture

```
                         Browser (Next.js app, shadcn/ui, Recharts)
                                   |  HTTPS (behind the user's reverse proxy)
                     +-------------+----------------+
                     |        portalgoo container      |
                     |  web: Next.js server         |  <-- config/ (YAML, themes) read + written
                     |  worker: scheduler process   |
                     +------+----------------+------+
                            |                |
             SQL (Kysely)   |                |  HTTP polls to integrations
     Postgres | MySQL | SQLite               |  (Sonarr, Plex, UniFi, ...)
                            ^
                            | HTTPS POST /api/agent/v1/ingest  (token per host)
              +-------------+-------------+---------------+
          portalgoo-agent  portalgoo-agent  portalgoo-agent    portalgoo-agent
          (Linux)       (Linux)       (macOS)         (macOS 10.13 build)
```

**One container, two processes.** The image starts both from a small entrypoint:

- **web**: the Next.js standalone server. Pages, the API, the settings UI, agent ingest.
- **worker**: a plain Node process sharing the same packages. It polls integrations for history, rolls up and prunes metrics, checks whether hosts have gone quiet, and runs scheduled health checks. Only one worker may run per database; it takes a lease row in `jobs_lease` to enforce that.

**When the database goes away.** A database that restarts (an update on its host) must not take Portalgoo down with it. A pooled connection the server closes is logged and replaced on the next query. At start, the web and the worker wait for the database for as long as it takes when the error is one waiting can fix (refused, unreachable, starting up, shutting down), logging the first failure, a reminder every 5 minutes and the recovery. Any other error (a wrong password, a failed migration) is reported at once. Pages wait while the web is starting; a start that fails is tried again on the next request rather than leaving the server broken.

Why a separate worker: Next.js route handlers and server components are request-scoped, and background timers inside them are unreliable across hot reloads and serverless-style restarts. A plain process with `setInterval` and a lease is boring and predictable.

**Live data flow for a tile.** The browser asks `/api/tiles/:id` every 15 s (configurable) while the tab is visible. The server calls the integration's `fetchStats()` through a per-instance cache (default TTL 15 s, so ten open tabs still make one upstream call). Nothing is stored unless the integration declares history metrics.

**Live data flow for a host.** The agent pushes one batch a minute. The server writes the samples, updates `hosts.last_seen` and the latest snapshot (kept in memory and in `host_snapshots`), and the dashboard reads the snapshot.

### Tech stack

Pinned to versions current on 1 Dec 2026. Bump deliberately.

| Part | Choice | Why |
|---|---|---|
| Framework | Next.js 16 (App Router, Turbopack), React 19, TypeScript strict. Cache Components off | Asked for; server components keep secrets server-side. Every page depends on the session and live config, so there's no static shell worth prerendering |
| UI | shadcn/ui on Tailwind CSS 4, Radix primitives, lucide icons | Asked for; tweakcn themes target exactly these tokens |
| Charts | Recharts 3 through shadcn's `chart` component | It's what shadcn charts are; themes' `--chart-1..5` flow straight in |
| Data fetching | TanStack Query 5 | Polling, pause when hidden, stale-while-revalidate |
| Layout editing | dnd-kit | Accessible drag and drop, keyboard support |
| Validation | Zod 4 | One schema gives runtime checks, TS types and JSON Schema |
| YAML | `yaml` (eemeli) | Its Document API keeps comments and order when the settings UI writes a file back |
| Database | Kysely 0.29 with `pg`, `mysql2`, `better-sqlite3` | One query builder and one migration set for all three, dialect picked at runtime |
| Auth | Better Auth 1.7 | Email+password, OIDC, sessions; has a Kysely adapter for all three dialects |
| Logging | pino (JSON lines) | Structured, levels, cheap |
| Monorepo | pnpm 12 workspaces + Turborepo | Fast installs, cached builds |
| Agent | Go (see [the agent](#the-host-agent) for the version split) | One static binary per platform |
| Tests | Vitest, Playwright, Go's `testing` | |

## Repository layout

```
portalgoo/
  apps/
    web/                    Next.js app (pages, API routes, settings UI); shadcn components in src/components/ui
    worker/                 scheduler process (history polls, rollups, prune, host liveness)
    cli/                    the `portalgoo` command (generate-key, rotate-key, migrate, check-config, schema, agent-schema, dev-setup)
  packages/
    core/                   config schema + loader + writer, secrets crypto, theme engine, logger, and the shared
                            contracts: integration, status, format, plugin, agent-protocol, testing (fake integration)
    db/                     Kysely setup, dialect selection, migrations, secrets store, leases, layout overrides
    auth/                   Better Auth on the shared connection: options, migrations, first admin
    ui/                     chart components, tile and card primitives (from M2; shadcn's own components stay in apps/web)
    integrations/           one folder per built-in integration (sonarr/, radarr/, plex/, ...)
    importer-homepage/      Homepage YAML -> Portalgoo YAML
  plugins/
    <plugin>/               bundled plugins (example-pack); private ones are copied in when building an image
  agent/                    Go module: portalgoo-agent
  themes/                   default.css (tweakcn format plus Portalgoo extensions); plugin themes live in their plugin
  config.example/           a small generic example config, used by tests and the docs
  config.starter/           the empty config a new install starts from (Docker's first start, `portalgoo dev-setup`)
  docker/                   Dockerfile, entrypoint, compose.yaml, compose.postgres.yaml, test-databases.compose.yaml
  docs/                     user docs (install, config reference, writing an integration)
  SPEC.md  CLAUDE.md  CONTRIBUTING.md  README.md
```

## Configuration

### Files

Everything lives in one directory, `PORTALGOO_CONFIG_DIR` (default `/config` in Docker, `./config` in dev). Each file is optional; a missing file means defaults.

| File | Holds |
|---|---|
| `portalgoo.yaml` | Site settings: title, theme, auth, history retention, enabled plugins, polling intervals |
| `hosts.yaml` | Machines: name, role, links, schedule (when it's meant to be asleep), which agent token it uses |
| `integrations.yaml` | Integration instances: type, URL, secret references, options |
| `dashboard.yaml` | What's on the page: widgets, groups, tiles, order, sizes |
| `themes/*.css` | Imported themes (tweakcn CSS) |
| `assets/` | User images and icons, served at `/assets/...` |

Integrations are split from tiles on purpose: one Plex instance can feed a tile, a health check and a history chart without repeating its URL and key.

All files accept `.yaml`, `.yml` or `.json`. Environment variables can be referenced anywhere a string goes: `${PORTALGOO_PUBLIC_URL}`.

### Schema

Every file is validated with Zod in `packages/core/config`. The same schemas generate JSON Schema files published at `/schema/<file>.json` and in `docs/schema/`, so editors autocomplete with a `# yaml-language-server: $schema=...` line. A plugin's integrations add their option schemas to the union, so autocomplete covers them too.

An invalid file never takes the dashboard down: Portalgoo keeps the last valid config, shows a banner to admins ("dashboard.yaml line 14: `span` must be 1 to 4. Showing the last working version."), and logs the error once.

### Examples

`portalgoo.yaml`
```yaml
title: Home lab
description: Everything running at home
theme: default               # a file in themes/ or a built-in name
colorScheme: system          # system | light | dark (the header switch overrides per browser)
auth:
  publicView: false          # true = anyone who can reach it can view; settings still need admin
  oidc:
    enabled: false           # see "Authentication" for issuer, clientId, clientSecret and group mapping
history:
  raw: 2d                    # 1-minute samples
  medium: 90d                # 15-minute rollups
  long: 365d                 # hourly rollups
  postgresUnloggedRaw: true  # see "Logging and write budget"
polling:
  tiles: 15s
  integrationHistory: 60s
plugins: []
```

`hosts.yaml`
```yaml
hosts:
  - id: server
    name: Server
    role: Docker host, Home Assistant VM, reverse proxy
    icon: server
    links:
      - { label: Docs, url: https://wiki.example.home/hosts/server }
      - { label: Cockpit, url: https://cockpit.example.home }
    agent: true
  - id: nas
    name: NAS
    role: Media drives, backups
    agent: true
    schedule:
      asleep: ["00:00-12:00"]   # off on purpose; shows grey "Asleep until 12:00", never red
  - id: old-mac
    name: Old Mac
    agent: true
    schedule:
      sleepsOnIdle: true         # any silence is "Asleep", shows "last seen"
  - id: router
    name: Router
    agent: false
    ping: 192.168.1.1            # no agent: up/down from ICMP only
```

`integrations.yaml`
```yaml
integrations:
  - id: sonarr
    type: sonarr
    url: http://127.0.0.1:8989
    apiKey: { secret: sonarr_api_key }
  - id: postgres
    type: postgres
    host: db.example.home
    user: portalgoo_monitor
    password: { secret: pg_monitor }
    history: [connections, tps, size, database_sizes]
```

`dashboard.yaml`
```yaml
widgets:
  - type: health
  - type: fleet
groups:
  - name: Downloads
    icon: tray-arrow-down
    tiles:
      - integration: sonarr
        href: https://sonarr.example.home
        fields: [wanted, queued, series]
      - integration: radarr
        fields: [wanted, missing, queued, movies]
        span: 2                  # pinned in YAML: the layout editor can't change it
  - name: Workshop
    tiles:
      - name: Handbook           # a tile with no integration: a link with a status check
        href: https://wiki.example.home
        icon: book-open
        check: { http: https://wiki.example.home }
footer:                          # optional links under the groups
  - { label: Handbook, url: https://wiki.example.home }
```

### Layout: YAML and the editor

There's a drag-and-drop editor, and YAML wins. Precisely:

- The editor stores its changes (group order, tile order, tile span, collapsed groups) in the `layout_overrides` table, not in YAML. Overrides are keyed by YAML position: `group:<g>` and `tile:<g>.<t>` (indexes in `dashboard.yaml`), the same ids the tile API uses. Adding or removing a group or tile in YAML shifts the positions after it, so the layout editor's overrides for those may land on a neighbour; Reset clears them.
- A tile spans 1 to 8 columns, and a group is as wide as its widest tile's span; both are capped at `maxColumns`, so a span equal to `maxColumns` fills the row.
- The rendered layout is: YAML order and values, then overrides applied **only for properties the YAML doesn't set**. A tile whose YAML says `span: 2` or a group with `order: 1` is pinned; the editor shows a lock on it and explains "Set in dashboard.yaml".
- Settings has **Write layout to YAML**, which folds the overrides into `dashboard.yaml` (keeping comments) and clears them. Order is written by reordering the `groups` and `tiles` lists, not by adding `order:` keys (which would pin them), and spans as `span:`. **Reset layout** drops them.
- Adding or removing tiles is a config change, so the settings UI writes it to `dashboard.yaml` directly.

### Loading, watching, writing

- `packages/core/config/load.ts` reads all files, resolves `${ENV}`, validates, merges plugin defaults and returns one typed `PortalgooConfig`.
- The web and worker processes each watch the directory (chokidar, debounced 300 ms) and reload on change. Valid changes apply without a restart.
- The settings UI writes through `packages/core/config/write.ts`: parse with `yaml`'s Document API, change the node, keep comments, write to a temp file, fsync, rename. A write is refused when the file changed on disk since the form was loaded (compare a content hash), with "dashboard.yaml changed while you were editing. Reload to see the new version."
- If the config directory is read-only (mounted from git with `:ro`), the settings UI shows every form read-only, with a note saying where the config comes from. Layout overrides still work because they live in the database.

## Secrets

- Secrets never go in YAML. YAML refers to them: `apiKey: { secret: sonarr_api_key }`.
- A secret resolves from, in order: the environment variable `PORTALGOO_SECRET_SONARR_API_KEY`, then the `secrets` table.
- The `secrets` table stores `name`, `ciphertext`, `nonce`, `created_at`, `updated_at`. Encryption is AES-256-GCM with a key from `PORTALGOO_SECRET_KEY` (32 bytes, base64). The key is required to start; `portalgoo generate-key` prints one. Rotating: `portalgoo rotate-key --old ... --new ...` re-encrypts every row in one transaction.
- The settings UI can set or replace a secret but never shows it back. It shows "Set, last changed 1 Dec 2026", or "From environment".
- Secrets are only decrypted in the server process that needs them, never sent to the browser, never logged. pino redaction paths cover `*.apiKey`, `*.password`, `*.token`, `authorization`.

## Authentication

Better Auth with the Kysely adapter, so its tables live in the same database. They're prefixed `auth_` (`auth_user`, `auth_session`, `auth_account`, `auth_verification`) so they never clash with other tables in a shared database, and Better Auth's own migrator creates and updates them at startup, after Portalgoo's migrations. Telemetry is switched off. Sign-up is closed: users only come from `/setup` (the first admin) and, later, an admin.

- **First run:** with no users, every page redirects to `/setup`, which creates the first admin (name, email, password). The setup route then closes for good.
- **Roles:** `admin` (everything) and `viewer` (dashboard and machine views only). Settings, secrets and agent tokens are admin-only, enforced in the route handlers and server actions, not only by hiding buttons.
- **Public view:** `auth.publicView: true` lets anyone who can reach the site see the dashboard without logging in. Machine views and settings still follow roles. Default `false`.
- **Invites:** an admin adds someone in Settings > Users (name, email, role). Portalgoo creates the account and shows a link, `<PORTALGOO_PUBLIC_URL>/invite/<code>`, for the admin to send themselves (Portalgoo sends no email). The link works once, for 7 days, and sets the account's password; only a SHA-256 hash of its token is stored (in `auth_verification`). **Password link** issues a new one for an existing user, which replaces any earlier link, doubles as a password reset and signs the user out everywhere when used.
- **Users and roles:** admins change roles and remove users in Settings > Users. There is always at least one admin: demoting or removing the last one is refused in `@portalgoo/auth`, below the UI, with changes to admins serialised through a lease. Removing a user deletes their sessions, sign-in methods and invite.
- **OIDC:** optional, via Better Auth's generic OAuth plugin (Authentik, Authelia, Keycloak, Google). Config in `portalgoo.yaml` with the client secret as a secret reference:
  ```yaml
  auth:
    oidc:
      enabled: true
      name: Authentik                  # the button says "Sign in with Authentik"
      issuer: https://auth.example.home/application/o/portalgoo/
      clientId: portalgoo
      clientSecret: { secret: oidc_client_secret }
      scopes: [openid, profile, email, groups]   # the default; drop groups for providers that reject it
      groupsClaim: groups              # the default
      adminGroups: [portalgoo-admins]
      viewerGroups: [family]
  ```
  Register `<PORTALGOO_PUBLIC_URL>/api/auth/callback/oidc` as the redirect URI. Discovery comes from `<issuer>/.well-known/openid-configuration`; ID tokens are checked against the provider's keys, with PKCE, state and nonce. Group mapping runs at every SSO sign-in: with `adminGroups` and `viewerGroups` both empty, anyone the provider signs in gets a viewer account (only sensible with a provider that has its own access rules, never plain Google); otherwise only members of those groups may sign in, and someone removed from the groups is refused at their next sign-in. With `adminGroups` set, members are admins and everyone else a viewer, except that SSO never demotes the last admin (it logs a warning instead). An SSO sign-in whose email matches an existing account, such as an invited one, links to it, but only when the provider says the email is verified (`email_verified`); otherwise it's refused, so nobody can take over an account by setting their email at the provider. A config or client secret change rebuilds auth without a restart (whatever writes secrets calls `runtime().reloadAuth()`; Settings > Keys and passwords must when it's built); a missing client secret turns SSO off with a note in Settings > Users.
- **Sessions:** HTTP-only, `Secure`, `SameSite=Lax` cookies, 30-day rolling.
- **Agent tokens** are a separate mechanism (see below) and never grant UI access.
- **Login throttling:** 10 sign-in attempts per address per 15 minutes, then a wait (Better Auth's rate limiter counts attempts, not only failures). The address comes from `X-Forwarded-For`, so Portalgoo must sit behind a proxy that sets it. In memory, because there's one web process.
- **Session key:** derived from `PORTALGOO_SECRET_KEY` (HKDF, purpose `session`), so rotating the key also signs everyone out.
- **Origins:** sign-in only accepts requests from `PORTALGOO_PUBLIC_URL` and `PORTALGOO_TRUSTED_HOSTS`. Open Portalgoo at one of those addresses.

## Integrations

An integration is a TypeScript module that knows how to talk to one kind of app. Built-ins live in `packages/integrations/<type>/`; plugins can add more.

### The contract

```ts
// packages/core/src/integration.ts (import from '@portalgoo/core/integration')
export default defineIntegration({
  type: 'sonarr',                    // slug, unique across built-ins and plugins
  name: 'Sonarr',
  icon: 'sonarr',                    // asset path or a known icon name
  category: 'media',                 // media | downloads | network | home | dev | data | system | other
  docsUrl: 'https://sonarr.tv',
  options: z.object({                // Zod object: drives the settings form and the JSON Schema
    url: z.string().url(),
    apiKey: secretOption('API key'), // written { secret: name } in YAML
  }),
  secrets: ['apiKey'],               // which options are secret references
  fields: {                          // every value a tile can show
    wanted: { label: 'Wanted', format: 'integer' },
    freeSpace: { label: 'Free', format: 'bytes' },
  },
  defaultFields: ['wanted'],         // up to four, from fields
  history: { queued: { aggregate: 'max' } },  // fields worth keeping over time
  cacheTtlMs: 15_000,                // optional, default 15 s
  async test(ctx) { return { ok: true, message: 'Connected to Sonarr 4.0.12', version: '4.0.12' } },
  async fetchStats(ctx) { return { status: 'up', fields: { wanted: 12, freeSpace: 212e9 } } },
  detail: SonarrPanel,               // optional richer panel when a tile is opened (gets only stats)
})
```

- `defineIntegration` checks the definition once at import: the type is a slug, secrets are options, `defaultFields` are at most four known fields, history keys are fields (or `perItem`), and no option uses a common key.
- **Common keys** on every instance in `integrations.yaml`: `id`, `type`, `host` (the host it runs on), `name` (defaults to the integration's name) and `history` (which of the integration's history keys to keep; default all). Everything else is the integration's own options, checked by the registry's `parseInstance`.
- **Field formats** are the names in `packages/core/format`: `number`, `integer`, `percent`, `bytes`, `bytesPerSecond`, `bitsPerSecond`, `perSecond`, `celsius`, `duration`, `timestamp`, `ratio`, `text`. A field's `unit` adds a word for `number`, `integer` and `perSecond` ("12 tx/s").
- **Stats:** `{ status: 'up' | 'degraded' | 'down', fields, items?, detail?, data? }`. A field the module couldn't read is `null` and shows as "–". `items` holds per-item numbers (per-database sizes) for history marked `perItem`, stored as one series per item (`database_sizes.app`). `data` feeds the detail panel and reaches the browser, so it must hold no secrets.
- **Ctx** gives the module `options` (secret options still as references), `secrets` (resolved strings), `fetch` (the safe fetch below), `fetchJson` (throws on non-2xx, parses JSON), a pino `log` scoped to `{ integration, instance }`, a per-instance `cache` (`get`, `set`, `getOrSet` with shared in-flight calls), and an abort `signal`. Modules never read env vars or the database directly.
- **The safe fetch:** timeout over the whole exchange (default 8 s), a 2 MB response limit checked while reading, redirects followed only to the same hostname (http to https is fine) and at most five. Failures throw a `FetchError` whose message is fit for a tooltip: "No answer from http://127.0.0.1:8989 after 8 s", "http://a redirected to another host (b); not followed". Messages show the URL without credentials or query string.
- **Per-instance fields:** an integration whose fields come from its options (http-json's `fields:`) adds `fieldsFor(options)`; everything that lists fields (tiles, the field picker) reads `fieldDefsFor(def, options)`.
- **Self-signed certificates:** the safe fetch takes an undici `dispatcher` together with undici's own `fetch` (the one built into Node only accepts a dispatcher from its own undici version). Integrations for apps that often run with self-signed certificates (UniFi, Cockpit) offer `verifyTls` (default `true`); `false` uses an agent that skips the certificate check for that instance only.
- **Plain checks:** HTTP is up for any answer below 400, 401 and 403 (a login wall), and a redirect to another host (an SSO login page); a large error page is judged by its status. TCP is up when the port accepts. Ping runs the system `ping` (`ping6` for IPv6 on macOS).
- **Registry:** `createRegistry()` with `register`, `get`, `require`, `list`, `parseInstance` and `optionsJsonSchema`. Built-ins and enabled plugins' integrations share one registry; a duplicate type is refused.
- **Testing:** `@portalgoo/core/testing` exports `fakeIntegration` (every field format, modes `up`, `degraded`, `down`, `throw`, `slow`, optional real HTTP) and `createTestCtx(def, { options, secrets, fetch })`, so the UI and the tile route can be built before the real integrations.

### Status from integrations

`fetchStats` returns a status, and the tile's dot follows it. If it throws or times out, the tile shows **Down** with the reason in its tooltip ("No answer from http://127.0.0.1:8989 after 8 s"); `safeFetchStats` does this wrapping. A tile can also have a plain `check` (HTTP status, TCP port, ping) with no integration.

The status vocabulary lives in `packages/core/status`: services are `up`, `degraded`, `down`, `asleep` or `unknown` (no result yet). A service on a host that is asleep shows **Asleep**, not Down (`tileStatus`), because off on purpose is never red. Rolling several into one (a health card) takes the worst, in the order down, degraded, unknown, asleep, up. `unknown` uses the asleep colour.

### v1 integrations

| Type | Default fields | Other fields | History |
|---|---|---|---|
| `sonarr` | wanted, queued, series | missing, episodes, disk free | queued, wanted |
| `radarr` | wanted, missing, queued, movies | disk free | queued, wanted |
| `prowlarr` | grabs, queries, failed grabs, failed queries | indexers, indexers failing | grabs, queries |
| `qbittorrent` | leeching, download, seeding, upload | ratio, free space | download rate, upload rate |
| `nzbget` | rate, remaining, downloaded | paused, free space | rate |
| `plex` | streams, movies, tv, albums | transcodes, bandwidth | streams, transcodes |
| `homeassistant` | people home, lights on, automations on, updates | entities unavailable, version | lights on, people home |
| `unifi` | uptime, WAN, wired clients, Wi-Fi clients | WAN down/up, LAN down/up, latency, devices online | WAN down/up, latency, clients |
| `gitea` | notifications, issues, pull requests, repositories | | |
| `cockpit` | (link and status only) | | |
| `postgres` | databases, size, connections, transactions/s | cache hit %, replication lag, slots | connections, tps, size, per-database sizes |
| `mysql` | databases, size, connections, queries/s | replicas connected, uptime | connections, qps, size, per-database sizes |
| `docker` | running, stopped, total | per-container CPU/RAM (from the agent) | running count |

The UniFi integration's throughput: WAN down/up is the gateway's receive/transmit; LAN adds wired and Wi-Fi transmit. Its throughput panel refreshes every 10 s while visible.

Database integrations read with a monitoring-only login (Postgres `pg_monitor` role, MySQL `PROCESS, REPLICATION CLIENT, SHOW DATABASES`).

### Added before the public release (M8)

The apps most homelabs run that the v1 list doesn't cover. Each one reads with the least access its API allows (an API token with audit or read-only rights where there is one).

| Type | Default fields | Other fields | History |
|---|---|---|---|
| `proxmox` | nodes online, VMs running, LXC running, CPU | RAM, storage used, guests stopped; a guests table in the machine view | CPU, RAM, VMs and LXC running |
| `pihole` | queries (24 h), blocked, blocked %, clients | domains on blocklists, blocking on or off | queries, blocked |
| `adguard` | queries, blocked, blocked %, avg. response | protection on or off, rules | queries, blocked, response |
| `jellyfin` | streams, movies, series, episodes | transcodes, songs; a playing-now table | streams, transcodes |
| `uptimekuma` | up, down, avg. response, uptime (24 h) | pending, maintenance; a monitors table | down, response |
| `truenas` | pools healthy, alerts, apps running, storage used | free space, oldest last scrub; pools and alerts tables | storage used, used per pool |

Emby shares Jellyfin's API and uses the `jellyfin` type with `server: emby`. Pi-hole is version 6 or later (its REST API with an app password; Pi-hole 5's api.php isn't supported); Portalgoo keeps one session and reuses it, so it holds one of Pi-hole's limited API seats. `uptimekuma` reads one status page's public JSON, so it needs no key: a monitor that's down makes the instance "needs a look" with the monitors named, which is how the `services` health card shows them. `truenas` uses the REST API v2.0, which TrueNAS 25.04 marks deprecated in favour of its JSON-RPC websocket API; moving to that is a follow-up once REST goes. The Homepage importer maps all six (Emby to `jellyfin`). Their icons are Portalgoo's own placeholders until brand marks are added.

### Adding an integration (contributor path)

`pnpm portalgoo new-integration <type>` scaffolds the folder: `index.ts` with the definition, `fixtures/` with recorded JSON responses, `index.test.ts` that runs `fetchStats` against the fixtures, and an icon. CI refuses an integration without fixtures and tests.

## Plugins

A plugin is a workspace package (later an npm package) that exports a manifest.

```ts
export default definePlugin({
  id: 'house-pack',
  name: 'House pack',
  version: '0.1.0',
  integrations: [solarInverter],                        // new integration types
  widgets: { hero: HouseHero, 'health-house': HouseHealth }, // rendered as "house-pack/hero"
  collectors: [],                                      // server-side jobs run by the worker
  themes: [{ id: 'house', name: 'House', css: './themes/house.css' }],
  assets: './assets',                                   // served at /plugins/house-pack/...
  fonts: [{ family: 'Nunito', src: './assets/fonts/nunito.woff2' }], // served from assets
  migrations: [],                                       // own tables, prefixed plugin_house_pack_
})
```

- **v1: bundled.** Plugins in `plugins/` are compiled into the image. `portalgoo.yaml`'s `plugins:` list turns them on. A plugin that isn't on contributes nothing: no routes, no widgets, no jobs.
- **Later: npm.** Users build their own image: `FROM portalgoo` then `RUN portalgoo add-plugin <pkg>`. No runtime loading of arbitrary code into a running server.
- **Isolation rules:** a plugin's tables are prefixed `plugin_<id>_`. Its assets are under `/plugins/<id>/`. Its widgets get the same props as built-in ones and can't reach the database except through the API passed to them.
- **Manifest details** (`packages/core/src/plugin.ts`): `definePlugin` checks the id, semver version, slug names for widgets, collectors and themes, collector `every` durations, unique migration names, and that every path stays inside the plugin folder. Paths are relative to the plugin package's root, which the build's list of bundled plugins supplies (`{ manifest, root }`). A widget is a component or `{ component, options, label }`, where `options` is a Zod schema checked against its `dashboard.yaml` entry. Widgets get `WidgetProps`: `type`, `key`, `options` and `api.getJson(path)` for `/api` routes. Collectors are `{ id, every, run(ctx) }`, run by the worker with `ctx.writeSamples` and `ctx.writeEvent` (one batch per run). Migrations are `{ name, up(db), down?(db) }`, recorded as `<plugin>/<name>`.
- **Loading:** `loadPlugins(bundled, enabled, builtinIntegrations)` returns one integration registry plus the widgets, collectors, themes, fonts and migrations of the plugins that are on. An unknown plugin name or a clashing integration type is a config problem shown in the banner, never a crash. The list of bundled plugins is `@portalgoo/plugins-bundled`, generated from the folders in `plugins/` by `scripts/plugins.mts`, and the loader is `pluginLoader()` in `@portalgoo/integrations/plugins`, used by both the web process and the worker, so tiles, settings and history polling see the same integration types; the web registry follows `plugins:` in portalgoo.yaml without a restart.

### A house's own pack

A household can keep what only it has in a private plugin: an illustrated hero widget, health cards worded and ruled for that house, an integration for a home-made service, its theme, fonts and art, and agent collectors for its own hardware. Core ships the generic versions: the `health` widget (services up, backups from systemd timers or restic, power from batteries or a UPS, mounts present) and the `fleet` widget. A private pack lives in a repo of its own and is copied into `plugins/` when that household builds its image ([docs/plugins.md](docs/plugins.md#keeping-a-plugin-private)).

## The host agent

`portalgoo-agent` runs on each machine and pushes metrics to Portalgoo. Push, not pull, so Portalgoo never needs SSH keys or open ports on the hosts.

### Builds

Go 1.21 and later don't run on macOS 10.13 (Go 1.20 was the last release for High Sierra and Mojave). Plenty of old Macs in homelabs still run it. So:

| Target | Go version | Notes |
|---|---|---|
| linux/amd64, linux/arm64, linux/arm (v7) | current stable | static, `CGO_ENABLED=0` |
| darwin/arm64, darwin/amd64 | current stable | The current Go release's minimum (macOS 13 for Go 1.27). Built with cgo on a Mac |
| darwin/amd64 "legacy" | Go 1.20.x | macOS 10.13 to 10.15. Code stays within Go 1.20's language and standard library, enforced by a CI job that builds with 1.20 |
| windows/amd64, windows/arm64 | current stable | static, `CGO_ENABLED=0`. Runs as a Windows service through `golang.org/x/sys/windows/svc` |

Dependencies are kept small: `gopsutil` v3.24.5 (the last v3, builds with Go 1.20; pulls `golang.org/x/sys` v0.20.0) and `gopkg.in/yaml.v3` v3.0.1 for the config; the standard library for HTTP, gzip and JSON. `agent/build.sh` builds every target into `agent/bin/`. The macOS builds use cgo (gopsutil reads CPU times, disk I/O and SMC temperatures through IOKit, and the sleep notice uses `IORegisterForSystemPower`), so they're built on a Mac; the legacy build sets `-mmacosx-version-min=10.13`. Apple Silicon reports no CPU temperature through gopsutil v3, so `temp.cpu` is missing there; Intel Macs and Linux have it.

### Install

- Linux: a `.tar.gz` with the binary, a systemd unit (`portalgoo-agent.service`, `DynamicUser=yes` where possible, `ProtectSystem=strict`) and an example config. Also a Docker image for container hosts, with `/proc`, `/sys` and the Docker socket mounted read-only.
- macOS: the binary, a launchd plist (`/Library/LaunchDaemons/dev.portalgoo.agent.plist` for system-wide disk and battery access), and an example config.
- Windows: `portalgoo-agent-<version>-windows-<amd64|arm64>.zip` with `portalgoo-agent.exe`, `install.ps1` (`agent/install/install-windows.ps1`) and the example config. `install.ps1 -Server <url> -Token <token> [-Ca <file>]`, elevated, installs the `portalgoo-agent` service (LocalSystem, automatic, restart on failure) with the binary in `C:\Program Files\portalgoo-agent` and the config at `C:\ProgramData\portalgoo-agent\config.yaml` (Administrators and SYSTEM only; only `server`, `token` and `caFile` change on a rerun). Under the service manager the agent logs to `portalgoo-agent.log` beside the config and treats a stop request like SIGTERM (a `stopping` event, then a flush). `-Uninstall` removes it all; `-NoStart` installs without starting. The Add host page doesn't show Windows commands yet.
- `agent/package.sh` packs the builds into `portalgoo-agent-<version>-linux-<amd64|arm64|armv7>.tar.gz` and `portalgoo-agent-<version>-macos.tar.gz` (all three macOS builds), each unpacking to `portalgoo-agent/` with an `install.sh` for its OS (`agent/install/install-linux.sh`, `install-macos.sh`), the unit or plist, and the example config. `sudo ./portalgoo-agent/install.sh --server <url> --token <token> [--ca <file>]` installs the binary to `/usr/local/bin`, writes or updates the root-only config (only `server`, `token` and `caFile` are touched on a rerun), and starts the service. On Linux it keeps only the `docker` and `libvirt` groups the host has in the unit (systemd refuses missing ones); on macOS it picks the build for the Mac (13 and later: the current build for its CPU; 10.13 to 12: the legacy build, under Rosetta on Apple Silicon) and clears the quarantine flag. `--uninstall` removes everything; `--no-start` installs without starting.
- The settings page's **Add a machine** shows these commands for Linux, macOS, Windows and Docker with the URL and token filled in and shell-quoted (`installCommands()`, returned by `createHostToken`), and turns green when the token is first used. Archive names carry the agent version from `agent/VERSION` (the one `build.sh` stamps into the binaries; `PORTALGOO_AGENT_VERSION` overrides it on the server). When Portalgoo is on HTTPS with a private CA (the server has `NODE_EXTRA_CA_CERTS`), the commands add `--ca ca.crt` (Docker: the file mounted and `PORTALGOO_AGENT_CA_FILE`) with a note to copy the CA certificate over first.

### Config (`/etc/portalgoo-agent.yaml` or `~/Library/Application Support/portalgoo-agent/config.yaml`)

```yaml
server: https://portalgoo.example.home
token: hgr_ag_...          # per host; created in Settings > Machines
caFile: /etc/portalgoo-agent/root-ca.crt   # optional, for private CAs
interval: 60s              # how often a batch is sent
sample: 15s                # how often counters are read inside a batch (averaged)
disks: [/, /var/lib/pgsql, /var/lib/mysql]   # optional; default = all real local filesystems (not NFS/SMB; on macOS, / stands for the APFS container)
containers: true           # read the Docker socket if present; or a socket proxy URL (http://socket-proxy:2375)
libvirt: true              # report VM states if virsh is present
units: [backup]            # systemd units: <name>.service result, last run, and <name>.timer next run
smart: true                # disk health with smartctl, hourly (M8)
gpu: true                  # GPU readings (M8)
actions: false             # let admins restart containers from Portalgoo (M10)
collectors:                # custom: a command printing one JSON object
  - name: raid
    command: [/usr/local/libexec/portalgoo/raid-status.sh]
    every: 5m
    timeout: 10s
```

### What it collects

| Metric | Key | Unit |
|---|---|---|
| CPU used | `cpu.percent` | % (average over the minute, from 15 s samples) |
| Load | `cpu.load1`, `cpu.load5` | |
| Memory | `mem.total`, `mem.used`, `mem.available`, `mem.cached`, `swap.used` | bytes |
| Temperature | `temp.cpu` (max of package/core sensors) | °C |
| Disks | `disk.<mount>.total`, `.used`, `.free` | bytes |
| Disk I/O | `diskio.read_bps`, `diskio.write_bps`, `diskio.busy_percent` | bytes/s, % |
| Network | `net.rx_bps`, `net.tx_bps` (physical interfaces only; skips lo, docker, veth, bridges, tailscale) | bytes/s |
| Battery | `battery.percent`, `battery.on_ac` | %, 0/1 |
| Uptime | `uptime.seconds` | |
| Containers | `container.<name>.cpu_percent`, `.mem_bytes`, `.state` | |
| VMs | `vm.<name>.state` | |
| Systemd units | `unit.<name>.result`, `.last_run`, `.next_run` for configured units (backups); each finished run also goes once as a `run` event | |
| Custom | whatever the collector prints, namespaced `custom.<name>.*` | |
| Disk health (M8) | `smart.<device>.healthy`, `.temp`, `.power_on_hours`, `.reallocated`, `.pending`, `.media_errors`, `.wear_percent` (SSD and eMMC); states `smart.<device>.status` (passed, failed) and `.model` | 0/1, °C, h, count, % |
| RAID (M8) | `raid.<array>.degraded`, `.sync_percent` (Linux mdraid); state `raid.<array>.state` (clean, degraded, recovering, resyncing, reshaping, checking, inactive) | 0/1, % |
| GPU (M8) | `gpu.<id>.percent`, `.mem_used`, `.mem_total`, `.power_watts`, `.temp`; state `gpu.<id>.name` | %, bytes, W, °C |

Mount points in disk keys keep `/`; spaces and other characters become `_` (`disk./Volumes/Backup_HDD.used`). Container and VM names are sanitised the same way. Custom collectors print one JSON object: numbers and true/false become `custom.<name>.<key>` metrics, strings become states, nested objects flatten with dots. The 15 s samples are averaged per minute; disks, uptime, battery, containers, VMs, units and custom collectors are read once per batch. `PORTALGOO_AGENT_SERVER`, `PORTALGOO_AGENT_TOKEN` and `PORTALGOO_AGENT_CA_FILE` override the config (for the Docker image, which also reads `HOST_PROC`, `HOST_SYS`, `HOST_ETC` and `HOST_ROOT`). The systemd unit runs as a dynamic user and gets the root-only config through `LoadCredential`. `portalgoo-agent -once` prints the request it would send, for checking a host.

Disk health and GPU (M8) stay within Go 1.20 and add no cgo outside darwin; `smart: false` and `gpu: false` in the agent's config turn them off. SMART comes from `smartctl --json` when smartmontools is installed and the agent may run it (it needs root or the `disk` group on Linux, and full disk access on macOS); without it the smart.* keys are absent and the state `agent.smart` (`not installed`, `no access`, `no disks`, `ok`) lets the machine view say why. It's read in the background once an hour with `-n standby`, so it never wakes a sleeping disk (a disk in standby keeps its last reading), and every batch repeats the last reading so the snapshot always has it. eMMC wear comes from sysfs and needs no smartctl. GPUs are read once a minute: Nvidia from `nvidia-smi --query-gpu` (id: its index), AMD and Intel from sysfs on Linux (id: `card0`, `card1`); Intel's driver gives no busy percentage, so Intel cards report temperature and power only. Apple GPUs are not covered. mdraid comes from `/proc/mdstat`. A change of `smart.<device>.status` or `raid.<array>.state` is an event (kinds `disk` and `raid`), shown in the machine view's Disk health card, and the health row's `mounts` card lists failing disks and degraded arrays.

Plus an **inventory** sent at start and when it changes: OS, version, kernel, CPU model, cores, total RAM, disks, interfaces, agent version.

### Protocol

`POST /api/agent/v1/ingest`, `Authorization: Bearer hgr_ag_...`, `Content-Encoding: gzip`, JSON:

```json
{
  "agent": { "version": "0.1.0", "os": "linux", "arch": "amd64" },
  "inventory": { "...": "only when changed" },
  "batches": [
    { "ts": 1764590400, "metrics": { "cpu.percent": 12.4, "mem.used": 6123456789, "net.rx_bps": 120034 },
      "states": { "container.plex.state": "running", "vm.homeassistant.state": "running" } }
  ]
}
```

- `ts` is the start of the minute, epoch seconds, UTC.
- Numeric metrics go to history. String states only update the snapshot (no history), except state changes that matter (container up/down, VM state), which go to the `events` table.
- Response `200 {"next": 60}` lets the server slow agents down; it may also carry `actions` for an agent that offers them (see [Actions](#actions)). `401` means the token is wrong or revoked: the agent logs it once an hour and keeps retrying every 5 minutes. `413`/`422` mean a bug: logged, batch dropped.
- **Buffering:** if Portalgoo can't be reached, batches queue in memory up to 60 minutes (60 batches) and go in one request when it's back. Older ones are dropped. Nothing is written to the host's disk.
- **Sleep:** on macOS the agent listens for the sleep notification and sends a final request with `"events": [{ "kind": "sleeping", "ts": 1764590417 }]` (and any batches it still holds) so the dashboard shows "Asleep" immediately instead of waiting for the silence timeout. Other event kinds: `starting`, `stopping`, `action` (with an `action` object, the result of an action Portalgoo asked for) and `run`.
- **Runs:** when a unit in `units:` finishes a run (its service's `ExecMainExitTimestamp` moves on), the agent sends a `run` event stamped with the run's end: `"run": { "unit", "result", "start", "end", "exitCode", "restic": [...], "log": [...] }`. It reads that invocation's journal (`journalctl _SYSTEMD_INVOCATION_ID=`, so the agent's unit needs the `systemd-journal` group): restic's JSON backup summaries (`restic backup --json`) become `restic` entries (snapshot, files new, changed and unmodified, files and bytes processed, data added before and after compression, duration), restic's JSON errors become plain lines, and the last 40 other lines (240 characters each) are the `log`, with password, token and key values, bearer tokens, passwords in URLs and token-shaped strings redacted. The latest run is sent again after an agent restart; the server keeps one per unit and end time.
- **Cardinality cap:** at most 400 numeric keys per host per batch. Extra keys are dropped (the first 400 in the agent's order are kept, `capCardinality`) and the host gets a warning in settings. Container metrics count toward it.
- **Schema and limits** (`packages/core/src/agent-protocol.ts`): 1 MB per request after decompression, 60 batches, 20 events, `ts` a whole minute in epoch seconds, keys are dotted names starting with a lower-case letter (`/`, `:`, `-`, `@` allowed after it, so `disk./var/lib/pgsql.used` works) up to 200 characters, states up to 200 characters. More than 2,000 metrics or 1,000 states in one batch is a bug and gets 422. Objects accept unknown keys so a newer agent works with an older server; the protocol only ever adds optional fields. `pnpm portalgoo agent-schema` writes the JSON Schema to `docs/agent-protocol.schema.json`; a unit test fails if the committed file is out of date, and the Go agent tests its encoder against it.

### Tokens

Created per host in Settings > Machines. Stored as a SHA-256 hash; shown once. Prefix `hgr_ag_` plus at least 32 URL-safe characters (`AGENT_TOKEN_PATTERN`) so secret scanners recognise it. A token can only ingest for its own host. Revoke from the same page.

### Host states

| State | Meaning | Colour |
|---|---|---|
| Up | Batch received in the last 3 minutes | green |
| Asleep | Silent, and inside `schedule.asleep`, or `sleepsOnIdle`, or the agent said it was going to sleep | grey |
| Not responding | Silent for 3 minutes and none of the above | red |
| Needs a look | Up, but a threshold is crossed (disk over 90%, temp over 85 °C, RAID degraded, a backup failed) | yellow |
| No data yet | Never heard from (a new host before its first batch, or an agentless host not yet pinged) | grey |

Hosts with `agent: false` and a `ping` are up/down from ICMP sent by the worker every minute (the system `ping`; in the image, busybox's, unprivileged through Docker's default `net.ipv4.ping_group_range`; on a runtime without that default, add `sysctls: { net.ipv4.ping_group_range: "0 2147483647" }` to the compose service); a failed ping inside a schedule window is Asleep.

`hostState()` in `packages/core/status` implements these rules. Details: schedule windows are `HH:MM-HH:MM` in the server's time zone, start inclusive and end exclusive, and may cross midnight (`22:00-06:00`); a `sleeping` event counts only if it's newer than the last batch; a host inside its window that is still sending batches is Up. `hostWarnings()` reads the snapshot for the built-in reasons (disk over 90% full, `temp.cpu` over 85 °C, a systemd unit whose last result isn't `success`); others, like RAID, are passed in. `hostPill()` gives the fleet card's words.

## Metrics history

### Tables

All timestamps are integer epoch seconds (UTC), which bucket the same way in all three databases.

| Table | Columns | Primary key |
|---|---|---|
| `series` | `id`, `source_kind` (host, instance), `source_id`, `key`, `unit`, `created_at`, `last_seen` | `id`; unique (`source_kind`, `source_id`, `key`) |
| `samples_raw` | `series_id`, `ts`, `value` (double) | (`series_id`, `ts`) |
| `samples_15m` | `series_id`, `ts`, `avg`, `min`, `max`, `count` | (`series_id`, `ts`) |
| `samples_1h` | same as 15m | (`series_id`, `ts`) |
| `events` | `id`, `source_kind`, `source_id`, `ts`, `kind`, `data` (JSON text) | `id`; index (`source_id`, `ts`), index (`ts`) for the prune |
| `host_snapshots` | `host_id`, `ts` (newest batch's minute), `received_at` (when it arrived; liveness reads this), `sleeping_at` (newest `sleeping` event), `data` (JSON text: latest values, states, inventory, ping, ingest warnings) | `host_id` |
| `agent_tokens` | `id`, `host_id`, `token_hash` (SHA-256 hex), `hint` (`hgr_ag_abcd…`), `created_at`, `created_by`, `last_used_at` (updated at most hourly), `revoked_at` | `id`; unique `token_hash`; index `host_id` |

`units` on a series come from the key when it's first seen (`cpu.percent` is %, `*_bps` is B/s, `mem.*` is B, `temp.*` is °C); custom keys have none. Event kinds: `container`, `vm`, `unit` (data `{name, from, to}`, from state changes in batches), `sleeping`, `starting`, `stopping` (from the agent), `run` (data: the agent's run with `unit` as `name`, plus `durationSeconds`), `state` (data `{from, to, reason}`, written by the worker when a host's state changes).

A narrow table (one row per series per minute) lets plugins and integrations add metrics without migrations.

### Rollup and retention

The worker runs the rollup every 5 minutes for buckets that are complete:

1. For each finished 15-minute bucket since the last run, insert `avg/min/max/count` from `samples_raw` into `samples_15m` (upsert, so a rerun is safe).
2. For each finished hour, roll `samples_15m` into `samples_1h` (weighted by `count`).
3. Once an hour, delete `samples_raw` older than `history.raw` (2 days), `samples_15m` older than `history.medium` (90 days), `samples_1h` older than `history.long` (365 days), and `events` older than 365 days. Deletes go in chunks of 5,000 rows so they never hold long locks.

The rollup watermark is stored in `jobs_state` so a restart picks up where it stopped. A bucket is rolled two minutes after it ends, and each run rolls the last 75 minutes again, so batches an agent buffered while Portalgoo was away still land in their buckets. Prune deletes walk the primary key a group of 50 series and a slice of time at a time (about 5,000 rows), from a watermark per table. Ingest drops batches older than `history.raw` or more than 10 minutes in the future (a wrong clock) and counts them as a warning on the host. The same job keeps `samples_raw` UNLOGGED or LOGGED to match `history.postgresUnloggedRaw`; the migration creates it unlogged on Postgres.

### Which table a chart reads

| Range | Table | Points |
|---|---|---|
| 1 hour | raw | 60 |
| 24 hours | raw (downsampled to 5 min in SQL) | 288 |
| 7 days | 15m | 672 |
| 30 days | 1h | 720 |
| 1 year | 1h (downsampled to 1 day in SQL) | 365 |

Every chart gets at most about 750 points, so responses stay small (under 30 KB gzipped for a typical host view). Buckets the rollup hasn't reached yet are read from the finer tables (15m and raw), so a 7-day or 30-day chart still reaches the current minute. Averages are weighted by count wherever two sources meet in one bucket.

### Integration history and plugin collectors

The worker polls every instance whose integration declares `history` every `polling.integrationHistory` (60 s), through the same contract as tiles (`parseInstance`, `createCtx`, `safeFetchStats`, the same registry of built-ins and enabled plugins' integrations). It keeps the instance's `history:` keys: a field is one series, a `perItem` key one series per item (`database_sizes.app`), all with source kind `instance`. One multi-row insert per cycle, at most 6 instances at a time, 20 s per cycle. An instance that's down, misconfigured or missing a secret writes nothing; the worker logs "History for X paused: reason" once and "History for X resumed" once. The worker reads secrets like the web process (env first, then the store with `PORTALGOO_SECRET_KEY`).

Plugin collectors run on their own `every`, one run at a time each, with a `CollectorCtx` whose `signal` fires when the run's time is up (its `every`, at most 5 minutes) or the worker stops. `writeSamples` and `writeEvent` are held during the run and stored when it ends, one insert for samples and one for events, kept even if the run then throws. A failing collector is logged when it starts failing and when it recovers.

Samples written further back than the rollup's 75-minute lookback (a long-buffered agent batch, a collector writing old timestamps) leave a mark in `jobs_state` (`history.rollup.late`), and the next rollup reaches back to it, so they appear in the 7-day and longer charts too.

### Size estimate

For a typical install: 4 agent hosts at about 60 numeric keys each, plus about 40 integration history series, is about 280 series.

| Table | Rows | Approx. size (Postgres, with index) |
|---|---|---|
| raw, 2 days | 280 x 2,880 = 806 k | 60 MB |
| 15m, 90 days | 280 x 8,640 = 2.4 M | 220 MB |
| 1h, 365 days | 280 x 8,760 = 2.5 M | 230 MB |

About 0.5 GB at steady state, reached after a year. SQLite is about 60% of that. If that's too much, `history.medium: 30d` cuts the 15m table to a third.

## Database layer

- `DATABASE_URL` picks the dialect: `postgres://...`, `mysql://...`, `file:/data/portalgoo.db` (SQLite, the default). MySQL 8's default login needs TLS or the server's public key: add `?ssl=true` (recommended) or `?allowPublicKeyRetrieval=true` (fine on a trusted LAN).
- `packages/db` builds one `Kysely<DB>` with the right dialect. The typed `DB` interface lives next to the migrations. Keys are `varchar(255)` (MySQL can't index `text`), times are `bigint` epoch seconds read back as numbers on all three, JSON is `text`.
- **Migrations:** Kysely's `Migrator` with migrations imported in code (so they survive bundling), written dialect-neutral. Kysely's lock table makes concurrent starts safe (tested). The web process runs them at startup from `instrumentation.ts`; the worker waits until none are pending. Dialect differences go through helpers in `packages/db/src/helpers.ts`.
- **Upserts:** `onConflict` (Postgres, SQLite) and `onDuplicateKeyUpdate` (MySQL) behind one `upsert()` helper.
- **SQLite:** WAL mode, `synchronous=NORMAL`, `busy_timeout=5000`. Web and worker share the file; writes are short.
- **Postgres unlogged raw table:** when `history.postgresUnloggedRaw: true`, `samples_raw` is created `UNLOGGED`. It writes no WAL, isn't replicated, and is emptied after a Postgres crash. The rollups and everything else stay logged. This is the default for Postgres because raw samples are 2 days of throwaway data and WAL is the main cost.
- `pnpm test:db` runs the database and auth suites against SQLite, Postgres 17 and MySQL 8.4 (throwaway containers from `docker/test-databases.compose.yaml`).

## Dashboard UI

### Page structure

```
+---------------------------------------------------------------+
| [icon] Title              date  [search] [appearance] [settings] [account]
+---------------------------------------------------------------+
| widgets: hero (plugin) / health row / fleet row, in YAML order |
+---------------------------------------------------------------+
| Group        | Group        | Group        | Group            |
| [tile]       | [tile]       | [tile]       | [tile]           |
| [tile]       | [tile]       |              |                  |
+---------------------------------------------------------------+
| footer links (optional)                                       |
+---------------------------------------------------------------+
```

- Groups flow as columns on a laptop (`maxColumns` in `portalgoo.yaml`, default 5) and stack on phones. Tiles one to a row on phones.
- The page is a server component that renders the config and the last snapshot, so it shows real numbers on first paint. Client components take over polling.
- Polling pauses while the tab is hidden and resumes with an immediate refresh.

### Tile

Icon, name, status dot (with the word on hover and for screen readers), up to four numbers in a two-by-two grid with labels under them, or a one-line description when there are no numbers. Click goes to `href`; the tile's menu (or a long press) opens the integration's `detail` panel when it has one. Numbers use tabular figures.

### Fleet row

One card per host, read left to right: icon, name, role, a status pill ("Up 3 days", "Asleep until 12:00", "Not responding"), four gauges (CPU, RAM, the most important disk, temperature) as bars that turn yellow at 80% and red at 90% (temperature at 75 and 85 °C), and a details line. Which four gauges and what's on the details line can be set per host in `hosts.yaml`. **Clicking a card opens the machine view.** The card has no other link; the docs and console links move into the machine view.

### Health row

Generic `health` widget: up to four cards, each one of `services`, `backups`, `power`, `mounts`, or a custom check. Each says what's happening in plain words ("All 17 up", "2 down: Sonarr, Plex") and turns yellow or red by the rules in config.

The row is drawn as one panel: a headline across the top answers "is everything OK?" for every card at once ("Everything's working", "Router is down", "2 things are down and 1 needs a look"), tinted only when something is wrong, with when it last checked. The cards sit under it as columns divided by hairlines, each naming what isn't up and why.

The server side is `packages/integrations/health/`; the browser reads `GET /api/widgets/<index>` (the widget's index in `widgets:`). Cards are written by name (defaults) or in full:

```yaml
widgets:
  - type: health
    cards:
      - services                      # every integration instance and check tile; include/exclude by id or tile name
      - type: backups
        name: Nightly backup
        maxAge: 26h                   # later is yellow, twice as late is red; a failed run is red
        sources:                      # default: every unit.* the agents report
          - { host: server, unit: backup }                       # systemd, from the agent's `units:`
          - { host: nas, metric: custom.restic.last, name: NAS } # epoch seconds of the last good backup (restic via a custom collector)
      - type: power                   # every host with battery.on_ac, plus UPSes from custom metrics
        ups: [{ host: server, onBattery: custom.ups.on_battery, charge: custom.ups.charge }]
        lowBattery: 20                # on battery below this is red; one machine on battery is yellow; all of them is a power cut (red)
      - type: mounts                  # default: every disk the agents report
        mounts: [{ host: server, path: /Volumes/Media, name: Media }]
        warnAt: 90                    # percent full; downAt: 97. Missing is red
      # custom: { type: check, name: NAS, check: { ping: 192.168.1.9 } }
      #         { type: metric, name: CPU temp, host: server, key: temp.cpu, warnAbove: 75, downAbove: 85, unit: °C }
```

| Card status | Rule |
|---|---|
| Item on a host that is asleep | Grey (`asleep`), whatever its numbers; the words still say how it went |
| Item on a host that isn't responding | Red, "Server isn't responding" (backups keep their last run) |
| Item on a host never heard from | Grey (`unknown`), "No data from Server yet" |
| The card | The worst of its items (`worstStatus`); no items is `unknown` |

Response (no secrets; checks and integrations go through the tile service's cache, so a health card never adds upstream calls):

```ts
{ cards: Array<{
    kind: 'services' | 'backups' | 'power' | 'mounts' | 'check' | 'metric'
    title: string                       // "Nightly backup"
    status: 'up' | 'degraded' | 'down' | 'asleep' | 'unknown'
    summary: string                     // "All 17 up", "2 down: Sonarr, Plex", "Power cut? All 2 on battery"
    items: Array<{ name: string, status: ServiceStatus, detail?: string }>  // "failed 6 hours ago", "93% full"
    checkedAt: number                   // epoch ms
  }>,
  problems?: string[] }                 // the widget's config problems, in words
```

### Colour means something

Green is up, red is down or failed, yellow needs a look soon, grey is asleep on purpose. These four come from the theme's status tokens and are never used for anything else, including chart series.

### Phones

Touch targets at least 40 px. The header shrinks to icon, title and theme switch. Charts in the machine view stack one to a row and keep their tooltips (tap to show).

## The machine view

Opens from a fleet card as a large dialog (full screen on phones), with its own URL (`/hosts/<id>`) so it can be linked, bookmarked and opened in a new tab. Closing returns to the dashboard at the same scroll position. Built from shadcn `Dialog` on desktop and `Drawer` on phones.

In the dialog the header strip (name, facts, health) and the tab bar sit on the theme's `--card`, and the content below sits on `--background`, so cards inside stand apart the way they do on the dashboard with any theme. The dialog is about 95% of the window wide (capped at 1400px) over a dark backdrop, and the tab bar with the range switch stays put while the content scrolls. Health is a full-width banner under the facts line: the state, uptime over the range, and what needs a look, tinted only when something does. The Overview puts every current reading in one row of cards (as many columns as readings), then the trend chart wide with containers or apps beside it.

### Header

Name, role, status pill, OS and hardware from the inventory ("Rocky Linux 10.0 · i7-8750H · 6 cores · 16 GB"), uptime, last seen. On the right: the host's `links` as buttons (Docs, Cockpit, ...). Under it: the range switch **1h · 24h · 7d · 30d · 1y**, which applies to every chart in the view and is kept in the URL (`?range=7d`).

### Sections

Each section is a shadcn `Card` with a title, a one-line summary in words ("Averaged 14%, peaked at 92% at 03:31"), and the chart. Sections with no data for this host don't render.

| Section | Chart | Why this form |
|---|---|---|
| Now | Four radial gauges: CPU, RAM, main disk, temperature, with the number in the middle | Current value against a known maximum: radial is the shadcn form for "how full" |
| CPU | Area chart, CPU % over the range, with a dashed reference line at 80% | One series over time: area |
| Load | Line chart, load 1 and load 5, with a reference line at the core count | Separate from CPU: different scale, and we never use two y-axes |
| Memory | Stacked area: used, cached, free, adding to total | Parts of a whole over time |
| Temperature | Line chart with shaded bands at 75 and 85 °C | Threshold matters more than the area under it |
| Network | Area chart, download and upload as two series (legend plus direct labels at the right edge) | Two series over time |
| Disk I/O | Line chart, read and write | |
| Disks | Horizontal bars, one per volume, used of total, labelled "212 GB free of 500 GB" | Comparing volumes now |
| Disk growth | Line chart of used space per volume, with a projected "full by" date when the trend is clear (linear fit over 30 days, shown only if R² > 0.8) | The question is "when does it fill up?" |
| Containers | Table: name, state, CPU, RAM, a sparkline of CPU for the range. Sortable. Top 8 by CPU charted as a bar chart above the table | Many items, exact values: a table, with a chart for the leaders |
| Uptime | Status strip: one cell per hour (24h, 7d) or per day (30d, 1y), coloured up / asleep / down, with availability % ("99.6% up, not counting scheduled sleep") | State over time |
| When it's busy | Heatmap, CPU by hour of day (rows) and day of week (columns), over the last 30 days, single-hue sequential | Shows the nightly backup, the morning download rush |
| Power | Line chart of battery %, with markers for every time it ran on battery (from `events`) | |
| Backups | Bar chart, one bar per run of the chosen job over 30 days (`run` events): duration, failed runs in the down colour with a mark (words on each bar up to 14 bars; not colour alone). Below, per job: last result, when it ran, how long it took and the next run; what the restic summaries say (stored, at what speed, new or changed files, data checked); and the run's log, collapsed. Agents without run events give bars from result changes only | Throughput and the log answer "is the off-site copy keeping up, and why did it fail?" |
| Databases (hosts with a database integration linked) | Stacked area of size per database (top 7, rest as "Other"); line charts for connections and transactions/s; mirror lag | |
| Integrations on this host | The tiles of instances that run here (`host:` on the instance), so "what's on the server" is one place | |

A **Table view** toggle on each chart shows the same data as a table (accessibility, and the relief rule for low-contrast series).

### Fleet comparison

A `/fleet` page (also linked from the fleet row's header) puts every host side by side: small multiples of CPU, RAM and network for the chosen range, one row per host, shared y-scale per metric. Radar charts aren't used for host metrics: they hide values and exaggerate differences.

## Charts

Charts follow the dataviz method in this order: form, colour by job, validate the palette, mark specs, hover, accessibility, then render and look.

### Components

`packages/ui/charts/` wraps shadcn's `ChartContainer` and Recharts:

| Component | Used for |
|---|---|
| `TimeAreaChart` | one or more series over time, optional stack |
| `TimeLineChart` | lines with reference lines and bands |
| `RadialGauge` | one value against a maximum, number in the centre |
| `HBarList` | horizontal bars with labels |
| `BarTimeline` | one bar per period (backups) |
| `StatusStrip` | state cells over time |
| `Heatmap` | hour x weekday grid (plain SVG; Recharts has no heatmap) |
| `Sparkline` | tiny line in tables and tiles, no axes |

Every component takes `data`, `series` (key, label, colour slot) and `range`, formats units with `packages/core/format` (bytes in decimal GB, rates per second, °C), and shows a crosshair tooltip with all series at that time. Times show in the browser's time zone.

Formatting rules, shared by tiles, cards, charts and log lines: under 10 of a unit gets one decimal, 10 or more none, and a trailing ".0" is dropped ("6.1 GB", "212 GB"). Bytes are decimal (kB, MB, GB, TB). Byte rates read "1.3 MB/s", bit rates "96 Mbit/s", counts "12 tx/s". Percentages take 0 to 100. Durations use the largest whole unit ("Up 3 days", "4 min") or a short two-unit form ("3d 4h"). Relative times read "just now", "5 min ago", "yesterday", then the date ("1 Dec 2026") past 30 days. Clock times are 24-hour. Missing values show "–". Every formatter also returns `{ value, unit }` parts so a tile can set the unit smaller.

### Mark rules

- 2 px lines, area fills at 20% opacity fading to 0, no dots except on hover (8 px, with a 2 px surface ring).
- Bars with 4 px rounded data ends and a 2 px gap between them.
- Recessive grid: horizontal lines only, `--border` at 50%. Axes in `--muted-foreground`, 12 px.
- One y-axis per chart, always. Two measures of different scale become two charts.
- A legend for two or more series, plus direct labels when there are four or fewer. Text is always in text colours, never the series colour.
- Missing data (host asleep) is a gap in the line, not a drop to zero. Asleep periods get a light grey band.

### Colour

- **Series identity** uses the theme's `--chart-1` to `--chart-5`, assigned in fixed order by series, never by rank. The sixth series and beyond fold into "Other".
- **Magnitude** (the heatmap) uses one hue from the theme's `--chart-1`, light to dark.
- **Status** colours (`--status-up`, `--status-warn`, `--status-down`, `--status-asleep`) are reserved for state and never used as series colours.
- **Validation:** when a theme is imported, Portalgoo runs the dataviz palette checks (lightness band, chroma floor, colour-blind separation of adjacent slots, normal-vision floor, contrast against `--card`) on `--chart-1..5` in light and dark, and shows the result in the theme dialog. Failures are a warning, not a block: the user may want that theme anyway, and Portalgoo then turns on direct labels for every multi-series chart.

## Themes

### Format

A theme is tweakcn's export: a CSS file with `:root { ... }` and `.dark { ... }` blocks of shadcn variables (`--background`, `--foreground`, `--card`, `--primary`, `--muted`, `--accent`, `--destructive`, `--border`, `--input`, `--ring`, `--chart-1..5`, `--sidebar-*`, `--font-sans`, `--font-serif`, `--font-mono`, `--radius`, `--shadow-*`, `--tracking-normal`, `--spacing`). Portalgoo maps them the way tweakcn's own export does, so a theme looks the same as in tweakcn's preview: `--shadow-2xs` to `--shadow-2xl` drive Tailwind's shadow utilities, `--tracking-normal` sets the body's letter spacing and the `tracking-*` steps around it, the radius steps are tweakcn's (`--radius` minus 4px and 2px, plus 4px and up, never below 0), and cards, dialogs, popovers and menus have a `--border` edge (cards with `shadow-sm`, dialogs `shadow-lg`) rather than a ring in the text colour.

Portalgoo adds a few optional variables. A theme without them gets defaults derived from its own colours:

| Variable | Default if missing |
|---|---|
| `--status-up` | `oklch(0.65 0.17 145)` light, `oklch(0.75 0.18 145)` dark |
| `--status-warn` | `oklch(0.75 0.15 85)` / `oklch(0.85 0.15 90)` |
| `--status-down` | the theme's `--destructive` |
| `--status-asleep` | the theme's `--muted-foreground` |
| `--font-display` | the theme's `--font-sans` |

### Getting a theme in

Settings > Theme > **Add theme**, then either:

- **Paste CSS** from tweakcn's code panel, or
- **Paste a link**: a tweakcn theme URL or registry URL (`https://tweakcn.com/r/themes/<id>`). The server fetches it once, extracts the CSS variables, and stores it as `themes/<slug>.css`. No request to tweakcn happens at view time.

The parser accepts only custom properties inside `:root`, `.dark` and `@theme inline`; anything else (selectors, `@import`, `url()` outside font files the user uploads) is dropped, so a pasted theme can't inject CSS that changes the layout or loads remote content. Fonts named in `--font-*` that aren't uploaded or brought by a plugin are loaded from Google Fonts: `/theme.css` starts with an `@import` of a css2 URL for those families. Google refuses a request for a weight or style a family doesn't have, so the server reads Google's font list (`fonts.google.com/metadata/fonts`, once a day, every 10 minutes after a failure) and asks only for the styles each family offers. Families Google doesn't have, or all of them while the list can't be fetched, fall back to the system font. Settings > Fonts shows each of the theme's fonts as installed, from Google Fonts or not found.

The theme switches live on save. The root layout links the active theme as a stylesheet, `/theme.css?v=<hash>`, rebuilt from the parsed variables (plus `@font-face` for uploaded fonts), with `:root:root` / `:root.dark` selectors so it beats the built-in fallback in `globals.css` whatever the order. It's a file rather than an inline `<style>` because of the CSP: the nonce changes with every request, and a theme switch re-renders the layout, so an inline style would come back with a nonce the open page refuses. The hash changes with the content, so the file is cached for good. Light/dark follows the device unless the header switch is set; the switch is per browser (local storage), and an inline script sets the class before first paint. The page carries `<meta name="darkreader-lock">` so dark-mode extensions don't repaint a page that has its own dark mode.

### Built-in themes

**Default.** shadcn's neutral base, unchanged, except the chart colours, which are replaced with a validated set (shadcn's own defaults put two oranges side by side):

| Slot | Light | Dark |
|---|---|---|
| 1 | `#2a78d6` blue | `#3987e5` |
| 2 | `#eb6834` orange | `#d95926` |
| 3 | `#1baf7a` aqua | `#199e70` |
| 4 | `#6250d6` violet | `#9085e9` |
| 5 | `#e87ba4` pink | `#d55181` |

Checked 1 Dec 2026 with the dataviz validator: all checks pass in dark on `#171717`. In light on white, aqua and pink are below 3:1 contrast, so the relief rule applies (direct labels or table view), which the chart components already provide.

Files: `themes/default.css`. A plugin can ship its own themes, with their own chart palettes checked the same way.

## Settings UI

Admin only, opened from the gear in the header. The names are the ones people at home use, so the settings say Apps, Machines and Tiles where the config and the code say integrations, hosts and the dashboard's groups. A grouped list on the left (Your setup, Keeping watch, Look, People and access), and one row that scrolls sideways on a phone. Each page opens with one plain sentence on what it's for; the file it writes is a quiet footnote at the bottom, for whoever edits the config by hand. Durations and times are picked (a number and a unit, two time fields), never typed as `6h` or `23:00-07:00`.

| Page | Does |
|---|---|
| General | Title, description, icon, public view, polling intervals. Writes `portalgoo.yaml` |
| Apps (integrations) | List of instances with their state (Set up, Needs its key, Needs a look). **Add an app**: a searchable picker of every type, then a form generated from its Zod schema (shadcn `Form`, react-hook-form, zod resolver), **Test connection**, Save. Writes `integrations.yaml` and stores secrets |
| Tiles (dashboard) | Groups and tiles as a list: add, remove, rename, pick fields (from the integration's `fields`, max four). Writes `dashboard.yaml`. Button to open the page in edit mode |
| Machines (hosts) | Machines with state and agent version. **Add a machine**: name, role, schedule; **Connect** then gives the token and install commands. Revoke and rotate tokens |
| Theme | A live preview of Portalgoo (health panel, tiles, a machine card, a chart in the five chart colours) in the theme being looked at, with a light/dark switch for the preview only. Below it, a gallery of installed themes, each card drawn in its own background, fonts and colour pills, as tweakcn's gallery does; picking a card previews it, **Use this theme** applies it. **Add a theme from tweakcn** opens the paste-CSS or link form. Palette check results beside the preview |
| Fonts | Upload WOFF2 files (2 MB each) into `<config>/fonts/`. Portalgoo reads family, weight (a range for variable fonts) and style from the font itself, which is also the check (anything else is refused), names the file after them (`Nunito-200-1000.woff2`; the same face replaces the old file) and declares every installed font with `@font-face`, so a theme's `--font-sans: Nunito, sans-serif` finds it. Lists the families the active theme names and whether each is installed |
| Plugins | Bundled plugins, on or off, version. Writes `portalgoo.yaml` |
| History | Retention per tier, current row counts and size per table, **Prune now** |
| Users | Users, roles and sign-in methods; invite, change role, password link, remove; the SSO status and callback address (SSO itself is set in `portalgoo.yaml`) |
| Keys and passwords (secrets) | Every secret stored or referenced by the config: where each comes from (environment or database), last changed, what uses it, and "Not set" for references with no value. Add, replace and delete stored ones; values are never shown. Every write through the runtime's secret store rebuilds auth, so a new SSO client secret applies without a restart |
| About | Version, database dialect, config directory, read-only status, export a support bundle (config with secrets removed, versions, last 200 log lines) |

**Rearranging** (edit mode) on the dashboard itself: **Rearrange dashboard** in the account menu, or **Rearrange** on the Tiles page. Groups and tiles get drag handles and a span control; pinned ones show a lock. Changes save to `layout_overrides` as they happen. A bar at the top offers **Save to config file**, **Reset** and **Done**.

## Homepage importer

`portalgoo import homepage <dir>` (also in Settings > About > Import):

- Reads `settings.yaml`, `services.yaml`, `widgets.yaml`, `bookmarks.yaml`.
- Groups and services become groups and tiles. Each `widget:` with a known type becomes an integration instance plus a tile with the same `fields`.
- `{{HOMEPAGE_VAR_X}}` values become secret references named `x` (lower-cased), and the importer prints the list of secrets to set, with the env var names that would satisfy them (`PORTALGOO_SECRET_X`).
- `customapi` widgets become `http-json` instances (a generic integration: URL, headers, JSONPath mappings, formats), so nothing is lost.
- Unknown widget types become plain link tiles, listed in a report at the end.
- `custom.css` and `custom.js` are not imported; the report says so.
- Writes to a new directory; never overwrites an existing config.
- Field names are renamed where Portalgoo's differ (Prowlarr's `numberOfGrabs` is `grabs`, qBittorrent's `leech` is `leeching`, UniFi's `lan_users` is `wired_clients`); fields Portalgoo doesn't have are dropped and listed. Home Assistant's custom templates become the default fields.
- A secret written out in plain text in Homepage is never copied: it becomes a secret reference to set by hand, and the report says so.
- `docker.yaml` servers become `docker` instances; `siteMonitor` and `ping` become tile checks on tiles without an integration; `mdi-` icons are guessed as Lucide names, image paths are listed for copying into `assets/`, and dashboard-icons names use Portalgoo's bundled icon when it has one.
- The result is checked against Portalgoo's schemas and each integration's options before anything is written. Code: `packages/importer-homepage`; CLI: `portalgoo import homepage <dir> [--out <new dir>]` (default `./config-from-homepage`).

Test fixture: a full Homepage config, with made-up names and no secrets.

## Search: ask the homelab

M8. Not a search bar that filters links or sends you to a web search engine: one box that answers questions about the homelab from what Portalgoo already knows. It's the difference people should feel in the first minute.

**Opening it.** `/` or Cmd/Ctrl+K from any page, or the search button in the header. A centred panel on a laptop, a full-screen sheet on a phone. Empty, it shows what needs attention now (the same items as a red or yellow health card) and three example questions.

**What you can type.** No AI model; a small parser with fuzzy name matching, answering as you type (150 ms debounce).

| You type | It answers |
|---|---|
| A name: host, tile, group, instance, health card (`nas`, `plex`) | A card with its status in words, its live numbers (a host's four gauges, a tile's fields), and actions: open the machine view or app, CPU history 7 d, its events |
| A name and a metric (`nas cpu`, `plex streams`) | The current value, a 24 h sparkline, and a link to the full chart |
| A state (`down`, `warn`, `asleep`, `silent`, `ok`) | Everything in that state, each with its reason ("Sonarr: timeout after 8 s") |
| A comparison (`disk >80`, `temp >70`, `cpu >50`, `gpu >0`) | Every matching disk, host or GPU with its value, worst first. Units are optional; `%` and `°C` are assumed by metric |
| A word for a kind (`backups`, `containers`, `ups`) | The matching health card's items, or every container across hosts with its state |
| Anything else | Name matches across tiles, hosts and bookmarks, then "Nothing matches" with the example questions |

**Keyboard.** Arrows (or Tab and Shift+Tab) move between answers and their actions, Enter runs the highlighted one, Esc closes. Every answer can be reached without a mouse, and a screen reader hears its words.

**Data.** `GET /api/search?q=` answers on the server from the hosts' snapshots, each tile's cached result (never a fresh call to the app; a tile nobody has polled lately reads "not checked yet") and the health cards that need no app calls (backups, power, mounts, metric). The gathered data is shared for 3 s, so typing costs one read. Sparklines come from the host's series API, like the machine view's. It sees exactly what the viewer can already see, and it writes nothing. The parser is `apps/web/src/lib/search.ts`.

## Docker discovery

M8. Containers describe their own tiles with labels, as Homepage users expect, so a new app shows up without touching `dashboard.yaml`. Agents up to 0.4.0 send the labels as `hangar.*`, the project's first name; the server still reads those as `portalgoo.*`.

```yaml
labels:
  portalgoo.group: Media
  portalgoo.name: Jellyfin
  portalgoo.icon: jellyfin
  portalgoo.href: https://jellyfin.example.home
  portalgoo.type: jellyfin                      # optional: makes it an integration instance
  portalgoo.url: http://jellyfin:8096
  portalgoo.secret: jellyfin_key                # a secret's name, never its value
  portalgoo.fields: streams,movies,series
  # portalgoo.id, portalgoo.description, portalgoo.secret.<option> (for types with more than one secret),
  # portalgoo.options.<option> (true, false and numbers are typed)
```

- **Where it comes from.** The agent already reads containers through the Docker socket or a socket proxy. It adds each container's `portalgoo.*` labels to the inventory (other labels are never sent), so discovery works on every host with an agent and needs no socket on the Portalgoo server.
- **YAML wins.** A discovered tile whose instance id (`<host>-<container>`, or `portalgoo.id`) is already in integrations.yaml, or whose name is already a tile in the same group, is ignored, with a note in Settings > Dashboard. Discovered tiles go after the YAML tiles in their group; a group named only by labels is created after the YAML groups.
- **The editor.** In edit mode discovered tiles carry a "Discovered" button saying which container they came from; its **Add to dashboard.yaml** writes the instance to integrations.yaml and the tile to dashboard.yaml (in the group of the same name), after which the labels are ignored. Edit mode can move and resize them like any tile. Settings > Dashboard lists them and any labels that were ignored, with the reason.
- **Lifecycle.** A stopped container's link tile says Stopped; a removed one's tile goes with the next inventory. The agent sends the inventory again within a minute of a labelled container appearing or changing. A tile whose `portalgoo.type` fails validation shows the problem in words instead of numbers.
- **Where it's worked out.** `@portalgoo/core/discovery` merges the labels into the config in use; the web process does it at most every 15 s (and on any config change) and the dashboard, tile route, health row, machine view, search and status.json all read the result. The worker doesn't, so a discovered instance keeps no history until it's written to YAML. Edit-mode changes to a discovered tile are kept by position like any tile's, so they can move if the YAML group above it changes; Write to YAML is the way to pin one.
- **Off switch.** `discovery: false` in `portalgoo.yaml`, or per host in `hosts.yaml`.

The protocol change is one optional field, `inventory.containers[].labels`, capped at 32 labels of 256 bytes each.

## Alerts

M9. A fifth config file, `alerts.yaml` (optional; with none there are no alerts), holds channels and rules. Settings > Alerts shows them, what's firing now and the last 30 changes, with **Send test** for each channel; rules are edited in the file.

```yaml
channels:
  - { id: phone, type: ntfy, topic: my-homelab, token: { secret: ntfy_token } }   # url defaults to https://ntfy.sh
  - { id: mail, type: email, host: smtp.example.home, username: portalgoo, password: { secret: smtp_pass }, from: portalgoo@example.home, to: [me@example.home] }
  - { id: hook, type: webhook, url: https://hooks.example.home/portalgoo, token: { secret: hook_token } }
  - { id: chat, type: discord, url: { secret: discord_webhook } }     # the webhook URL is the credential, so it's a secret
rules:
  - { id: disk-full, name: Disk nearly full, metric: disk, above: 90, for: 10m }
  - { id: ups, name: UPS low, metric: custom.ups.charge, below: 30, hosts: [server], urgent: true }
  - { id: silent, name: Machine not responding, host: silent, for: 5m, urgent: true }
  - { id: backups, name: Backups failing, health: backups }
  - { id: apps, name: App down, service: down, instances: [sonarr, plex], for: 3m, notify: [phone] }
quietHours: 23:00-07:00      # server time zone
repeat: 6h                   # remind while it lasts (per rule too)
```

| Rule | Watches | Default `for` |
|---|---|---|
| `metric:` with `above:` or `below:` | `cpu`, `ram`, `disk` (each mount), `temp` (CPU, disks, GPUs), `gpu`, `load`, `battery`, `swap`, or any metric key (`*` matches one part), on every host or `hosts:` | 5m |
| `host:` | `silent` (not responding), `needs-a-look`, or `not-up` (either) | 5m |
| `health:` | a health card by kind or title turning red (`level: degraded`: yellow too) | at once |
| `service:` | `down` (or `degraded`) for every instance or `instances:` | at once |

- **Behaviour** (`@portalgoo/core/alerts`): one message when a problem has lasted `for`, one when it clears, and a reminder every `repeat` while it lasts; never one per check. Each subject is separate ("Server /srv", not "disks"). Asleep hosts and services on them never fire, and a firing alert on a host that goes to sleep stays as it is until it wakes. In quiet hours non-urgent alerts wait; if one clears before they end, nobody hears about it. A subject that goes away (a rule removed, a disk unmounted) clears quietly.
- **Where it runs:** the worker's `watch` job, every minute, from the snapshots, host states, health cards and instance statuses. It calls apps only for instances a `service:` rule names (or all, when it names none) and health cards only when a `health:` rule exists, through a tile service of its own with the usual 15 s cache.
- **Write budget:** firing and clearing each write one `alert` event (source kind `alert`, the rule id) and one log line; the firing set is kept in `jobs_state` (`alerts.firing`) so a restarted worker doesn't send them again. Pending alerts (bad, not yet for long enough) live in memory only and start over after a restart. A failing channel is logged when it starts and stops failing.
- **Messages:** title "Server /srv: Disk nearly full", body in plain words with Portalgoo's address (`PORTALGOO_PUBLIC_URL`). ntfy gets a priority (urgent for urgent rules) and a tag; Discord gets content with mentions off; webhooks get the notice as JSON (`title`, `body`, `state` firing/reminder/cleared, `rule`, `subject`, `words`, `urgent`, `lastedSeconds`). Senders are `@portalgoo/integrations/notify`, with a 10 s limit each.

## Status page

M10. `statusPage:` in portalgoo.yaml turns on `/status`: chosen services and hosts, each with its state now and a bar per day for the last `days` (default 90), coloured by the worst state that day, with the share of time up.

```yaml
statusPage:
  enabled: true
  public: true            # no sign-in needed; otherwise viewers only
  title: Home lab status
  services: [plex, nextcloud]
  hosts: [server]
```

- **Public by choice.** With `public: true` it's the one page besides sign-in, setup and invites that needs no session. It shows names and states only: no numbers, addresses, detail text or links.
- **History** comes from `status` events the worker's `watch` job writes for each listed instance and host when first seen and on every change (source kinds `instance` and `host`), so the bars begin when the listing does. The current state comes from the same record, so the headline and the bars always agree. Time asleep on purpose counts neither for nor against; time before the first record shows as no data.
- The page reloads its data every minute while visible. Uptime days are UTC days (`@portalgoo/core/uptime`).

## Actions

M10. Two things admins can do from the machine view; everything else stays read-only. Both are logged and stored as `action` events on the host, shown in the machine view's Containers card.

- **Wake** (Wake-on-LAN): a host with `wol:` in hosts.yaml gets a Wake button. The Portalgoo server sends the magic packet to `wol.broadcast` (default 255.255.255.255) on `wol.port` (9), for `wol.mac` or the first real MAC the agent reported. In Docker the packet only reaches the LAN with host networking or a macvlan network.
- **Restart a container:** the agent must allow it (`actions: true` in its config, and a Docker connection that permits `POST /containers/<name>/restart`; a read-only socket proxy refuses, and the agent says so). It then sends `agent.actions: ["restart"]`, and admins get a restart button per container. Portalgoo can't call the agent, so the request waits in the web process's memory until that host's next ingest request (within a minute) and goes out in the answer (`"actions": [{ "id", "kind": "restart", "container" }]`); the agent restarts it (Docker gives it 10 s to stop) and reports how it went at once as an `action` event (`"action": { "id", "kind", "target", "ok", "message" }`). A request nobody collected in 10 minutes, or one from before Portalgoo restarted, is dropped rather than carried out late. Container names are checked against Docker's own rule on both sides.

## Setup wizard

M11. Creating the first admin at `/setup` leads to `/welcome`: a guided run with a step rail, one decision per screen, Back, Next and Skip on every step. It writes the same YAML the settings pages do, so nothing it does is special.

| Step | Does | Writes |
|---|---|---|
| Basics | Title, theme, whether anyone may view without signing in | portalgoo.yaml |
| Import | Paste or upload Homepage's services.yaml (and optionally widgets, bookmarks, settings), preview what comes across with the importer's notes, then import; replacing existing tiles needs a tick. Keys Homepage held aren't copied: the step asks for each and stores it as a secret | integrations.yaml, dashboard.yaml (widgets kept unless the import brings some), secrets |
| Machines | Add a host (agent or ping); for an agent, its token, install commands and a live "waiting for the first batch" | hosts.yaml, a token |
| Apps | Pick an app, the usual generated form with Test connection; each saved app gets a tile in an "Apps" group. Explains Docker labels | integrations.yaml, dashboard.yaml |
| Health row | Choose cards (services, backups, power, disks); puts a `health` widget first or changes the one there | dashboard.yaml |
| Alerts | One channel (ntfy with a server-made, hard-to-guess topic; email; Discord; webhook) as `main`, starter rules (disk nearly full, machine not responding, app down, backups failing), quiet hours, Send a test | alerts.yaml, secrets (SMTP password, Discord webhook) |

Progress (`step`, `completed`, `finished`) lives in `jobs_state` as `setup.wizard`. `/setup` starts it; an install with no record predates the wizard and counts as finished, so existing dashboards aren't nagged. Until it's finished or dismissed ("Leave setup for now", or "Not now" on the banner), admins see a "Finish setting up" banner on the dashboard. `/welcome?step=<name>` opens any step at any time.

## API

All under `/api`, JSON, versioned where outsiders call it.

| Route | Who | Does |
|---|---|---|
| `POST /api/agent/v1/ingest` | agent token | Metric batches |
| `GET /api/tiles/:id` | viewer | Current numbers and status for a tile (see below) |
| `GET /api/widgets/:index` | viewer | A widget's server data by its index in `widgets:` (the health cards; see "Health row"). 404 for a widget without any |
| `GET /api/hosts` | viewer | All hosts with snapshot and state |
| `GET /api/hosts/:id/series?keys=...&range=7d` | viewer | History for the machine view |
| `GET /api/hosts/:id/events?range=30d[&kind=run]` | viewer | Events (power, container, VM, unit runs), optionally of some kinds only |
| `GET /status` | public with `statusPage.public`, else viewer | The status page (a page, not JSON). M10 |
| `GET /api/search?q=` | viewer | Answers for the search box (see [Search: ask the homelab](#search-ask-the-homelab)). M8 |
| `GET /api/health` | public | `{"ok":true}` plus DB reachable; for the container healthcheck |
| `GET /api/status.json` | viewer (or public with publicView), or `Authorization: Bearer $PORTALGOO_STATUS_TOKEN` | A summary of hosts, integrations and health cards for other tools (see below) |
| `/api/settings/*` | admin | Server actions behind the settings pages |
| `/api/auth/*` | public | Better Auth |

Viewer routes answer anyone when `auth.publicView` is on and signed-in users otherwise (`401 {"error"}` without a session). Hosts are the ones in hosts.yaml; an unknown id is 404.

**`GET /api/hosts`** returns `{ now, hosts: HostView[] }`, in hosts.yaml order:

```ts
interface HostView {
  id: string; name: string; role: string | null; icon: string | null; agent: boolean
  links: { label: string; url: string }[]; gauges: string[] | null
  schedule: { asleep?: string[]; sleepsOnIdle?: boolean } | null
  state: 'up' | 'needs-a-look' | 'asleep' | 'not-responding' | 'unknown'   // hostState()
  reason: string            // "Asleep until 07:00", "Silent since 03:31", "Disk / is 93% full"
  asleepUntil: string | null
  pill: string              // hostPill(): "Up 3 days"
  warnings: string[]        // hostWarnings()
  lastSeen: number | null   // epoch s: newest batch received, or last answered ping
  snapshot: { ts: number; metrics: Record<string, number>; states: Record<string, string>
              inventory: Inventory | null; agent: AgentInfo | null
              ping: { ok: boolean; at: number; rttMs?: number; lastOkAt?: number } | null } | null
}
```

**`GET /api/status.json`** returns one summary for scripts, so a tool doesn't need a session or several calls. Integration numbers come through the tile cache, so polling it costs the apps no more than an open dashboard:

```ts
{
  version: 1; generatedAt: string   // ISO time
  portalgoo: { version: string; commit: string }
  hosts: Array<{ id; name; state; reason; lastSeen: number | null
                 metrics: Record<string, number>; states: Record<string, string> }>   // from GET /api/hosts
  integrations: Array<{ id; type; name; host: string | null; status; detail: string | null
                        fields: Record<string, number | string | null>; fetchedAt: number | null }>
  health: HealthCard[]              // the cards of every widget that has them (health, and plugin widgets that carry health cards), as GET /api/widgets/:index returns them
}
```

**`GET /api/hosts/:id/series?keys=cpu.percent,disk.*.used&range=24h`** (`range` is `1h`, `24h` (default), `7d`, `30d` or `1y`; up to 50 keys, `*` matches anything):

```ts
{
  range: '24h'
  step: 300               // seconds between points
  from: number; to: number // first and last bucket start, epoch s; points run from..to every step
  series: Array<{
    key: string; unit: string | null      // "%", "B", "B/s", "°C", "s", "ms" or null
    points: Array<[ts: number, avg: number | null, min: number | null, max: number | null]>
  }>
}
```

Every series has exactly `(to - from) / step + 1` points (60, 288, 672, 720, 365), with nulls where there's no data, so charts draw gaps and points line up across series. Every point carries avg, min and max, whatever the table: on the 1-hour range the three are equal. One shape for all ranges keeps the chart code free of special cases; min and max are there for a band behind the line. Exact keys with no data still come back (all null); globs return matches sorted by key. Averages are rounded to 6 significant digits.

**`GET /api/integrations/:id/series?keys=queued,database_sizes.*&range=7d`** returns an instance's history in the same shape, with what the integration declares added to each series:

```ts
series: Array<{
  key: string; unit: string | null; points: Point[]   // as for hosts; unit falls back to the history format's
  history: string | null    // the history key: "database_sizes" for "database_sizes.app"
  item: string | null       // perItem history: "app"
  label: string | null      // "Size by database: app", or the field's label
  format: Format | null     // @portalgoo/core/format name, for axis and tooltip
  aggregate: 'avg' | 'min' | 'max' | 'last' | null    // which value to plot; read avg for "last"
}>
```

An unknown instance id is 404. Keys are the instance's kept history keys (`history:` in integrations.yaml, or all the integration declares); perItem keys are `<history>.<item>`, with characters outside the key alphabet turned into `_`.

**`GET /api/hosts/:id/events?range=30d`** returns `{ range, from, to, events: Array<{ id, ts, kind, data }> }`, newest first, at most 500. `kind` (repeatable) keeps only those kinds. Kinds are listed under [Tables](#tables).

**`POST /api/agent/v1/ingest`** answers `200 {"next": 60}`, `401` for a missing, unknown or revoked token or a host that isn't an agent host in hosts.yaml, `400` for a body that isn't JSON or gzip, `413` over 1 MB after decompression, `415` for an encoding other than gzip, and `422 {"error": "<problems>"}` for a body that doesn't match the schema.

**Settings > Machines** server actions (`apps/web/src/app/settings/hosts/actions.ts`, admin only): `listHostTokens()`, `createHostToken(hostId)` (returns the token once and the agent config to paste), `revokeHostToken(tokenId)`, and `checkFirstBatch(tokenId)` for the "waiting for the first batch" step (true once that token has been used).

**Tile response.** `:id` is `<group index>.<tile index>` in `dashboard.yaml`. The answer is `{ id, status, fields: [{ key, label, value, display }], detail?, fetchedAt, data? }`: `status` is a service status, `value` the raw number (or string, or null), `display` the value formatted by the field's format ("212 GB"), `detail` the tooltip's reason, `fetchedAt` epoch milliseconds of the upstream call, and `data` the integration's `Stats.data` for detail panels (UniFi's throughput panel), never holding secrets. Config problems (an unknown type, bad options, a secret that isn't set or can't be read) come back as `unknown` with the reason, never a 500. Logic in `packages/integrations/src/tiles.ts`.

`/api/agent/v1/*` is the only stable public contract in v1; its JSON Schema is generated to `docs/agent-protocol.schema.json` (`pnpm portalgoo agent-schema`) and tested against the Go agent's encoder. [docs/agent.md](docs/agent.md) explains it in words.

## Deployment

### Image

`ghcr.io/kurtisdunn/portalgoo`, published by the release workflow. Multi-stage Dockerfile (`docker/Dockerfile`, about 240 MB): install with pnpm, `next build` with `output: 'standalone'`, bundle the worker and CLI with esbuild (database drivers left external and linked from the standalone store), final stage `node:22-alpine` with tini. Runs as UID 1000. `HEALTHCHECK` hits `/api/health`. An empty `/config` gets `config.starter/` on first start. Any command passed to the container runs instead of the servers: `docker run --rm portalgoo portalgoo generate-key`.

Versioning: the version is `apps/web/package.json`'s, and `scripts/release.sh` tags each build `portalgoo:<version>`, `portalgoo:<version>-<short sha>` and `portalgoo:latest`, with the OCI `version` and `revision` labels and `PORTALGOO_VERSION`/`PORTALGOO_GIT_SHA` in the environment. A tree with uncommitted changes builds as `<sha>-dirty` and is never pushed. `REGISTRY=<host>/<owner>` adds registry tags; `--push` pushes them. `scripts/ci.sh` runs every check (typecheck, lint, tests, generated files up to date; `DB=1` adds the database suites, `GO=1` the agent and its Go 1.20 build).

### Compose

```yaml
services:
  portalgoo:
    image: ghcr.io/kurtisdunn/portalgoo:latest
    restart: unless-stopped
    ports: ["127.0.0.1:3010:3000"]
    environment:
      DATABASE_URL: file:/data/portalgoo.db
      PORTALGOO_SECRET_KEY: ${PORTALGOO_SECRET_KEY}
      PORTALGOO_PUBLIC_URL: https://portalgoo.example.home
    volumes:
      - ./config:/config
      - ./data:/data
```

A second example in the docs adds a `postgres:17` service and sets `DATABASE_URL` to it, recommended for more than about five hosts or a year of history.

### Environment

| Variable | Required | Meaning |
|---|---|---|
| `DATABASE_URL` | no (default SQLite in `/data`) | Database |
| `PORTALGOO_SECRET_KEY` | yes | Encrypts secrets and signs sessions |
| `PORTALGOO_PUBLIC_URL` | yes | The URL people use; needed for auth callbacks and agent install commands |
| `PORTALGOO_CONFIG_DIR` | no (`/config`) | Config directory |
| `PORTALGOO_TRUSTED_HOSTS` | no | Extra hostnames it may be served on |
| `PORTALGOO_LOG_LEVEL` | no (`info`) | `debug`, `info`, `warn`, `error` |
| `PORTALGOO_COOKIE_PREFIX` | no (`portalgoo`) | Prefix of the session cookie names. Set a different one for each Portalgoo served on the same hostname (cookies ignore the port) |
| `PORTALGOO_STATUS_TOKEN` | no | A bearer token that may read `GET /api/status.json` without a session, for scripts. Use a long random value |
| `NODE_EXTRA_CA_CERTS` | no | For private CAs: the root that signed your apps' and SSO provider's certificates |
| `PORTALGOO_SECRET_<NAME>` | no | A secret from the environment |

## Logging and write budget

Watching machines must not turn into a new source of churn. Rules:

- **No per-request logs.** Not for tiles, not for agent ingest. The reverse proxy already logs requests.
- **Log state changes, not states.** "Sonarr went down (timeout after 8 s)" once, then "Sonarr is back after 4 min" once. Never one line per failed poll. Same for agents: one line when a host goes silent, one when it returns.
- **Rate-limited warnings.** Any repeated warning (bad agent token, config error, upstream 500s) logs at most once per 10 minutes per source, with a count of suppressed repeats.
- **Default level `info`**, which in a quiet hour produces only the rollup summary ("rolled up 3,360 samples, pruned 3,360") once an hour.
- **Batched writes.** One insert per agent batch (multi-row), one per integration history poll cycle. Never a write per metric.
- **No history for strings.** States go to the snapshot; only real changes go to `events`.
- **Unlogged raw table on Postgres** (see [Database layer](#database-layer)): the minute samples write no WAL.
- **Not mirrored.** A Portalgoo database doesn't need to be in a logical-replication mirror; leave it out.
- **Agent writes nothing to disk** on the host, and logs only start, stop, config errors and connection state changes.
- **Expected volume** for a typical 4-host install: about 280 rows a minute into `samples_raw` (no WAL), about 1,100 rows every 15 minutes into the rollups, under 50 log lines a day when nothing is wrong.

## Security

- Secrets encrypted at rest, never sent to the browser, redacted from logs (see [Secrets](#secrets)).
- All settings mutations are server actions or POST routes that check the session's role and a CSRF token (Better Auth handles both).
- Integration requests are server-side only. The URL in an instance is user-provided, so the fetch helper refuses redirects to a different host and has a timeout and response size limit (2 MB). No SSRF filter for private ranges: reaching private services is the point.
- Theme CSS is parsed and rebuilt from custom properties only (see [Themes](#themes)).
- Plugin and user assets are served with `Content-Type` from an allow list (images, fonts, CSS) and `X-Content-Type-Options: nosniff`. SVG served with `Content-Security-Policy: script-src 'none'`.
- A strict CSP on pages, set per request by `apps/web/src/proxy.ts` with a fresh nonce: `default-src 'self'`; scripts only with the nonce (`'strict-dynamic'`, never `'unsafe-inline'`; `'unsafe-eval'` in development only, for React's error overlay); in development, styles also allow `'unsafe-inline'` because Turbopack's dev server injects CSS as `<style>` elements without a nonce (production loads CSS as files and keeps the nonce-only rule, checked with no violations); style elements only with the nonce; style attributes allowed (`style-src-attr 'unsafe-inline'`, used by Radix and the sidebar, and unable to run code); images also from `data:` and `blob:`; styles also from `https://fonts.googleapis.com` and fonts also from `https://fonts.gstatic.com` (theme fonts that aren't uploaded); connections only from Portalgoo; `object-src 'none'`, `base-uri` and `form-action 'self'`; `upgrade-insecure-requests` behind HTTPS. The root layout puts the nonce on the colour-scheme script; the theme is a same-origin stylesheet and needs none. Sonner and Vaul add their own `<style>` from script, so the colour-scheme script also gives style elements appended to `<head>` the page's nonce: only script already running on the page can add styles, never injected markup. Pages are dynamic anyway (the root layout is `force-dynamic`), as nonces need.
- Uploaded fonts are served at `/fonts/<file>` only for `.woff2` names, always as `font/woff2` with `nosniff` and `Content-Security-Policy: default-src 'none'`.
- Agent tokens hashed, scoped to one host, revocable. Ingest validates against a Zod schema with size limits (1 MB per request after decompression).
- Dependencies: Dependabot; `pnpm audit` and `govulncheck` in CI.

## Testing

| Layer | How |
|---|---|
| Config | Zod schemas against `config.example/` and a set of deliberately broken files; YAML round-trip keeps comments |
| Integrations | Each one's `fetchStats` against recorded fixtures; a live smoke test per type against a real app, run by hand |
| Database | Migrations up and down, rollup correctness (known samples in, expected avg/min/max out), prune, on SQLite, Postgres 17 and MySQL 8.4 |
| Agent | Go unit tests for each collector with fake `/proc` and `/sys`; protocol test against the server's Zod schema via a shared JSON Schema; build with Go 1.20 in CI |
| UI | Playwright: first-run setup, add an integration, drag a tile, import a theme, open a machine view; screenshots at 390 px and 1440 px in light and dark |
| Accessibility | axe in Playwright on the dashboard, the machine view and settings |

## Milestones

How it was built, up to the first public release. Each milestone ended with something that runs.

| # | Milestone | Ends with |
|---|---|---|
| M0 | Prep | Spec, status doc, repo skeleton, themes, example config |
| M1 | Foundations | Monorepo builds; Next.js app with shadcn; config load/validate/watch; database layer with migrations on all three dialects; first-run setup and login; theme engine with Default; tweakcn import |
| M2 | Dashboard | Groups and tiles from YAML; integration framework with `http-json`, `sonarr`, `plex` as the first three; status dots; settings UI for integrations and dashboard; secrets; edit mode with layout overrides |
| M3 | Agent and history | Go agent (Linux, macOS, legacy macOS); ingest API; host tokens; history tables, rollup and prune; fleet row; machine view with all sections |
| M4 | Integrations | The rest of the v1 list; integration history; health widget |
| M5 | House pack | A household's private plugin: hero, house health cards, its own integration, fonts and art; its config rebuilt in Portalgoo YAML |
| M6 | Importer, docs, image | Homepage importer; user docs; Docker image; compose examples |
| M7 | First real install | Running in production with agents on every machine; the old Homepage dashboard and its feed retired |
| M8 | Ready to go public | [Docker discovery](#docker-discovery); [search](#search-ask-the-homelab); the [M8 integrations](#added-before-the-public-release-m8); SMART, RAID and GPU in the agent; licence decided; household details moved out of this spec |
| M9 | Alerts | [Alert rules](#alerts) on metrics, host states, health cards and instances; ntfy, email, webhook and Discord |
| M10 | Status page and actions | A public read-only [status page](#status-page) with uptime history; [wake-on-LAN and container restart](#actions), admin only |
| M11 | Setup wizard | A guided first run after the admin account: hosts and agents, integrations (with the Homepage importer), dashboard, health row, alerts |
| M12 | Documentation | Getting started, guides for each part, the reference, troubleshooting, for the public release |

After M10, in no set order: info widgets (weather, a calendar from the *arr apps, RSS), more than one board, translations.

## Open questions

| Question | Needed by |
|---|---|
| Fan speeds in the agent (SMART is decided: M8) | M8 |
