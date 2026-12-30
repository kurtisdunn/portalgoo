# Sign-in and users

## The first admin

A new install has no users, so every page goes to `/setup`, which creates the first admin (name, email, password of at least 10 characters). After that `/setup` is closed for good.

To close it before anyone can reach the site, create the admin from the command line instead; the password is read from standard input, so it stays out of the command line and the shell history:

```bash
docker exec -i portalgoo portalgoo create-admin you@example.com "Your Name"   # type the password, then Ctrl-D
``` There is no public sign-up: everyone else is added by an admin, or by single sign-on.

## Roles

| Role | Can |
|---|---|
| Admin | Everything: settings, users, secrets, agent tokens |
| Viewer | The dashboard and the machine views |

Roles are checked on the server for every settings action, not only by hiding buttons. With `auth.publicView: true` in `portalgoo.yaml`, anyone who can reach Portalgoo sees the dashboard without signing in; machine views and settings still need an account.

Sessions last 30 days and renew once a day while used. Sign-in is throttled to 10 attempts per address per 15 minutes.

## Users and invite links

Settings > Users lists everyone with their role and how they sign in (password, single sign-on, or an open invite).

- **Invite someone:** give a name, an email and a role. Portalgoo creates the account and shows a link, `https://portalgoo.example.home/invite/<code>`. Portalgoo sends no email: copy the link and send it yourself. The link works once, for 7 days, and lets the person choose their password. Only a hash of it is stored.
- **Password link:** a new link for an existing person, for a forgotten password. It replaces any earlier link, and setting the password with it signs that person out everywhere.
- **Role:** switch between admin and viewer. It applies at once.
- **Remove:** deletes the account, its sessions, its sign-in methods and any open invite.

There is always at least one admin: Portalgoo refuses to demote or remove the last one.

## Single sign-on

Portalgoo can sign people in through an OpenID Connect provider: Authentik, Authelia, Keycloak, Google and others. It's set in `portalgoo.yaml`:

```yaml
auth:
  oidc:
    enabled: true
    name: Authentik                  # the login button says "Sign in with Authentik"
    issuer: https://auth.example.home/application/o/portalgoo/
    clientId: portalgoo
    clientSecret: { secret: oidc_client_secret }
    scopes: [openid, profile, email, groups]   # the default
    groupsClaim: groups                        # the default
    adminGroups: [portalgoo-admins]
    viewerGroups: [family]
```

1. At the provider, create an OpenID Connect client (confidential, authorization code flow) with the redirect URI `https://portalgoo.example.home/api/auth/callback/oidc`, using your `PORTALGOO_PUBLIC_URL`.
2. Put its client secret in Settings > Keys and passwords under the name you gave (`oidc_client_secret` above), or in the environment as `PORTALGOO_SECRET_OIDC_CLIENT_SECRET`.
3. Make sure the provider puts a groups claim in the ID token or userinfo. Authentik does with the `profile` scope; Authelia needs the `groups` scope; Keycloak needs a group membership mapper named `groups`. For providers that reject an unknown scope (Google), set `scopes: [openid, profile, email]`.

Portalgoo reads the provider's settings from `<issuer>/.well-known/openid-configuration` and checks ID tokens against its keys, with PKCE, state and nonce. Changes to `portalgoo.yaml` or to the client secret apply without a restart. If something is missing (no issuer, the secret not set), single sign-on stays off and Settings > Users says why.

### Who gets in, and as what

Groups are checked at every sign-in, so a change at the provider takes effect the next time the person signs in.

| `adminGroups` | `viewerGroups` | Who may sign in | Role |
|---|---|---|---|
| empty | empty | Anyone the provider signs in | Viewer for new accounts; roles are then set in Portalgoo |
| set | empty | Members of the admin groups | Admin |
| set | set | Members of either | Admin for the admin groups, viewer for the rest |
| empty | set | Members of the viewer groups | Viewer for new accounts; roles are then set in Portalgoo |

Leaving both empty is only sensible with a provider that has its own access rules. Never leave both empty with Google: anyone with a Google account could sign in.

Single sign-on never demotes the last admin: if the groups say otherwise, they stay an admin and Portalgoo logs a warning.

### Existing accounts

Someone invited by email can use single sign-on with the same email: the first SSO sign-in links it to their account, if the provider says the email is verified. Without a verified email the sign-in is refused, so nobody can take over an account by setting its email at the provider. They can keep using their password too.

## Secrets

API keys and passwords never go in the YAML files. The config refers to them by name:

```yaml
integrations:
  - id: sonarr
    type: sonarr
    url: http://192.168.1.10:8989
    apiKey: { secret: sonarr_api_key }
```

A secret's value comes from, in order:

1. The environment variable `PORTALGOO_SECRET_<NAME>` (`PORTALGOO_SECRET_SONARR_API_KEY`).
2. Portalgoo's database, encrypted with AES-256-GCM using `PORTALGOO_SECRET_KEY`.

Settings > Keys and passwords lists every secret Portalgoo has or the config asks for, where each comes from, when it last changed, and what uses it. You can add, replace and delete stored secrets there; values are never shown again once saved. Secrets from the environment can only be changed where Portalgoo runs. The settings forms for integrations also save their secret fields here.

Secrets are only decrypted in the server process that needs them, never sent to the browser and never logged.

## Agent tokens

The host agent signs its requests with a per-host token, separate from user accounts: a token can only send metrics for its own host and never gives access to the dashboard. See [Host agent](agent.md#1-add-the-host-and-get-a-token).
