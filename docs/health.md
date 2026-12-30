# Health row

Up to four cards across the top of the dashboard, each answering one question in plain words: "All 17 up", "2 down: Sonarr, Plex", "Nightly backup late: last ran 31 hours ago". A card turns yellow when something needs a look and red when something is down. Anything on a machine that's asleep on purpose shows grey and never counts against a card.

```yaml
# dashboard.yaml
widgets:
  - type: health
    cards: [services, backups, power, mounts]   # the defaults of each, or write a card out in full:
```

The setup wizard's Health row step writes this for you.

## Services

Every integration and every tile with a check. Down apps are named; apps on a sleeping machine are left out of the count.

```yaml
      - type: services
        exclude: [gitea]          # leave these integration ids (or check tile names) out
        hosts: true               # count machines too (or a list of host ids)
```

## Backups

Backup jobs the agents report (systemd units in the agent's `units:`), or any metric that holds the time of the last good backup. Late is yellow, twice as late is red, a failed run is red.

```yaml
      - type: backups
        name: Nightly backup
        maxAge: 26h
        sources:                                              # default: every unit the agents report
          - { host: server, unit: backup }
          - { host: nas, metric: custom.restic.last, name: NAS }   # epoch seconds, from a custom collector
```

## Power

Laptops and Macs on battery, and UPSes read by a custom collector. One machine on battery is yellow; every awake machine on battery at once is a power cut, red.

```yaml
      - type: power
        ups: [{ host: server, onBattery: custom.ups.on_battery, charge: custom.ups.charge }]
        lowBattery: 20
```

## Disks (mounts)

Every disk the agents report, how full it is, and whether one is missing. It also lists any drive failing its SMART check or wearing out, and any degraded RAID array, on the same machines (see [Machines](machines.md#disk-health)).

```yaml
      - type: mounts
        mounts: [{ host: server, path: /Volumes/Media, name: Media, servedBy: nas }]   # default: every disk
        warnAt: 90               # percent full
        downAt: 97
        diskHealth: true         # failing drives and degraded arrays too
```

`servedBy` names the machine a network share comes from: while that machine sleeps, the share reads asleep instead of missing.

## Your own cards

```yaml
      - { type: check, name: NAS, check: { ping: 192.168.1.9 } }
      - { type: metric, name: CPU temp, host: server, key: temp.cpu, warnAbove: 75, downAbove: 85, unit: °C }
```

A `check` card is a plain HTTP, TCP or ping check. A `metric` card watches any number a host reports, with `warnAbove`, `downAbove`, `warnBelow` and `downBelow`.

## Alerts from the health row

An alert rule can watch a card: `health: backups` sends a message when the Backups card turns red. See [Alerts](alerts.md).
