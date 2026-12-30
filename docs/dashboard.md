# The dashboard

One page that answers "is anything wrong?" and "what's everything doing?", on a phone and a laptop.

![The dashboard on a laptop](images/dashboard.jpg)

![The dashboard on a phone](images/phone-dashboard.jpg) ![Search on a phone answering "disk >50"](images/phone-search.jpg)

From the top: the header, the widgets (the [health row](health.md), the fleet row of machines, and any a plugin adds), then your groups of tiles, then footer links. Everything is in `dashboard.yaml`; the [configuration reference](configuration.md#dashboardyaml) lists every key.

## Tiles

A tile shows one thing: an app's live numbers, or a link.

```yaml
groups:
  - name: Media
    icon: clapperboard
    tiles:
      - integration: plex             # an id from integrations.yaml: live numbers and a status dot
        fields: [streams, movies]     # up to four; default: the integration's own choice
      - name: Wiki
        href: https://wiki.example.home
        check: { http: https://wiki.example.home }   # a status dot without an integration
```

- **The status dot** is green for up, yellow for needs a look, red for down, grey for asleep or not checked yet. Colour is never the only signal: hover or focus it for the word and the reason ("No answer after 8 s").
- **Numbers** refresh every 15 seconds while the page is visible (`polling.tiles` in portalgoo.yaml), and pause in a background tab. Several people looking at once still cost the app one call.
- **A tile for an app on a machine** (`host:` on the integration) shows grey while that machine is asleep on purpose, instead of red.
- **Opening a tile's menu**, or long-pressing it on a phone, shows the app's own detail panel when it has one.

Add tiles in the setup wizard, Settings, Dashboard, or the YAML. Containers can also add their own: see [Docker discovery](discovery.md).

## Groups and layout

Groups flow as columns on a laptop (`maxColumns` in portalgoo.yaml, default 4) and stack on a phone.

**Edit layout** (account menu, admins) lets you drag groups and tiles into a new order, make tiles wider, and collapse groups. Changes are kept as you make them. Anything set in `dashboard.yaml` (an `order`, a `span`) is pinned and shows a lock. When you're done:

- **Write to YAML** folds the layout into `dashboard.yaml`, comments kept.
- **Reset** drops the changes and goes back to the YAML as written.

If the config folder is read-only, the layout lives in the database only.

## Ask the homelab

![Search answering "server" with its state, numbers and actions](images/search.jpg)

Press `/` (or Ctrl K, ⌘K on a Mac) anywhere, or the search button in the header. It answers from what Portalgoo already knows; it never calls an app, and it shows only what you can already see.

| Type | It answers |
|---|---|
| A name: a machine, app, group or link (`plex`, `nas`) | Its state in words, its live numbers, and buttons to open it |
| A name and a metric (`nas cpu`, `plex streams`) | The value now and a 24-hour sparkline |
| A state: `down`, `warn`, `asleep`, `silent`, `ok`, `problems` | Everything in that state, each with its reason |
| A comparison: `disk >80`, `temp over 70`, `ram < 50`, `cpu >50`, `gpu >0` | Every matching disk, machine or GPU with its value, worst first |
| A kind: `backups`, `containers`, `disks`, `gpus`, `hosts`, `apps`, `power` | All of them, problems first |
| Nothing | What needs attention right now |

Arrows or Tab move between answers and their actions, Enter opens, Esc closes.

## Themes and fonts

Any [tweakcn](https://tweakcn.com) theme works: paste it or a link in Settings, Theme. Status colours stay fixed so red always means down. See [Themes and fonts](themes.md).

## Viewing without signing in

`auth.publicView: true` in portalgoo.yaml lets anyone who can reach Portalgoo see the dashboard; settings still need an admin. For a page safe to share outside your network, use the [status page](status-page.md) instead: it shows names and states only.
