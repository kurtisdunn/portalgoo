# Host agent

`portalgoo-agent` is a small program that runs on each machine and sends its numbers to Portalgoo once a minute: CPU, memory, temperature, disks, network, battery, containers, VMs, systemd units and anything a script of yours prints. It pushes, so Portalgoo never needs SSH keys or open ports on your machines, and it writes nothing to the host's disk.

## Builds

| Platform | Binary |
|---|---|
| Linux, x86-64 | `portalgoo-agent-linux-amd64` |
| Linux, 64-bit ARM (Raspberry Pi 4 and 5 with a 64-bit OS) | `portalgoo-agent-linux-arm64` |
| Linux, 32-bit ARM | `portalgoo-agent-linux-armv7` |
| macOS 13 and later, Apple silicon | `portalgoo-agent-darwin-arm64` |
| macOS 13 and later, Intel | `portalgoo-agent-darwin-amd64` |
| macOS 10.13 to 12, Intel | `portalgoo-agent-darwin-amd64-legacy` (built with Go 1.20, the last Go for High Sierra; Go no longer fixes security problems in it, so use it only where the current build won't run) |
| Windows 10 and later, Windows Server 2016 and later, x86-64 | `portalgoo-agent-windows-amd64.exe` |
| Windows on ARM | `portalgoo-agent-windows-arm64.exe` |
| Docker hosts | the `ghcr.io/kurtisdunn/portalgoo-agent` image |

`agent/build.sh` builds them all into `agent/bin/` (on a Mac, since the macOS builds use cgo).

## 1. Add the host and get a token

Add the machine to `hosts.yaml` with `agent: true`:

```yaml
hosts:
  - id: server
    name: Server
    role: Docker host
    agent: true
```

Then create its token, either in Settings > Machines or on the command line:

```bash
docker compose exec portalgoo portalgoo agent-token server
```

The token (`hgr_ag_...`) is shown once. Portalgoo stores only a hash of it. A token can only send data for its own host and never opens the dashboard. `portalgoo agent-token --list` shows tokens and when each was last used; `portalgoo agent-token --revoke <id>` revokes one.

## 2. Write the config

`/etc/portalgoo-agent.yaml` on Linux, `/Library/Application Support/portalgoo-agent/config.yaml` on macOS:

```yaml
server: https://portalgoo.example.home
token: hgr_ag_...
interval: 60s          # how often a batch is sent
sample: 15s            # how often counters are read inside a batch (averaged)
# caFile: /etc/portalgoo-agent/root-ca.crt     # if Portalgoo's certificate is from a private CA
# disks: [/, /srv]                          # default: every real local filesystem
# containers: true                          # the Docker socket, or a socket proxy URL like http://127.0.0.1:2375
# libvirt: true                             # VM states, if virsh is present
# units: [backup]                           # systemd units: last result and run, the timer's next run
# smart: true                               # disk health with smartctl, once an hour (needs smartmontools)
# gpu: true                                 # GPU use, memory, power and temperature (Linux)
# actions: false                            # let admins restart this host's containers from Portalgoo
# collectors:                               # your own: a command printing one JSON object
#   - name: raid
#     command: [/usr/local/libexec/portalgoo/raid-status.sh]
#     every: 5m
#     timeout: 10s
```

The file holds the token, so make it readable by root only: `chmod 600`.

Check it before installing the service. This collects one batch and prints the request it would send, sending nothing:

```bash
sudo portalgoo-agent -config /etc/portalgoo-agent.yaml -once
```

## 3. Install it

### With the install script

Every [release](https://github.com/kurtisdunn/portalgoo/releases) has the archives attached, with `SHA256SUMS` and its signature. Download the one for the machine, and check it against the project's key (`minisign.pub` at the top of the repo) before installing:

```bash
minisign -Vm SHA256SUMS -p minisign.pub
sha256sum -c SHA256SUMS --ignore-missing     # macOS: shasum -a 256 -c SHA256SUMS --ignore-missing
```

To build them yourself, `agent/package.sh` packs the builds into release archives: `portalgoo-agent-<version>-linux-<arch>.tar.gz` and `portalgoo-agent-<version>-macos.tar.gz` (all three macOS builds; the script picks the right one, including the legacy build on macOS 10.13 to 12). Each unpacks to `portalgoo-agent/`, with an `install.sh` that copies the binary, writes a root-only config and starts the service:

```bash
tar xzf portalgoo-agent-0.5.2-linux-amd64.tar.gz
sudo ./portalgoo-agent/install.sh --server https://portalgoo.example.home --token hgr_ag_... [--ca root-ca.crt]
sudo ./portalgoo-agent/install.sh --uninstall
```

Edit the config afterwards for `disks`, `units`, `containers` and collectors, then restart the service. The sections below do the same by hand.

On Windows, unzip `portalgoo-agent-<version>-windows-<amd64|arm64>.zip` and run its `install.ps1` from an elevated PowerShell. It installs the agent as the `portalgoo-agent` service (LocalSystem, automatic start, restarted after a crash), with the binary in `C:\Program Files\portalgoo-agent` and the config, readable only by Administrators and SYSTEM, at `C:\ProgramData\portalgoo-agent\config.yaml`. The log is `portalgoo-agent.log` beside the config.

```powershell
Expand-Archive portalgoo-agent-0.5.2-windows-amd64.zip .
.\portalgoo-agent\install.ps1 -Server https://portalgoo.example.home -Token hgr_ag_... [-Ca root-ca.crt]
.\portalgoo-agent\install.ps1 -Uninstall
```

Windows reports CPU, memory, disks, network, uptime and the battery. Containers, libvirt and systemd units don't apply there. A Windows machine doesn't announce sleep, so for one that's often off on purpose (a VM started on demand, say), set `sleepsOnIdle` on the host and it shows Asleep, not Not responding.


### By hand: Linux (systemd)

```bash
sudo install -m 755 portalgoo-agent-linux-amd64 /usr/local/bin/portalgoo-agent
sudo install -m 600 portalgoo-agent.yaml /etc/portalgoo-agent.yaml
```

`/etc/systemd/system/portalgoo-agent.service`:

```ini
[Unit]
Description=Portalgoo host agent
After=network-online.target
Wants=network-online.target

[Service]
ExecStart=/usr/local/bin/portalgoo-agent -config %d/config
LoadCredential=config:/etc/portalgoo-agent.yaml
DynamicUser=yes
# Read the Docker socket and libvirt (drop the groups you don't have)
SupplementaryGroups=docker libvirt systemd-journal
ProtectSystem=strict
ProtectHome=read-only
PrivateTmp=yes
NoNewPrivileges=yes
Restart=always
RestartSec=10

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now portalgoo-agent
journalctl -u portalgoo-agent -f
```

The agent runs as a throwaway user and reads its root-only config through systemd's credentials (`%d` is the credentials folder; systemd 248 or later). Remove `SupplementaryGroups` entries for groups the machine doesn't have, or the unit won't start.

VM states come from libvirt's read-only connection (`virsh -r`), which any user may use, so no libvirt group is needed. On SELinux hosts (Rocky, RHEL, Fedora) a dynamic user can't run `virsh` at all ("Failed to execute /bin/virsh: Permission denied"). There, give the agent a fixed system user with a drop-in:

```bash
sudo useradd --system --no-create-home --home-dir / --shell /sbin/nologin portalgoo-agent
sudo mkdir -p /etc/systemd/system/portalgoo-agent.service.d
printf '[Service]\nDynamicUser=no\nUser=portalgoo-agent\nGroup=portalgoo-agent\n' | sudo tee /etc/systemd/system/portalgoo-agent.service.d/user.conf
sudo systemctl daemon-reload && sudo systemctl restart portalgoo-agent
```

### By hand: macOS (launchd)

```bash
sudo install -m 755 portalgoo-agent-darwin-arm64 /usr/local/bin/portalgoo-agent
sudo mkdir -p "/Library/Application Support/portalgoo-agent"
sudo install -m 600 config.yaml "/Library/Application Support/portalgoo-agent/config.yaml"
```

`/Library/LaunchDaemons/dev.portalgoo.agent.plist`:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>dev.portalgoo.agent</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/local/bin/portalgoo-agent</string>
    <string>-config</string>
    <string>/Library/Application Support/portalgoo-agent/config.yaml</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardErrorPath</key><string>/var/log/portalgoo-agent.log</string>
</dict>
</plist>
```

```bash
sudo launchctl bootstrap system /Library/LaunchDaemons/dev.portalgoo.agent.plist
tail -f /var/log/portalgoo-agent.log
```

A system daemon (rather than a per-user agent) can read every disk and the battery. On macOS the agent also tells Portalgoo when the Mac goes to sleep, so the dashboard shows Asleep at once instead of waiting for silence.

On a Mac older than macOS 13, use the `-legacy` binary.

### Docker

```bash
docker run -d --name portalgoo-agent --restart unless-stopped --pid host --network host \
  -v /proc:/host/proc:ro -v /sys:/host/sys:ro -v /etc/os-release:/host/etc/os-release:ro \
  -v /var/run/docker.sock:/var/run/docker.sock:ro -v /:/rootfs:ro \
  -e PORTALGOO_AGENT_SERVER=https://portalgoo.example.home -e PORTALGOO_AGENT_TOKEN=hgr_ag_... \
  portalgoo-agent
```

`PORTALGOO_AGENT_SERVER` and `PORTALGOO_AGENT_TOKEN` override the config file. Reading the host's `/proc`, `/sys` and root filesystem read-only, the container reports the host, not itself.

## 4. Check it arrived

Within a minute the host turns green on the dashboard, and `portalgoo agent-token --list` shows the token's last use. If not, the agent's log says why: a wrong or revoked token is logged once an hour while it keeps retrying every 5 minutes.

## What it sends

| Metric | Keys |
|---|---|
| CPU | `cpu.percent` (the minute's average of 15 s samples), `cpu.load1`, `cpu.load5` |
| Memory | `mem.total`, `mem.used`, `mem.available`, `mem.cached`, `swap.used` |
| Temperature | `temp.cpu` (not on Apple silicon) |
| Disks | `disk.<mount>.total`, `.used`, `.free` |
| Disk I/O | `diskio.read_bps`, `diskio.write_bps`, `diskio.busy_percent` |
| Network | `net.rx_bps`, `net.tx_bps`, physical interfaces only |
| Battery | `battery.percent`, `battery.on_ac` |
| Uptime | `uptime.seconds` |
| Containers | `container.<name>.cpu_percent`, `.mem_bytes`, `.state` |
| VMs | `vm.<name>.state` |
| Systemd units | `unit.<name>.result`, `.last_run`, `.next_run`, and a run event for each finished run (see below) |
| Your collectors | `custom.<name>.<key>`: numbers and true/false become metrics, strings become states |
| Disk health | `smart.<device>.healthy`, `.temp`, `.power_on_hours`, `.reallocated`, `.pending`, `.media_errors`, `.wear_percent` |
| Software RAID | `raid.<array>.degraded`, `.sync_percent`, `.state` (Linux mdraid) |
| GPU | `gpu.<id>.percent`, `.mem_used`, `.mem_total`, `.power_watts`, `.temp` |

It also sends an inventory (OS, kernel, CPU model, cores, memory, disks, interfaces, labelled containers, agent version) at start and whenever it changes.

### Backup runs

For each unit in `units:`, the agent reports every finished run once: whether it worked, when it started and ended, and the last 40 lines of its log, with anything that looks like a password or token blanked out. If the job runs `restic backup --json`, it also picks up restic's summary of each backup: how much was new, how much was stored and how long it took, which the machine view's Backups card shows as the run's speed. Add `--json` to your restic `backup` commands (keep `-q`, so only the summary is printed).

Reading the log needs the journal: the packaged unit asks for the `systemd-journal` group. Without it, runs still show, without their log or restic numbers.

### Disk health and GPUs

Disk health comes from `smartctl`, so install smartmontools (`dnf install smartmontools`, `apt install smartmontools`, `brew install smartmontools`). The agent reads every disk once an hour and skips disks that are spun down, so it never wakes one. smartctl needs to open the disks: on Linux run the agent as root, or add `disk` to `SupplementaryGroups=` in its unit; on macOS give it full disk access. Without smartctl or the access, the machine view's Disk health card says which is missing. Raspberry Pi and other boards with eMMC storage report wear without smartctl.

A disk failing its SMART check, a growing count of reallocated or pending sectors, an SSD past 90% of its rated wear, or a degraded RAID array shows in the machine view and in the health row's Mounts card, and the change is recorded as an event.

GPUs: Nvidia cards need the driver's `nvidia-smi`; AMD and Intel cards are read from `/sys` on Linux. Intel's driver doesn't give a busy percentage, so Intel cards show temperature and power only. Apple GPUs aren't read.

### Restarting containers from Portalgoo

With `actions: true` (and `containers:` set), admins get a restart button next to each container in the machine view. The agent can't be called from outside, so Portalgoo hands it the request in the answer to its next send, within a minute, and the agent reports back straight after. It needs a Docker connection that allows restarts: the plain socket does, a read-only socket proxy doesn't (the machine view then says Docker refused). Leave it off on hosts where you'd rather nobody could.

### Docker discovery

With `containers:` set, the agent also sends the `portalgoo.*` labels of each container that has them, and nothing else: other labels often hold secrets, so they never leave the host. Portalgoo turns each labelled container into a tile:

```yaml
services:
  jellyfin:
    image: jellyfin/jellyfin
    labels:
      portalgoo.group: Media
      portalgoo.name: Jellyfin
      portalgoo.href: https://jellyfin.example.home
      portalgoo.type: jellyfin            # live numbers from the integration
      portalgoo.url: http://jellyfin:8096
      portalgoo.secret: jellyfin_key      # the name of a secret in Settings > Keys and passwords, never the key itself
```

The tile appears within a minute. Anything already in your YAML wins. In edit mode a discovered tile's **Discovered** menu adds it to dashboard.yaml for good. `discovery: false` in portalgoo.yaml, or on a host in hosts.yaml, turns it off.

## Host states

| State | Means |
|---|---|
| Up | A batch arrived in the last 3 minutes |
| Asleep | Silent, and the host is in a `schedule.asleep` window, has `sleepsOnIdle`, or said it was going to sleep. Grey, never red |
| Not responding | Silent for 3 minutes otherwise |
| Needs a look | Up, but a disk is over 90% full, the CPU is over 85 °C, or a watched systemd unit failed |
| No data yet | Never heard from |

## The protocol

For writing your own agent, or checking what goes over the wire. The full schema is [agent-protocol.schema.json](agent-protocol.schema.json); `portalgoo-agent -once` prints a real request.

`POST /api/agent/v1/ingest` with `Authorization: Bearer hgr_ag_...`, optionally `Content-Encoding: gzip`, and a JSON body:

```json
{
  "agent": { "version": "0.5.0", "os": "linux", "arch": "amd64" },
  "inventory": { "...": "only when it changed" },
  "batches": [
    {
      "ts": 1764590400,
      "metrics": { "cpu.percent": 12.4, "mem.used": 6123456789, "net.rx_bps": 120034 },
      "states": { "container.plex.state": "running" }
    }
  ],
  "events": [{ "kind": "sleeping", "ts": 1764590417 }]
}
```

- `ts` is the start of the minute, in epoch seconds (UTC). Numbers go to history; strings only update the current snapshot, and changes in container and VM states are recorded as events.
- `inventory` is only sent when it changed. `events` kinds are `starting`, `stopping` and `sleeping`.
- Limits: 1 MB after decompression, 60 batches and 20 events a request. Keys are dotted names starting with a lower-case letter, up to 200 characters. At most 400 numeric keys per host are kept per batch.
- Answers: `200 {"next": 60}` (the server can ask for a longer interval); `401` for a wrong or revoked token; `413` or `422` for a request the server can't take, which the agent logs and drops.
- When Portalgoo can't be reached, the agent keeps up to 60 batches (an hour) in memory and sends them together when it's back.

The `/api/agent/v1` routes are Portalgoo's one stable outside contract: new versions only add optional fields, and unknown fields are ignored, so an older agent works with a newer server and the other way round.
