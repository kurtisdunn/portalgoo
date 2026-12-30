# Machines

Every machine in `hosts.yaml` has a card in the fleet row: its state ("Up 3 days", "Asleep until 07:00", "Not responding"), four gauges and a line of details. Click one for its full view, which has its own address (`/hosts/<id>`) to bookmark or share with another viewer. To get the numbers, install the [host agent](agent.md) on it; a machine without one is only pinged.

## States

| State | Means |
|---|---|
| Up | The agent sent its numbers in the last 3 minutes (or the ping answered) |
| Needs a look | Up, but a disk is over 90% full, the CPU is over 85 °C, or a watched backup job failed |
| Asleep | Silent on purpose: inside a `schedule.asleep` window, set to `sleepsOnIdle`, or the Mac said it was going to sleep. Grey, never red |
| Not responding | Silent for 3 minutes otherwise |
| No data yet | Never heard from |

```yaml
# hosts.yaml
hosts:
  - id: mac
    name: Mac mini
    schedule:
      asleep: ["01:00-07:00"]      # off on purpose at night, server time zone
      sleepsOnIdle: true           # any silence means asleep
    gauges: [cpu, ram, disk:/Volumes/Media, temp]
    links: [{ label: Docs, url: https://wiki.example.home/mac }]
```

## The machine view

![The machine view: gauges, CPU and load over 24 hours](images/machine-view.jpg)

A range switch (1h, 24h, 7d, 30d, 1y) sets every chart at once and stays in the address. Each section has a one-line summary in words and a **Table** button showing the same numbers as a table. Sections with nothing to show are left out.

| Section | Shows |
|---|---|
| Now | CPU, RAM, the main disk and temperature as gauges |
| CPU, Load, Memory, Temperature | History over the range; load has a line at the number of cores |
| Network, Disk I/O | Download and upload, reads and writes |
| Disks, Disk growth | Space per volume now, used space over time, and a "full by" date when the trend is clear |
| Disk health | Each drive's SMART verdict, temperature, wear and power-on time, and software RAID arrays |
| GPU | Use, memory, power and temperature per GPU |
| Containers | Every container with its state, CPU and memory, sortable, with a CPU sparkline |
| Uptime | One cell per hour or day: up, asleep or down, and the share of time up (not counting scheduled sleep) |
| When it's busy | CPU by hour and weekday over 30 days: the nightly backup, the morning download rush |
| Power, Backups | Battery history and on-battery moments; each backup run with its result |
| Apps on this machine | Tiles of the integrations with `host:` set to this machine, and their own detail panels |

## Disk health

![The Storage tab: a drive with reallocated sectors, disk reads and writes, and growth](images/disk-health.jpg)

The agent reads every drive's SMART data with `smartctl` once an hour, without waking drives that are spun down, and Linux software RAID (`/proc/mdstat`) every minute. A drive failing its check, with reallocated or pending sectors, or past 90% of its rated wear, shows yellow or red here and in the health row's Disks card, and the change is recorded. Install smartmontools on the machine and give the agent access (see [Host agent](agent.md#disk-health-and-gpus)); until then the card says what's missing.

## GPUs

Nvidia cards through `nvidia-smi`, AMD and Intel cards from `/sys` on Linux. Intel's driver gives no busy figure, so Intel cards show temperature and power only.

## Wake a sleeping machine

Give a machine `wol:` in hosts.yaml and admins get a **Wake** button:

```yaml
  - id: nas
    name: NAS
    wol: {}                         # the MAC the agent reported; or set it:
    # wol: { mac: "aa:bb:cc:dd:ee:ff", broadcast: 192.168.1.255, port: 9 }
```

Portalgoo sends the Wake-on-LAN packet from its own machine. In Docker that packet only reaches your network with `network_mode: host` or a macvlan network; on the default bridge network it goes nowhere.

## Restart a container

With `actions: true` in a machine's agent config, admins get a restart button next to each of its containers. The agent picks up the request within a minute and reports how it went, under the Containers table. It needs a Docker connection that allows restarts: the plain socket does, a read-only socket proxy doesn't (it says so). See [Host agent](agent.md#restarting-containers-from-portalgoo).

## Comparing machines

The fleet page (`/fleet`) puts every machine's charts side by side over the same range.
