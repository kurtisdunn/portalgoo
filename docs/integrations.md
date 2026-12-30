# Writing an integration

An integration teaches Portalgoo to talk to one kind of app: what to ask it, and which numbers a tile can show. Each built-in lives in its own folder under `packages/integrations/<type>/`, with recorded responses and tests. This page walks through adding one; the options and fields of every existing integration are in the [configuration reference](configuration.md#integrations).

## The pieces

| File | Holds |
|---|---|
| `packages/integrations/<type>/index.ts` | The definition: options, fields, `test` and `fetchStats` |
| `packages/integrations/<type>/fixtures/*.json` | Real responses from the app, recorded once, with anything private replaced |
| `packages/integrations/<type>/index.test.ts` | `fetchStats` against the fixtures, plus the standard failure cases |
| `packages/integrations/src/index.ts` | The list of built-ins (`builtinIntegrations`) the web app and worker register |

## The definition

```ts
// packages/integrations/linkding/index.ts
import { defineIntegration, secretOption } from '@portalgoo/core/integration'
import { z } from 'zod'
import { connected, endpoint, getJson } from '../src/lib'

const page = z.object({ count: z.number() })

export default defineIntegration({
  type: 'linkding',                  // a slug, unique across built-ins and plugins
  name: 'linkding',
  icon: 'linkding',
  category: 'other',                 // media, downloads, network, home, dev, data, system or other
  docsUrl: 'https://linkding.link',
  options: z.object({
    url: z.string().url().describe('Address of linkding, like http://192.168.1.10:9090'),
    token: secretOption('API token, from Settings > Integrations in linkding'),
  }),
  secrets: ['token'],                // which options are secret references
  fields: {
    bookmarks: { label: 'Bookmarks', format: 'integer' },
    unread: { label: 'Unread', format: 'integer', description: 'Bookmarks marked unread' },
  },
  defaultFields: ['bookmarks', 'unread'],   // up to four
  history: { bookmarks: { aggregate: 'last' } },
  async test(ctx) {
    await getJson(ctx, 'linkding', endpoint(ctx.options.url, 'api/bookmarks/', { limit: 1 }), page, {
      headers: { Authorization: `Token ${ctx.secrets.token}` },
      credential: 'token',
    })
    return connected('linkding') // "Connected to linkding"; pass the app's version as a second argument if it has one
  },
  async fetchStats(ctx) {
    const auth = { headers: { Authorization: `Token ${ctx.secrets.token}` }, credential: 'token' as const }
    const [all, unread] = await Promise.all([
      getJson(ctx, 'linkding', endpoint(ctx.options.url, 'api/bookmarks/', { limit: 1 }), page, auth),
      getJson(ctx, 'linkding', endpoint(ctx.options.url, 'api/bookmarks/', { limit: 1, unread: 'yes' }), page, auth),
    ])
    return { status: 'up', fields: { bookmarks: all.count, unread: unread.count } }
  },
})
```

Then add it to `builtinIntegrations` in `packages/integrations/src/index.ts`.

What each part does:

- **`options`** is a Zod object. It drives the form in Settings > Apps, validates `integrations.yaml`, and becomes the JSON Schema editors autocomplete from. Give every option a `.describe()`: it's the help text under the field. Don't use the common keys every instance has (`id`, `type`, `host`, `name`, `history`).
- **Secrets** are options made with `secretOption()` and listed in `secrets`. In YAML they're written `{ secret: <name> }`; your code reads the resolved value from `ctx.secrets`, never from `ctx.options`.
- **`fields`** are every number a tile can show. Formats: `number`, `integer`, `percent`, `bytes`, `bytesPerSecond`, `bitsPerSecond`, `perSecond`, `celsius`, `duration`, `timestamp`, `ratio`, `text`. A field you couldn't read is `null` and shows as a dash.
- **`history`** names the fields worth keeping over time; the worker polls them and stores them like host metrics.
- **`test`** backs the **Test connection** button. Return `{ ok, message, version? }`; `connected(app, version)` from `src/lib.ts` builds "Connected to Sonarr 4.0.12".
- **`fetchStats`** returns `{ status, fields }`. Status is `up`, `degraded` (working, but something needs a look) or `down`. If it throws or times out, the tile shows Down with the error's message as the reason, so throw errors whose message a person can act on. The helpers in `src/lib.ts` already do.

`defineIntegration` checks the definition when it's imported: a bad type, an unknown default field or a secret that isn't an option fails at once.

## What `ctx` gives you

| Member | Use |
|---|---|
| `ctx.options` | The instance's options (secret options still as references) |
| `ctx.secrets` | Resolved secret values |
| `ctx.fetch` | The safe fetch: 8 s timeout, 2 MB response limit, redirects only to the same host. Errors read like "No answer from http://192.168.1.10:9090 after 8 s" |
| `ctx.fetchJson` | The same, parsed as JSON, throwing on a non-2xx answer |
| `ctx.cache` | Per-instance cache: `get`, `set`, `getOrSet(key, ttlMs, fn)`. Use it for slow, large lists |
| `ctx.log` | A logger scoped to the instance. Log state changes, not every poll |
| `ctx.signal` | Aborted when the request times out |

An integration never reads environment variables, files or the database: everything comes through `ctx`. It runs only on the server, and anything it puts in `data` (for a detail panel) reaches the browser, so never put a secret there.

## Detail panels

An integration whose instance has a `host:` can add cards to that host's machine view by returning `data.panel` from `fetchStats`. Panels are plain data (no React), checked by `panelOf` in `@portalgoo/core/panel`; anything malformed is dropped rather than breaking the page. Three kinds of section:

| Kind | Shape | Shows |
|---|---|---|
| `stats` | `stats: [{ label, value, format?, unit?, tone?, note? }]` | A grid of labelled numbers or words |
| `table` | `columns: [{ label, format?, unit? }]`, `rows: [{ cells, tone? }]` | A table; numeric columns align right |
| `chart` | `history: ['wan_down', 'wan_up']`, `style?: 'area' \| 'line'` | The instance's own history keys over the machine view's range |

Every section has a `title`, and may have a `summary` line and `wide: true` to span both columns. `tone` is `ok`, `warn`, `bad` or `muted`, drawn as a coloured dot with the word for screen readers, so put the meaning in the text as well ("Offline", "update available"). Panels ride on the tile's own data, so they cost no extra calls when the machine view opens; read anything slow with `ctx.cache.getOrSet` and a longer TTL, as `unifi` does for its device and client lists.

Apps that often have self-signed certificates can offer a `verifyTls` option (see `cockpit` and `unifi`).

## Tests and fixtures

Record real responses once (with `curl`, from your own app), replace anything private with example values (`example.home`, `192.168.1.x`), and save them under `fixtures/`. Then test against them:

```ts
// packages/integrations/linkding/index.test.ts
import { createTestCtx } from '@portalgoo/core/testing'
import { describe, expect, it } from 'vitest'
import { routes, standardCases } from '../src/testing'
import linkding from './index'
import all from './fixtures/bookmarks.json'

const options = { url: 'http://linkding.example.home:9090' }

describe('linkding', () => {
  it('reads the numbers from the fixtures', async () => {
    const fetch = routes({ '/api/bookmarks/': all })
    const s = await linkding.fetchStats(createTestCtx(linkding, { options, fetch, secrets: { token: 't' } }))
    expect(s.status).toBe('up')
    expect(s.fields.bookmarks).toBe(412)
  })

  standardCases(linkding, { options, secrets: { token: 't' }, authWords: /linkding refused the token/ })
})
```

`routes()` answers from a table of paths; `standardCases()` adds the three cases every integration must pass: a timeout, a 401 and a malformed answer, each turning into a Down with a plain reason.

Run them with `pnpm --filter @portalgoo/integrations test`. Integrations that talk to a database (Postgres, MySQL) also have a `test:db` suite run against real servers in Docker.

After adding an integration, regenerate the configuration reference: `pnpm exec tsx scripts/config-docs.mts`.

## In a plugin

A plugin can carry integrations too: list them in its manifest's `integrations`, and they join the same registry when the plugin is enabled in `portalgoo.yaml`. Types must not clash with built-ins. See [Writing a plugin](plugins.md).
