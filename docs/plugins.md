# Writing a plugin

A plugin adds things to Portalgoo that don't belong in the core: integrations for apps only you run, widgets, a theme and its fonts, server-side collectors, tables of its own. `plugins/example-pack` is a small one to copy from.

Plugins are compiled into the image (there is no loading of code into a running server). One that isn't listed in `portalgoo.yaml` contributes nothing.

```yaml
# portalgoo.yaml
plugins: [example-pack]
```

## The manifest

A plugin is a workspace package in `plugins/<id>/` whose default export is `definePlugin({...})`:

```ts
import { definePlugin } from '@portalgoo/core/plugin'
import { z } from 'zod'
import myApp from './integrations/my-app'
import { Banner } from './widgets/banner'

export default definePlugin({
  id: 'my-pack',                 // lower-case letters, digits and dashes
  name: 'My pack',
  version: '0.1.0',              // semver
  integrations: [myApp],         // new integration types, see integrations.md
  widgets: {
    banner: { component: Banner, options: z.looseObject({ text: z.string() }), label: 'A banner' },
  },
  collectors: [],                // jobs the worker runs on a schedule
  themes: [{ id: 'my-theme', name: 'My theme', css: './themes/my-theme.css' }],
  assets: './assets',            // served at /plugins/my-pack/...
  fonts: [{ family: 'Chewy', src: './assets/fonts/chewy.woff2' }],
  migrations: [],                // tables of its own, named plugin_my_pack_*
})
```

Paths are relative to the plugin's folder and must stay inside it. Then install its dependencies and add it to the build's list:

```bash
pnpm install
pnpm exec tsx scripts/plugins.mts     # writes packages/plugins-bundled/src/plugins.generated.ts from plugins/
```

The folder's name has to be the plugin's id. Nothing else needs changing: the web process and the worker both read that list.

## Keeping a plugin private

A plugin only your house needs can live in a repo of its own and join the build when you make your image:

```bash
git clone --branch v0.5.0 https://github.com/kurtisdunn/portalgoo && cd portalgoo
cp -R ~/my-pack plugins/my-pack
pnpm install                          # adds its dependencies to this checkout's lockfile
pnpm exec tsx scripts/plugins.mts
docker build -f docker/Dockerfile -t portalgoo:mine .
```

Portalgoo is AGPL-3.0: running your own build at home asks nothing of you, but if you offer it to others over a network or hand out the image, share its source with them, your plugin included.

## Widgets

A widget is drawn above the groups, in the order of `widgets:` in `dashboard.yaml`, as `<plugin id>/<widget>`:

```yaml
widgets:
  - type: my-pack/banner
    text: Hello
```

The component is a React client component (`'use client'`) and gets `WidgetProps`:

| Prop | What it is |
|---|---|
| `type` | `"my-pack/banner"` |
| `widgetKey` | Stable while the YAML doesn't change: `"my-pack/banner-0"` |
| `index` | The entry's position in `widgets:` |
| `options` | The entry without `type`, checked against the widget's `options` schema. A bad entry shows its problem to admins instead of the widget |
| `data` | First server data, when the definition asks for some |
| `api` | Leave it to the default: use `props.api ?? widgetApi` from `@portalgoo/core/widget-api` to read Portalgoo's `/api` routes |

Widgets never get the database. With `data: 'health'` in the definition, the page works out health cards from the entry's `cards:` (the same format as the built-in `health` widget), passes the first set as `data`, and serves fresh ones at `GET /api/widgets/<index>`.

Style with Tailwind classes; the build scans `plugins/`. Inline `style` attributes are fine; `<style>` elements and inline scripts aren't (the content security policy refuses them). Respect `prefers-reduced-motion` and stop animating while the page is hidden.

## Themes, fonts and assets

- A theme is a tweakcn-style CSS file. It shows in Settings > Theme as "From the my-pack plugin" while the plugin is on.
- Fonts are WOFF2 files inside `assets`; Portalgoo adds their `@font-face` to the site stylesheet.
- Everything in `assets` is served at `/plugins/<id>/<path>`, images and WOFF2 only.

## Collectors

`{ id, every, run(ctx) }`: the worker runs each on its own schedule, one run at a time. `ctx.signal` fires when the run's time is up or the worker stops; `ctx.writeSamples` and `ctx.writeEvent` are stored when the run ends. A collector that keeps failing is logged when it starts failing and when it recovers.

These run inside Portalgoo. To read something on another machine, use a host agent custom collector instead: any command that prints one JSON object (see [agent.md](agent.md)).

## Migrations

`{ name, up(db), down?(db) }`, with `db` the shared Kysely instance. They run when Portalgoo starts and when `plugins:` turns the plugin on, after core's migrations, and are recorded as `<plugin>/<name>` in their own table. Name your tables `plugin_<id>_<name>` (dashes become underscores) and write them so they work on SQLite, Postgres and MySQL. Turning a plugin off keeps its tables.

## Testing

Plugins test like the rest of Portalgoo: `pnpm --filter @portalgoo/my-pack test`. Integrations get the same recorded-response helpers as built-ins (`@portalgoo/core/testing`).
