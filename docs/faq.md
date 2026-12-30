# Questions

**How is this different from Homepage or Homarr?**
Those are start pages: links and live numbers from apps. Portalgoo is that plus what you'd otherwise run a monitor like Beszel for: an agent on each machine, a year of history, a full view per machine, disk health, alerts and a status page. And its settings pages and YAML are the same thing, with sign-in built in. See [Moving from Homepage](from-homepage.md).

**Do I need the agent?**
No. Apps and checks work without it, and machines can be watched by ping. The agent is what gives you CPU, memory, disks, containers, temperatures, disk health and history.

**Which database should I use?**
SQLite, unless you have more than about five machines or want more than a year of history; then Postgres. MySQL works too. You can start on SQLite; moving later means starting history afresh.

**How much does it write?**
Little, on purpose. One insert a minute per machine (its few dozen numbers in one go); changes are logged, not states, so a quiet hour is a line or two. On Postgres the minute-by-minute table writes no WAL.

**How much history does it keep?**
Minute by minute for 2 days, 15-minute averages for 90 days, hourly for a year. Change it in Settings > History.

**Can I keep my config in git?**
Yes: that's the idea. Everything lives in the YAML files in the config folder, and the settings pages write them back keeping your comments and order. Secrets aren't in them, only their names.

**Can I edit the YAML while Portalgoo runs?**
Yes. It notices within a second. A mistake shows as a banner naming the file and line, and Portalgoo keeps the last working config until it's fixed.

**Does it work on a phone?**
Yes. Groups stack, tiles go one to a row, the machine view opens full screen, and search opens as a sheet.

**Does a sleeping Mac show as down?**
Not if you tell Portalgoo it sleeps (`schedule:` in hosts.yaml): asleep machines are grey and never alert. A Mac with the agent also says when it's going to sleep.

**Which Pi-hole, Proxmox, TrueNAS?**
Pi-hole 6 and later; Proxmox VE with API tokens (6.2 and later); TrueNAS SCALE and Community Edition with the REST API (deprecated by TrueNAS from 25.04, still served).

**Can I add an app Portalgoo doesn't know?**
For anything that answers JSON, use the JSON endpoint integration with JSONPath fields. Otherwise an integration is one small TypeScript file: see [Writing an integration](integrations.md).

**Can Portalgoo restart things?**
Two things only, for admins: restart a container (if the machine's agent allows it) and wake a machine with Wake-on-LAN. Everything else is read-only.

**Is there a mobile app or notifications?**
Notifications go through ntfy, email, Discord or a webhook: see [Alerts](alerts.md). There's no separate app; the web page works on phones.
