# Security

Portalgoo holds keys to your apps and a picture of your network, so it's built to keep them in.

## What's protected, and how

| What | How |
|---|---|
| API keys and passwords for apps | Encrypted in the database with AES-256-GCM, using `PORTALGOO_SECRET_KEY`; or kept in `PORTALGOO_SECRET_<NAME>` variables and never stored. The YAML only names them. They never reach the browser and are left out of logs |
| Sign-in | Passwords hashed; 10 attempts per address per 15 minutes; sessions in HTTP-only cookies, `Secure` behind HTTPS; requests accepted only from `PORTALGOO_PUBLIC_URL` and `PORTALGOO_TRUSTED_HOSTS` |
| Roles | Viewers see the dashboard; admins change settings. Every change checks the admin role on the server |
| Agents | Each machine has its own token, stored only as a hash, good for that machine's data and nothing else (it can't open the dashboard). Revoke one in Settings > Machines |
| The agent itself | Pushes out; never listens on a port, never needs SSH. Writes nothing to the machine's disk. Restarting containers is off unless `actions: true` |
| The pages | A strict content security policy with a fresh nonce per request; themes rebuilt from CSS custom properties only, so a pasted theme can't carry script |
| Calls to your apps | Made only from the server, with a time and size limit, and refusing redirects to another host |
| Docker labels | Only `portalgoo.*` labels leave a machine; secrets in labels are names, never values |
| The status page | Off by default; when public it shows names and states only |

## Your part

- **Keep `PORTALGOO_SECRET_KEY` safe and backed up.** Without it, stored secrets can't be read. `portalgoo rotate-key` changes it.
- **Put Portalgoo behind HTTPS.** A reverse proxy with a certificate; publish the container on `127.0.0.1` only.
- **Give apps the least access that works**: read-only API keys, monitoring-only database logins, a "View only" UniFi account. [Apps](apps.md) says what each needs.
- **Read Docker through a socket proxy** that allows only what's needed, rather than mounting the socket.
- **Don't make the dashboard public** (`auth.publicView`) on the internet; use the [status page](status-page.md) for that.
- **Use the current agent build where it runs.** The legacy macOS build (10.13 to 12) is compiled with Go 1.20, which no longer gets security fixes.
- **Back up** the database and config: [Backups](backups.md).

## Reporting a problem

Please report security problems privately, through [GitHub's security advisories](https://github.com/kurtisdunn/portalgoo/security/advisories/new), rather than in a public issue, with steps to reproduce. You'll get an answer before anything is published.
