# Getting started

From nothing to a dashboard that shows your machines and apps, in about ten minutes. You need a machine with Docker and Compose that can reach the things you want to watch.

## 1. Start Portalgoo

```bash
mkdir -p portalgoo/config portalgoo/data && cd portalgoo
docker run --rm ghcr.io/kurtisdunn/portalgoo:latest portalgoo generate-key
```

Put the key it prints in a file called `.env`, with the address you'll open Portalgoo at:

```bash
PORTALGOO_SECRET_KEY=<the key>
PORTALGOO_PUBLIC_URL=http://192.168.1.10:3010
```

Use the address of the machine you're on, or a name that points to it.

Keep the key safe and never change it casually: it encrypts the passwords and API keys Portalgoo stores.

Then `compose.yaml`:

```yaml
services:
  portalgoo:
    image: ghcr.io/kurtisdunn/portalgoo:latest
    restart: unless-stopped
    ports: ["3010:3000"]
    environment:
      PORTALGOO_SECRET_KEY: ${PORTALGOO_SECRET_KEY:?Set PORTALGOO_SECRET_KEY in .env}
      PORTALGOO_PUBLIC_URL: ${PORTALGOO_PUBLIC_URL}
    volumes:
      - ./config:/config
      - ./data:/data
```

```bash
docker compose up -d
```

This uses SQLite, which needs nothing else. For HTTPS behind a reverse proxy, Postgres or MySQL, see [Install](install.md). If the container can't write `./config` or `./data`, run `sudo chown -R 1000:1000 config data`.

## 2. Create your account

Open the address from `.env`. The first visit asks for your name, email and a password, and makes you the admin. Then the setup wizard starts.

Open Portalgoo at the address in `PORTALGOO_PUBLIC_URL`: sign-in only accepts requests from there. To use another address as well, add it to `PORTALGOO_TRUSTED_HOSTS` (see [Install](install.md#environment)).

## 3. Follow the setup wizard

Six short steps, each one skippable. You can come back to any of them at `/welcome`.

![The setup wizard's Machines step, with the step rail on the left](images/setup-wizard.jpg)

1. **Basics.** A title, a theme, and whether people on your network can look without signing in.
2. **Import.** Coming from Homepage? Paste or upload your `services.yaml` (and `widgets.yaml`, `bookmarks.yaml` and `settings.yaml` if you like). Portalgoo shows what it would make before writing anything, then asks for the API keys Homepage held, since it never copies them out of the files. See [Moving from Homepage](from-homepage.md).
3. **Machines.** Add a server, NAS or Mac. Portalgoo gives you a token and a one-line install command for the agent; run it on the machine and the wizard shows when the first numbers arrive. Routers and printers can be watched by ping instead.
4. **Apps.** Pick an app, give its address and API key, and press Test connection. Each app gets a tile. [Apps](apps.md) says where to find each key.
5. **Health row.** The cards across the top of the dashboard that answer "is anything wrong?": services, backups, power and disks.
6. **Alerts.** Somewhere to send a message when something breaks: the ntfy app on your phone is the quickest. Send a test to check it arrives.

## 4. Look around

- Click a machine in the fleet row for its full story: live numbers, history up to a year, disks, containers, backups. See [Machines](machines.md).
- Press `/` anywhere to ask the homelab: a host or app name, `down`, `disk >80`, `backups`. See [The dashboard](dashboard.md#ask-the-homelab).
- Account menu, **Edit layout**, to drag groups and tiles around.
- Everything you set up is in the YAML files in `./config`. Keep that folder in git if you like: the settings pages write it back with your comments intact.

## Next

- Run the agent on every machine: [Host agent](agent.md).
- Let containers add their own tiles: [Docker discovery](discovery.md).
- More alert rules, quiet hours: [Alerts](alerts.md).
- A public status page: [Status page](status-page.md).
- Something not working: [Troubleshooting](troubleshooting.md).
