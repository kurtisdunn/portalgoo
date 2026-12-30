# Moving from Homepage

Portalgoo reads Homepage's config and turns it into its own, so you don't start from scratch. Your groups, services, links and most widgets come across; Homepage itself is untouched, so you can run both side by side until you're happy.

## What carries over

| Homepage | Portalgoo |
|---|---|
| A group in `services.yaml` | A group, in the same order |
| A service | A tile, with its name, `href`, icon and description |
| A `widget:` Portalgoo knows | An integration instance, and the tile shows the same fields (renamed where Portalgoo's names differ) |
| `customapi` widgets | `http-json` instances with the same URL, headers, fields and formats |
| `siteMonitor` / `ping` on a service without a widget | A check on the tile (HTTP or ping) |
| `bookmarks.yaml` | Groups of link tiles |
| `settings.yaml` title | The dashboard title |
| `{{HOMEPAGE_VAR_X}}` and `{{HOMEPAGE_FILE_X}}` | A secret named `x`; set it in Settings > Keys and passwords, or as `PORTALGOO_SECRET_X` |
| An API key written out in plain text | A secret to set by hand: Portalgoo never copies key values out of the files |

Widgets Portalgoo knows: Sonarr, Radarr, Prowlarr, qBittorrent, NZBGet, Plex, Jellyfin, Emby, Home Assistant, UniFi, Gitea, Proxmox, Pi-hole, AdGuard Home, Uptime Kuma, TrueNAS, and `customapi`. Any other widget becomes a plain link tile, and the import's notes list each one.

What doesn't carry over: `custom.css` and `custom.js`, Homepage's own information widgets (weather, search, resources), and Docker label discovery settings. The notes say so for each. Portalgoo has its own [Docker discovery](discovery.md) with `portalgoo.*` labels, and machine numbers come from the [agent](agent.md) instead of the resources widget.

## In the setup wizard

The wizard's Import step takes the files by paste or upload. Press **Preview** to see how many groups, tiles and integrations it would make and the notes; nothing is written until **Import it**. If the dashboard already has tiles, you tick a box to replace them. Then it asks for each key Homepage held and stores them encrypted.

You can reopen the step later at `/welcome?step=import`.

## From the command line

With Homepage's config folder on the machine where Portalgoo runs:

```bash
docker compose exec portalgoo portalgoo import homepage /path/to/homepage/config --out /config-from-homepage
```

It writes a new folder (never over an existing one) and prints the notes and the `PORTALGOO_SECRET_*` variables to set. Look it over, then use it as your config folder.

## Differences worth knowing

- **One config, many files.** Portalgoo's settings live in `portalgoo.yaml`, `hosts.yaml`, `integrations.yaml`, `dashboard.yaml` and `alerts.yaml`. Integrations are defined once and tiles refer to them by id, so two tiles can show one app.
- **Settings pages and YAML agree.** Everything the settings pages do is written to the same files, keeping your comments. YAML you write by hand is never overwritten except where you change it in the browser.
- **Sign-in is built in.** Viewers and admins, invite links, and single sign-on. Or let anyone on the network look (`auth.publicView`).
- **Machines are first class.** The agent sends CPU, memory, disks, containers, disk health and more every minute, and keeps a year of history. Click a machine for its full view.
- **Secrets are encrypted** in the database, or come from `PORTALGOO_SECRET_*` variables. The YAML only names them.
