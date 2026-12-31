# Portalgoo

**One page that tells you whether anything in your homelab is wrong, and why.**

[![CI](https://github.com/kurtisdunn/portalgoo/actions/workflows/ci.yaml/badge.svg)](https://github.com/kurtisdunn/portalgoo/actions/workflows/ci.yaml)
[![Latest release](https://img.shields.io/github/v/release/kurtisdunn/portalgoo)](https://github.com/kurtisdunn/portalgoo/releases)
[![Licence: AGPL v3](https://img.shields.io/badge/licence-AGPL--3.0-blue)](LICENSE)

[Quick start](#quick-start) · [Supported apps](#supported-apps) · [Documentation](docs/README.md) · [Changelog](CHANGELOG.md) · [Get help](#getting-help)

Portalgoo is a self-hosted dashboard for the apps you run and the machines they run on. It puts live numbers from Plex, Home Assistant, Proxmox and others beside the CPU, disks, containers and backups of every machine, keeps a year of history, and messages you when something breaks.

The top of the page answers the question you opened it with: "Everything's working", or what isn't and the reason. That makes it useful to the rest of the household too.

![The dashboard: a health panel saying two things need a look, four machines with live gauges, and app tiles](docs/images/dashboard.jpg)

## What you get

| Feature | What it does |
|---|---|
| **Problems in plain words** | A disk that's 92% full, a drive with bad sectors, a backup that didn't run, an app that stopped answering. Each is named, with its reason. |
| **Live app tiles** | Up to four numbers per app, refreshed every 15 seconds. Containers can add their own tiles with [Docker labels](docs/discovery.md). |
| **Every machine in detail** | CPU, memory, temperatures, network, containers, SMART disk health, RAID, GPUs and backup runs, from [a small agent](docs/agent.md) on Linux, macOS or Windows. |
| **A year of history** | Every minute for 2 days, every 15 minutes for 90 days, hourly for a year, with an estimate of when a growing disk will be full. |
| **Alerts without the noise** | One message when something breaks and one when it's fixed, by [ntfy, email, Discord or webhook](docs/alerts.md), with quiet hours. A machine that sleeps on purpose shows grey and never alerts. |
| **Search that answers** | Press `/` and type `down`, `disk >80`, `nas cpu` or an app's name. |
| **A status page to share** | [Uptime for the services you choose](docs/status-page.md), showing names and states only. |
| **Settings in the browser and in YAML** | The settings pages write the same files you can edit by hand or keep in git, and they keep your comments. |
| **Sign-in built in** | Admins and viewers, invite links, and [single sign-on](docs/auth.md) through OpenID Connect. |

<table>
  <tr>
    <td width="50%"><a href="docs/machines.md"><img src="docs/images/machine-view.jpg" alt="A machine's view: current readings, a drive that needs a look, CPU over 24 hours and its containers"></a><br><b>Machine view.</b> What it's doing now, and how that compares with the last day or year.</td>
    <td width="50%"><a href="docs/machines.md#disk-health"><img src="docs/images/disk-health.jpg" alt="The Storage tab: free space, each drive's health, reads and writes, and disk growth"></a><br><b>Storage.</b> Failing drives and filling disks, before they become a lost weekend.</td>
  </tr>
  <tr>
    <td><a href="docs/dashboard.md#ask-the-homelab"><img src="docs/images/search.jpg" alt="Search answering 'server' with its state, live numbers and links"></a><br><b>Ask the homelab.</b> Answers from anywhere in the app with one key.</td>
    <td><a href="docs/status-page.md"><img src="docs/images/status-page.jpg" alt="The status page: 90 days of uptime bars for five services and machines"></a><br><b>Status page.</b> Something to send people who ask "is Plex down?"</td>
  </tr>
</table>

It works [on a phone](docs/images/phone-dashboard.jpg) as well.

## Is it for you?

Portalgoo suits you if you run a start page and a separate monitor and would like one thing to look after, or if you have neither yet. If you use Homepage, [the importer](docs/from-homepage.md) brings your groups, links and most widgets across, and leaves Homepage as it was.

Something else may suit you better if you need:

- **An app that isn't listed below.** Homepage supports many more. Portalgoo can still show a link with an up or down check, or numbers from any JSON endpoint.
- **Alerts through other services.** Uptime Kuma sends to far more places than Portalgoo's four.
- **Custom queries, log search or readings every few seconds.** That's a job for Prometheus, Grafana and Loki. Portalgoo stores one reading a minute.
- **Remote control.** Portalgoo is read-only apart from two things admins can do: restart a container, if you allow it on that machine, and wake a sleeping machine.

Portalgoo is young: 0.5 was the first public release. Until 1.0, a minor version can change the config, and the [changelog](CHANGELOG.md) says what to do when it does.

## Quick start

You need a machine with Docker and Compose, on amd64 or arm64 (a Raspberry Pi 4 or 5 with a 64-bit OS is fine). This gives you Portalgoo on your own network with SQLite, so there's no database to set up.

**1. Make a folder and its settings.** Change `192.168.1.10` to the address of the machine you're on:

```bash
mkdir -p portalgoo/config portalgoo/data && cd portalgoo

cat > .env <<EOF
PORTALGOO_SECRET_KEY=$(docker run --rm ghcr.io/kurtisdunn/portalgoo:latest portalgoo generate-key)
PORTALGOO_PUBLIC_URL=http://192.168.1.10:3010
EOF
```

The key encrypts the passwords and API keys you give Portalgoo. Back up `.env`: without the key they can't be read.

**2. Save this as `compose.yaml`** in the same folder:

```yaml
services:
  portalgoo:
    image: ghcr.io/kurtisdunn/portalgoo:0.6
    restart: unless-stopped
    ports: ["3010:3000"]
    environment:
      PORTALGOO_SECRET_KEY: ${PORTALGOO_SECRET_KEY:?Set PORTALGOO_SECRET_KEY in .env}
      PORTALGOO_PUBLIC_URL: ${PORTALGOO_PUBLIC_URL:?Set PORTALGOO_PUBLIC_URL in .env}
    volumes:
      - ./config:/config
      - ./data:/data
```

**3. Start it:**

```bash
docker compose up -d
```

**4. Open the address from `.env`** and create your account, which becomes the admin. The setup wizard then helps you add machines, apps and alerts, or import from Homepage. You can skip any step and come back to it.

If it doesn't start, run `docker compose logs`. The usual causes:

- **"can't write to /data":** the container runs as user 1000, so run `sudo chown -R 1000:1000 config data`.
- **It doesn't accept your sign-in:** you opened it at a different address from the one in `.env`. [Troubleshooting](docs/troubleshooting.md) covers this and more.

Before you open Portalgoo to anything beyond your own network, put it behind HTTPS. [Install](docs/install.md) covers reverse proxies, and using Postgres or MySQL, which suit more than about five machines.

## Add your machines

In **Settings > Machines**, choose **Add a machine**. Portalgoo gives you a token, the file to download and the command to run, filled in for that machine. On Linux it looks like this:

```bash
tar xzf portalgoo-agent-0.6.0-linux-amd64.tar.gz
sudo ./portalgoo-agent/install.sh --server http://192.168.1.10:3010 --token hgr_ag_...
```

| Runs on | Versions |
|---|---|
| Linux | amd64, arm64 and armv7, with systemd |
| macOS | 13 and later on Apple silicon and Intel; an older build covers 10.13 to 12 on Intel |
| Windows | 10 and later, Server 2016 and later, on x86-64 and ARM |
| Docker | A container, for hosts where you'd rather not install anything |

The agent is one program of about 8 MB. It sends its readings to Portalgoo once a minute, opens no ports and needs no SSH access. Not every platform reports everything; the [agent guide](docs/agent.md) has the details. Routers, printers and anything else without an agent can be watched by ping.

## Supported apps

| Kind | Apps |
|---|---|
| **Media** | Plex, Jellyfin, Emby |
| **Downloads** | Sonarr, Radarr, Prowlarr, qBittorrent, NZBGet |
| **Network** | UniFi Network, Pi-hole 6 and later, AdGuard Home |
| **Home and system** | Home Assistant, Proxmox VE, TrueNAS, Docker, Uptime Kuma, Cockpit (link and status only) |
| **Development and data** | Gitea, Forgejo, Postgres, MySQL |
| **Anything else** | Any JSON endpoint, and HTTP, TCP or ping checks |

[Apps](docs/apps.md) says what each one shows and which key or login it needs. To add one, see [Writing an integration](docs/integrations.md).

## Privacy and security

- **Your data stays with you.** There's no telemetry and no cloud account. Portalgoo contacts your apps, the alert channels you set up, and tweakcn when you import a theme from a link. If you choose a theme that uses a Google font, it loads from Google unless you [upload the font](docs/themes.md).
- **Keys stay on the server.** They're encrypted in the database or read from environment variables, and never sent to the browser.
- **Each machine has its own token.** It can only send that machine's readings, and you can revoke it.
- **Downloads are signed.** Every release has checksums signed with [minisign](https://jedisct1.github.io/minisign/); here's [how to check them](docs/agent.md#with-the-install-script).

[Security](docs/security.md) explains all of this and what's left to you. Please report vulnerabilities privately, as [SECURITY.md](SECURITY.md) describes.

## Upgrading

[Back up](docs/backups.md) `.env`, `config` and `data`, read the [changelog](CHANGELOG.md), then:

```bash
docker compose pull && docker compose up -d
```

The database updates itself on start. The `0.6` tag gets fixes only; change it in `compose.yaml` when you're ready for the next minor version.

## Documentation

| Start here | Using it | Running it |
|---|---|---|
| [Getting started](docs/getting-started.md) | [The dashboard](docs/dashboard.md) | [Install](docs/install.md) |
| [Moving from Homepage](docs/from-homepage.md) | [Machines](docs/machines.md) | [Host agent](docs/agent.md) |
| [Questions](docs/faq.md) | [Apps](docs/apps.md) | [Backups](docs/backups.md) |
| [Troubleshooting](docs/troubleshooting.md) | [Alerts](docs/alerts.md) | [Security](docs/security.md) |
| | [Themes and fonts](docs/themes.md) | [Configuration reference](docs/configuration.md) |

The [full list](docs/README.md) includes the API, the command line and plugins.

## Getting help

Start with [Troubleshooting](docs/troubleshooting.md), which is organised by symptom. If that doesn't solve it, [open an issue](https://github.com/kurtisdunn/portalgoo/issues/new/choose) with your version (Settings > About) and the log lines around the problem. Leave out `.env` and anything with a key in it. Ideas and requests for apps are welcome there too.

## Contributing

Portalgoo is a Next.js app and a worker in TypeScript, with the agent in Go. You need Node 26 and pnpm 12:

```bash
pnpm install
pnpm portalgoo dev-setup     # an empty ./config, and a key in apps/web/.env.local
pnpm dev                     # http://localhost:3000
```

[CONTRIBUTING.md](CONTRIBUTING.md) covers the checks to run and the rules the code keeps, and [SPEC.md](SPEC.md) is the design.

## Licence

[GNU Affero General Public License v3.0](LICENSE). You can use, change and share Portalgoo. If you run a changed version for other people, you must offer them your source code too.
