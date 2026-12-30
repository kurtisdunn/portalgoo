# Troubleshooting

Portalgoo tries to say what's wrong in words where it happens: on the tile's status dot, in the machine view, in the config problems banner admins see on the dashboard, and in the logs (`docker compose logs portalgoo`). Start there. The common cases:

## Starting

**The log says "can't write to /data"**
The container runs as UID 1000 and the folder belongs to someone else, usually because Docker created it as root. In the folder with `compose.yaml`, run `sudo chown -R 1000:1000 config data`, then `docker compose up -d`.

## Signing in

**"Portalgoo doesn't accept sign-ins at http://…"**
You opened Portalgoo at an address other than `PORTALGOO_PUBLIC_URL`. Use that address, or add the other one to `PORTALGOO_TRUSTED_HOSTS` (comma-separated, with scheme and port) and restart.

**"Too many attempts from this address"**
Ten failed sign-ins from one address in 15 minutes. Wait. Behind a reverse proxy, make sure it sets `X-Forwarded-For`, or every visitor shares the proxy's address.

**Signing in on one dev server signs me out of another**
Cookies ignore the port. Give each its own `PORTALGOO_COOKIE_PREFIX`.

## Config

**A red banner lists config problems**
Each line names the file, the line and what's wrong. Portalgoo keeps running on the last config that worked until you fix it. `portalgoo check-config /config` prints the same list.

**"The config folder is read-only"**
The container can't write `/config`: run `sudo chown -R 1000:1000 config`, or keep it read-only on purpose and edit the YAML where it comes from. The layout editor still works; it keeps its changes in the database.

**"… changed while you were editing"**
Someone (or your editor) changed the file since the page loaded. Reload and make the change again.

## Tiles

**A tile says a secret isn't set**
The integration names a secret that has no value. Set it in Settings > Keys and passwords, or as `PORTALGOO_SECRET_<NAME>`.

**"refused the API key (HTTP 401 …)"**
The key or password is wrong, or lacks the access the app needs. [Apps](apps.md) lists what each one needs.

**"No answer from http://… after 8 s"**
Portalgoo can't reach the app from where it runs. From inside the container, try `docker compose exec portalgoo wget -qO- http://the-app:port`. Container names only resolve on a shared Docker network.

**A certificate error with a self-signed app (UniFi, Proxmox, Cockpit, TrueNAS)**
Set `verifyTls: false` on that instance, or give Portalgoo your CA with `NODE_EXTRA_CA_CERTS`.

**Pi-hole: "no API seats free"**
Pi-hole limits API sessions. Portalgoo holds one; other tools may hold the rest. Raise the limit in Pi-hole's settings, or wait for idle sessions to expire.

## Machines and the agent

**A machine says "No data yet"**
The agent hasn't sent anything. On the machine: `systemctl status portalgoo-agent` (or `sudo launchctl print system/dev.portalgoo.agent` on a Mac), then `portalgoo-agent -once` to see what it would send. Check `server:` in its config is the address the machine can reach Portalgoo at.

**The agent logs "Portalgoo refused the token (401)"**
The token was revoked or belongs to another install. Make a new one in Settings > Machines.

**The agent logs "Can't reach Portalgoo" and holds batches**
It keeps up to an hour of batches and sends them when Portalgoo is back; nothing is lost in a short outage. It repeats the message every 15 minutes while it lasts, with the number of tries.

**A Mac shows "Not responding" overnight**
Tell Portalgoo it sleeps: `schedule: { sleepsOnIdle: true }` or `asleep: ["01:00-07:00"]` in hosts.yaml. Asleep machines are grey, never red.

**No disk health**
The Disk health card says why. "Install smartmontools": install it on the machine. "Isn't allowed to read disk health": on Linux run the agent as root or add `disk` to `SupplementaryGroups=` in its unit; on a Mac give `portalgoo-agent` Full Disk Access. USB enclosures often hide SMART data entirely.

**VM states missing on Rocky, RHEL or Fedora**
SELinux stops a systemd dynamic user from running `virsh`. Give the agent a fixed system user; see [Host agent](agent.md).

**Machines without an agent are always down**
ICMP from the container needs `net.ipv4.ping_group_range`, which Docker allows by default. On another runtime add the sysctl from [Install](install.md#pinging-hosts-without-an-agent).

## Actions

**Wake does nothing**
The magic packet leaves the Portalgoo container. On Docker's default bridge network it never reaches your LAN: run Portalgoo with `network_mode: host` or on a macvlan network, or set `wol.broadcast` to your LAN's broadcast address. The machine's network card must have Wake-on-LAN turned on in its BIOS and OS.

**Restart says "Docker refused (HTTP 403); is the socket proxy read-only?"**
The agent reads Docker through a proxy that refuses changes. Allow `POST` on `containers` in the proxy, point the agent at the socket itself, or leave restarts off for that machine.

**No restart buttons**
The machine's agent needs `actions: true` and a Docker connection (`containers:`), and you need to be an admin.

## Alerts

**Nothing arrives**
Settings, Alerts, **Send test** on the channel: the error says what failed. For ntfy, check the app is subscribed to exactly the topic in alerts.yaml. For email, port 587 needs STARTTLS and 465 needs `secure: true`.

**Too many messages**
Raise `for:` so short blips don't count, add `quietHours:`, or remove `repeat:`. Each subject is one alert that fires once and clears once, so a flood usually means many subjects (every disk) under one rule: narrow it with `hosts:`.

## Getting help

When asking for help, include the version from Settings, About (or `docker image inspect ghcr.io/kurtisdunn/portalgoo`), the output of `portalgoo check-config /config`, and the log lines around the problem. Leave out `.env` and anything with a key in it.
