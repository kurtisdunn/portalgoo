# Alerts

A message when something goes wrong and one when it's fine again, never one per check. Rules and channels live in `alerts.yaml` in the config folder; the setup wizard's Alerts step writes a first channel and a few rules for you. Settings, Alerts adds, changes and removes them, sets quiet hours and reminders, and shows what's firing now and what happened lately, with a **Send test** button for each channel.

![Settings, Alerts: channels with Send test, rules, quiet hours](images/alerts.jpg)

```yaml
# alerts.yaml
channels:
  - { id: phone, type: ntfy, topic: my-homelab-x7f2 }
rules:
  - { id: disk-full, name: Disk nearly full, metric: disk, above: 90, for: 10m }
  - { id: silent, name: Machine not responding, host: silent, for: 5m, urgent: true }
  - { id: backups, name: Backups failing, health: backups }
  - { id: apps, name: App down, service: down, for: 3m }
quietHours: 23:00-07:00
```

## Channels

| Type | Settings | Notes |
|---|---|---|
| `ntfy` | `topic`, `url` (default `https://ntfy.sh`), `token` (a secret, for a protected topic) | Subscribe to the topic in the ntfy app. On the public server, anyone who knows the topic can read it: make it hard to guess, or run your own ntfy |
| `email` | `host`, `port` (587), `secure` (true for port 465), `username`, `password` (a secret), `from`, `to` (a list) | STARTTLS on 587 |
| `discord` | `url`: the channel's webhook URL, as a secret | Mentions are turned off |
| `webhook` | `url`, `token` (a secret, sent as `Authorization: Bearer`) | JSON body below |

Secrets are written as `{ secret: name }` and set in Settings > Keys and passwords (or as `PORTALGOO_SECRET_<NAME>`). Every channel has an `id`, and an optional `name` for the settings page.

A webhook receives:

```json
{
  "title": "Server /srv: Disk nearly full",
  "body": "Server /srv: 92% full (over 90%).\nPortalgoo: https://portalgoo.example.home",
  "state": "firing",
  "rule": "disk-full",
  "ruleName": "Disk nearly full",
  "subject": "Server /srv",
  "words": "92% full (over 90%)",
  "urgent": false,
  "lastedSeconds": 600
}
```

`state` is `firing`, `reminder` or `cleared`.

## Rules

Every rule has an `id`, a `name` and one of the kinds below.

| Kind | Watches | Waits by default |
|---|---|---|
| `metric:` with `above:` or `below:` | `cpu`, `ram`, `disk` (each disk), `temp` (CPU, drives, GPUs), `gpu`, `load`, `battery`, `swap`, or any metric key a host reports (`custom.ups.charge`; `*` matches one part) | 5 minutes |
| `host:` | `silent` (not responding), `needs-a-look`, or `not-up` (either) | 5 minutes |
| `health:` | A [health row](health.md) card by kind or title turning red; `level: degraded` for yellow too | no wait |
| `service:` | `down` (or `degraded`) for every app, or the ids in `instances:` | no wait |

Options on any rule:

| Option | Meaning |
|---|---|
| `for: 10m` | How long it must last before a message |
| `hosts: [server, nas]` | Only these machines (metric and host rules) |
| `notify: [phone]` | Only these channels (default: every channel) |
| `urgent: true` | Sent during quiet hours too |
| `repeat: 6h` | A reminder this often while it lasts (`repeat:` at the top sets it for every rule) |

## How messages behave

- Each subject is separate: two full disks are two alerts, each clearing on its own.
- A machine asleep on purpose never alerts, and neither do apps on it. An alert that was firing when the machine went to sleep stays as it is until it wakes.
- In quiet hours, non-urgent alerts wait until the hours end; if the problem has cleared by then, nobody hears about it.
- After a restart Portalgoo remembers what's firing, so it doesn't send those again.
- A channel that fails is logged once when it starts failing and once when it works again.
