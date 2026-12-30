# Install

Portalgoo runs as one container holding the web server and a background worker. It keeps its settings in a config folder of YAML files and everything else (users, secrets, history) in a database: SQLite by default, or Postgres or MySQL.

## What you need

- Docker with Compose.
- A hostname people will use, like `portalgoo.example.home`, and ideally a reverse proxy that serves it over HTTPS.
- About 250 MB for the image. The database grows with history: a few hundred MB for ten hosts and a year of hourly data.

## Quick start with SQLite

SQLite needs no database server and suits most homes (up to about five hosts, or a year of history).

1. Make a folder and generate a secret key. The key encrypts stored secrets and signs sessions; keep it safe and keep it the same, or stored secrets can't be read.

   ```bash
   mkdir -p portalgoo/config portalgoo/data && cd portalgoo
   docker run --rm ghcr.io/kurtisdunn/portalgoo:latest portalgoo generate-key
   ```

2. Create `.env` next to where `compose.yaml` will go:

   ```bash
   PORTALGOO_SECRET_KEY=<the key from step 1>
   PORTALGOO_PUBLIC_URL=https://portalgoo.example.home
   ```

3. Create `compose.yaml`:

   ```yaml
   services:
     portalgoo:
       image: ghcr.io/kurtisdunn/portalgoo:latest
       restart: unless-stopped
       ports: ["127.0.0.1:3010:3000"]
       environment:
         PORTALGOO_SECRET_KEY: ${PORTALGOO_SECRET_KEY:?Set PORTALGOO_SECRET_KEY in .env}
         PORTALGOO_PUBLIC_URL: ${PORTALGOO_PUBLIC_URL}
       volumes:
         - ./config:/config
         - ./data:/data
   ```

   `127.0.0.1` keeps the port private to this machine, for a [reverse proxy](#behind-a-reverse-proxy) to serve. Without a proxy, use `"3010:3000"` and set `PORTALGOO_PUBLIC_URL` to `http://<this machine's address>:3010`.

4. Start it and open the public URL. The first visit goes to `/setup`, which creates the first admin, and then to the setup wizard. (Or create it from the command line first: `portalgoo create-admin`, see [Sign-in and users](auth.md#the-first-admin).)

   ```bash
   docker compose up -d
   docker compose logs -f portalgoo
   ```

An empty `config` folder gets a starter config on first start, with nothing in it yet: the setup wizard fills it (see [Getting started](getting-started.md)). The container runs as UID 1000, so `./config` and `./data` must be writable by that user (`sudo chown -R 1000:1000 config data` if Docker created them as root).

The same file is in the repo as `docker/compose.yaml`.

## With Postgres

Postgres is the better choice for more than about five hosts or more than a year of history. On Postgres the minute-by-minute samples go in an unlogged table, which writes no WAL.

`.env`:

```bash
PORTALGOO_SECRET_KEY=<from portalgoo generate-key>
PORTALGOO_PUBLIC_URL=https://portalgoo.example.home
POSTGRES_PASSWORD=<a long random password>
```

`compose.yaml`:

```yaml
services:
  portalgoo:
    image: ghcr.io/kurtisdunn/portalgoo:latest
    restart: unless-stopped
    depends_on:
      db: { condition: service_healthy }
    ports: ["127.0.0.1:3010:3000"]
    environment:
      DATABASE_URL: postgres://portalgoo:${POSTGRES_PASSWORD:?Set POSTGRES_PASSWORD in .env}@db:5432/portalgoo
      PORTALGOO_SECRET_KEY: ${PORTALGOO_SECRET_KEY:?Set PORTALGOO_SECRET_KEY in .env}
      PORTALGOO_PUBLIC_URL: ${PORTALGOO_PUBLIC_URL}
    volumes:
      - ./config:/config
  db:
    image: postgres:17
    restart: unless-stopped
    environment:
      POSTGRES_USER: portalgoo
      POSTGRES_DB: portalgoo
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD}
    volumes:
      - ./postgres:/var/lib/postgresql/data
    healthcheck: { test: ["CMD", "pg_isready", "-U", "portalgoo"], interval: 5s, retries: 20 }
```

This is `docker/compose.postgres.yaml` in the repo. To use a Postgres server you already run, leave out the `db` service and point `DATABASE_URL` at it: `postgres://portalgoo:<password>@db.example.home:5432/portalgoo`. Portalgoo needs a database it owns; it creates its tables at start. Logical replication skips unlogged tables, so a replica of Portalgoo's database lacks the last two days of minute samples; there is little reason to replicate it at all.

MySQL 8.4 works the same way with `DATABASE_URL=mysql://portalgoo:<password>@db.example.home:3306/portalgoo`. MySQL 8.4's default login method needs TLS or `?allowPublicKeyRetrieval=true` on the URL.

## Environment

| Variable | Required | Meaning |
|---|---|---|
| `PORTALGOO_SECRET_KEY` | yes | 32 bytes, base64, from `portalgoo generate-key`. Encrypts secrets and signs sessions |
| `PORTALGOO_PUBLIC_URL` | yes | The address people use. Sign-in only accepts requests from it, and single sign-on and agent install commands use it |
| `DATABASE_URL` | no | `file:/data/portalgoo.db` (default), `postgres://...` or `mysql://...` |
| `PORTALGOO_CONFIG_DIR` | no | The config folder, `/config` in the image |
| `PORTALGOO_TRUSTED_HOSTS` | no | Other addresses Portalgoo is opened at, comma-separated (`http://192.168.1.10:3010`) |
| `PORTALGOO_LOG_LEVEL` | no | `debug`, `info` (default), `warn` or `error` |
| `PORTALGOO_SECRET_<NAME>` | no | A secret from the environment instead of the database, see [Sign-in and users](auth.md#secrets) |
| `PORTALGOO_STATUS_TOKEN` | no | Lets a script read `/api/status.json` with `Authorization: Bearer <token>` and no session. Use a long random value (`openssl rand -hex 32`) |
| `NODE_EXTRA_CA_CERTS` | no | A PEM file of extra CAs, for apps and an SSO provider behind a private CA. Mount it into the container |

## Behind a reverse proxy

Run Portalgoo behind a proxy that terminates HTTPS and sets `X-Forwarded-For` and `X-Forwarded-Proto`. Portalgoo uses the forwarded address to throttle sign-in attempts (10 per address per 15 minutes). Session cookies are marked `Secure` when `PORTALGOO_PUBLIC_URL` starts with `https://`. Publish the container port on `127.0.0.1` only, as above, so nothing reaches it except through the proxy.

Caddy:

```
portalgoo.example.home {
    reverse_proxy 127.0.0.1:3010
}
```

nginx:

```nginx
location / {
    proxy_pass http://127.0.0.1:3010;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    client_max_body_size 4m;   # font uploads
}
```

## Pinging hosts without an agent

Hosts with `agent: false` and a `ping` address are checked with ICMP from the container. It works unprivileged because Docker allows it by default (`net.ipv4.ping_group_range`). On a runtime without that default, add it to the service:

```yaml
    sysctls:
      net.ipv4.ping_group_range: "0 2147483647"
```

## Commands

Any command given to the container runs instead of the servers. With Compose, use `exec` on the running container:

```bash
docker compose exec portalgoo portalgoo check-config          # validate the config folder
docker compose exec portalgoo portalgoo agent-token server    # a token for the host "server" in hosts.yaml
docker compose exec portalgoo portalgoo agent-token --list
docker run --rm ghcr.io/kurtisdunn/portalgoo:latest portalgoo generate-key
```

`portalgoo rotate-key --old <key> --new <key>` re-encrypts every stored secret with a new key in one transaction; then set `PORTALGOO_SECRET_KEY` to the new key and restart. Rotating also signs everyone out.

## Health

The image has a healthcheck on `/api/health`, which answers `{"ok":true}` when the server is up and the database answers. Use the same address for an uptime monitor.

## Upgrades

1. Back up first (see [Backups](backups.md)).
2. Read the [changelog](../CHANGELOG.md) for the versions in between.
3. `docker compose pull && docker compose up -d`. Portalgoo migrates the database at start.

Images are on GitHub's registry for `linux/amd64` and `linux/arm64`, tagged three ways: `ghcr.io/kurtisdunn/portalgoo:<version>` (for example `0.5.0`), `ghcr.io/kurtisdunn/portalgoo:<major>.<minor>` (`0.5`, which gets fixes but not the next minor version) and `ghcr.io/kurtisdunn/portalgoo:latest`. Until 1.0 a minor version can change the config, so pin `<major>.<minor>` in `compose.yaml` to choose when that happens. `docker image inspect` shows the version and commit in the `org.opencontainers.image.version` and `.revision` labels.

## Building the image

From a checkout of the repo:

```bash
scripts/release.sh                     # builds and tags portalgoo:<version>, <version>-<commit> and latest
REGISTRY=registry.example.home/me scripts/release.sh          # also tags for your registry
REGISTRY=registry.example.home/me scripts/release.sh --push   # and pushes (docker login first)
```

The version comes from `apps/web/package.json` and the commit from git. A build with uncommitted changes is tagged `<commit>-dirty` and is never pushed. `PLATFORM=linux/amd64` builds for another architecture with `docker buildx`.
