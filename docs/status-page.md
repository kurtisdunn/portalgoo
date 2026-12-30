# Status page

![The status page: each service and machine with 90 days of uptime bars](images/status-page.jpg)

A simple page at `/status` with the apps and machines you choose: each one's state now and a bar per day for the last 90 days, with the share of time it was up. Make it public to share with the people who use your services, without giving them the dashboard.

```yaml
# portalgoo.yaml
statusPage:
  enabled: true
  public: true                  # no sign-in needed; otherwise viewers only
  title: Home lab status        # default: your dashboard title plus "status"
  description: Films, photos and files for the family.
  services: [plex, immich]      # integration ids, in this order
  hosts: [nas]                  # host ids
  days: 90
```

## What it shows, and doesn't

Names and states only. No numbers, addresses, links or error text ever reach it, so it's safe to put on the internet behind your reverse proxy.

- **Up**, **needs a look**, **down**, **asleep** (a machine off on purpose, which counts neither for nor against) and **no data**.
- The headline says what's down or needs a look, or "Everything is up".
- Each bar is one UTC day, coloured by the worst state that day; hover for the date and the share of time up.

## Where the history comes from

Portalgoo starts recording each listed app and machine when you list it, every minute, writing only when its state changes. So the bars begin on the day you add something; earlier days show as no data. The page reloads its data every minute while it's open.

## Making it public

With `public: true` it's the only page besides sign-in that needs no account. To publish just this page and keep the rest private, have your reverse proxy pass `/status` and what the page loads (`/_next/`, `/theme.css`, `/fonts/`, `/assets/`) and refuse everything else from outside.
