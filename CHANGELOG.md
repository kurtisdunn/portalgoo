# Changelog

Every release of Portalgoo and its agent, newest first. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [semantic versioning](https://semver.org/spec/v2.0.0.html): until 1.0, a minor version may change the config or the agent protocol, and its notes say how to move over.

Write changes under **Unreleased** as they're made. `scripts/version.sh <version>` turns that section into the release, and the release page shows it.

## [Unreleased]

## [0.6.0] - 2026-12-31

### Changed

- Updated the libraries Portalgoo is built on, including Next.js 16.5 and Better Auth 1.7.32.
- Runs on Node 26, supported until April 2029, in place of Node 22. The Docker image has it; building from source needs Node 26 and pnpm 12.

The config and the agents need no changes. If your `compose.yaml` says `portalgoo:0.5`, change it to `portalgoo:0.6`; 0.5 agents keep working until you update them.

### Fixed

- On charts where two lines end close together, like disk reads and writes, their names no longer overlap or go missing.

## [0.5.2] - 2026-12-31

### Fixed

- Settings > Machines links to agent downloads that exist. 0.5.1 came out as Docker images only, because its macOS agent couldn't be built, so its links led nowhere. This release has the 0.5.1 fix and every download.

## [0.5.1] - 2026-12-31

### Fixed

- The agent's Docker image for ARM machines, like a Raspberry Pi, held the Intel build and didn't start. The 0.5.0 image has this problem; the 0.5.0 image for Intel and AMD machines is fine.

## [0.5.0] - 2026-12-31

The first public release: the dashboard, the agent, history, alerts and the status page.

### Added

- **Dashboard.** Groups of tiles with live numbers from your apps, a health panel that says in one line whether everything's working, and a row of machines with live gauges. Rearrange it by dragging, on a laptop or a phone.
- **Apps.** Sonarr, Radarr, Prowlarr, qBittorrent, NZBGet, Plex, Jellyfin and Emby, Home Assistant, UniFi, Proxmox, TrueNAS, Pi-hole, AdGuard Home, Uptime Kuma, Gitea, Cockpit, Docker, Postgres and MySQL, plus any JSON endpoint and plain HTTP, TCP and ping checks. Tiles can also come from Docker container labels.
- **Machines.** A small agent for Linux (amd64, arm64, armv7), macOS (Apple silicon and Intel, back to 10.13) and Windows (x86-64 and ARM) that reports CPU, memory, disks, temperatures, network, containers, VMs, backups, disk health, RAID and GPUs every minute. Machines that sleep on purpose show grey, never red.
- **Backup runs.** Each run of the systemd units you name, with its result, how long it took and the end of its log; for `restic backup --json`, also what it stored and how fast.
- **History.** Minute-by-minute for two days, every 15 minutes for 90 days and hourly for a year, on SQLite, Postgres or MySQL. Each machine has a full view with charts, uptime, a "when it's busy" heatmap and disk growth with a "full by" date.
- **Ask the homelab.** Press `/` and type a name, `down`, `disk >80` or `nas cpu`.
- **Alerts** to ntfy, email, Discord or a webhook: one message when something breaks and one when it's fixed, with quiet hours and reminders.
- **Status page** with uptime history, to share with the people who use your services.
- **Settings in the browser** that write the YAML config and keep its comments, a setup wizard, a Homepage importer, sign-in with admin and viewer roles, invites and single sign-on (OpenID Connect).
- **Themes** from tweakcn, by pasting the CSS or a link, with a live preview and a check that chart colours can be told apart.
- **Plugins** compiled into the build, which can add integrations, widgets, collectors and themes. `example-pack` is one to copy from, and private ones can join your own image.
- **Releases** with images for Portalgoo and its agent on GitHub's registry, the agent downloads, and `SHA256SUMS` signed with minisign.
