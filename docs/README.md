# Portalgoo documentation

Portalgoo is a self-hosted dashboard for a home lab: the apps you run, the machines they run on, and their history, on one page that tells you whether anything is wrong.

## Start here

| Page | Covers |
|---|---|
| [Getting started](getting-started.md) | Docker Compose to a working dashboard in ten minutes, with the setup wizard |
| [Moving from Homepage](from-homepage.md) | What the importer brings across, and what's different |
| [Questions](faq.md) | Short answers to the usual ones |

## Using Portalgoo

| Page | Covers |
|---|---|
| [The dashboard](dashboard.md) | Tiles, groups, editing the layout, and "Ask the homelab" search |
| [Health row](health.md) | The cards that say whether anything is wrong, and their settings |
| [Machines](machines.md) | Host states, the machine view, disk health, GPUs, Wake-on-LAN and restarting containers |
| [Apps](apps.md) | Every app Portalgoo reads, and the key or login each one needs |
| [Docker discovery](discovery.md) | Containers that add their own tiles with `portalgoo.*` labels |
| [Alerts](alerts.md) | ntfy, email, Discord and webhooks; rules, quiet hours and reminders |
| [Status page](status-page.md) | A public page with uptime history |
| [Themes and fonts](themes.md) | Importing a tweakcn theme, the palette check, uploading fonts |
| [Sign-in and users](auth.md) | The first admin, roles, invite links, single sign-on, secrets |

## Running it

| Page | Covers |
|---|---|
| [Install](install.md) | Docker and Compose with SQLite, Postgres or MySQL; the environment; reverse proxies; upgrades and image tags |
| [Host agent](agent.md) | Installing `portalgoo-agent` on Linux, macOS, Windows and Docker hosts; what it sends; its config |
| [Backups](backups.md) | What to back up, how, and how to restore |
| [Security](security.md) | What Portalgoo protects and how, and what's up to you |
| [Troubleshooting](troubleshooting.md) | Sign-in, config, tiles, agents, actions and alerts, by symptom |

## Reference

| Page | Covers |
|---|---|
| [Configuration reference](configuration.md) | Every key in every config file, and every integration's options and fields. Generated from the schemas |
| [Commands](cli.md) | `portalgoo` and `portalgoo-agent` |
| [API](api.md) | `status.json` for scripts, the agent protocol, and the routes the pages use |
| [Writing an integration](integrations.md) | The integration contract, testing against recorded answers |
| [Writing a plugin](plugins.md) | Widgets, themes, fonts, assets, collectors and tables in a plugin of your own |
| [Releasing](releasing.md) | Versions, the changelog, the release workflow, signed downloads |

Machine-readable: the config schemas in [schema/](schema/) (also served by Portalgoo at `/schema/<file>.json`) and the agent protocol in [agent-protocol.schema.json](agent-protocol.schema.json).
