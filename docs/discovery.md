# Docker discovery

Containers can describe their own tiles with labels, so a new app shows up on the dashboard without touching `dashboard.yaml`. The [agent](agent.md) on the Docker host reads the labels and sends them to Portalgoo; the Portalgoo server needs no Docker socket of its own.

## Labels

```yaml
# docker compose, on any host running the agent with containers: set
services:
  jellyfin:
    image: jellyfin/jellyfin
    labels:
      portalgoo.group: Media                    # the group to put it in (made if missing; default "Discovered")
      portalgoo.name: Jellyfin
      portalgoo.icon: jellyfin
      portalgoo.href: https://jellyfin.example.home
      portalgoo.description: Films and TV
      # For live numbers, make it an integration instance too:
      portalgoo.type: jellyfin
      portalgoo.url: http://jellyfin:8096
      portalgoo.secret: jellyfin_key            # the name of a secret, never the key itself
      portalgoo.fields: streams,movies,series   # up to four
```

| Label | Meaning |
|---|---|
| `portalgoo.name`, `portalgoo.group`, `portalgoo.icon`, `portalgoo.href`, `portalgoo.description` | The tile |
| `portalgoo.type` | An integration type from [Apps](apps.md): the tile gets live numbers |
| `portalgoo.url` | The instance's `url` option |
| `portalgoo.secret` | The secret holding the key, for a type with one secret. Set its value in Settings > Keys and passwords |
| `portalgoo.secret.<option>` | The secret for a named option, for types with several (`portalgoo.secret.username`, `portalgoo.secret.password`) |
| `portalgoo.options.<option>` | Any other option; `true`, `false` and numbers are read as such (`portalgoo.options.server: emby`) |
| `portalgoo.fields` | Fields to show, comma-separated |
| `portalgoo.id` | The instance id (default `<host>-<container>`) |

Only `portalgoo.*` labels leave the host. Other labels often hold secrets, so the agent never sends them.

## What happens

- A labelled container's tile appears within a minute of the container starting, and goes when the container is removed. A stopped container's link tile says so.
- **YAML wins.** If the instance id is already in `integrations.yaml`, or a tile of the same name is already in that group, the labels are ignored. Settings, Dashboard lists every discovered tile and every ignored label, with the reason.
- In **Edit layout**, discovered tiles carry a **Discovered** button: it says which container they came from, and **Add to dashboard.yaml** turns the tile into a normal one, after which its labels are ignored.
- A discovered app keeps no history until it's in YAML (the worker reads the YAML only).

## Turning it off

`discovery: false` in portalgoo.yaml turns it off everywhere; `discovery: false` on a host in hosts.yaml turns it off for that machine.
