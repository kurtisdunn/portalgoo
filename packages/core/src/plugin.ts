/**
 * The plugin manifest (SPEC.md "Plugins").
 *
 * A plugin is a workspace package whose default export is `definePlugin({...})`. Plugins are bundled at build time
 * and turned on by `plugins:` in portalgoo.yaml; one that isn't on contributes nothing. Paths in the manifest (`assets`,
 * theme `css`, font `src`) are relative to the plugin package's root, which the bundle list supplies.
 */
import type { z } from 'zod'
import type { Logger } from 'pino'
import { createRegistry, type AnyIntegration, type ComponentLike, type IntegrationRegistry } from './integration'
import { parseDuration } from './config/schema'

const SLUG = /^[a-z0-9][a-z0-9-]*$/

// ---------------------------------------------------------------------------------------------- widgets

/** What the page passes every widget, built-in or plugin. Widgets never get the database. */
export interface WidgetProps<Options = Record<string, unknown>> {
  /** "example-pack/banner", or "health" for a built-in. */
  type: string
  /**
   * Position on the page, stable while the YAML doesn't change: "example-pack/banner-0". (Not `key`: React keeps that prop
   * to itself.)
   */
  widgetKey: string
  /** The entry's index in `widgets:`, for `GET /api/widgets/<index>`. */
  index: number
  /** The widget's entry from dashboard.yaml without `type`, parsed with its `options` schema when it has one. */
  options: Options
  /**
   * The door to server data. Widgets render on the server first, where functions can't be handed to the browser, so
   * the page leaves this out: use `props.api ?? widgetApi` (`@portalgoo/core/widget-api`).
   */
  api?: WidgetApi
  /** First server data, for a definition that asks for some (`data: 'health'`: a HealthResponse); later from the API. */
  data?: unknown
}

/** The only door a widget has to server data. Paths are under /api ("hosts", "tiles/sonarr"). */
export interface WidgetApi {
  getJson<T = unknown>(path: string, init?: { signal?: AbortSignal }): Promise<T>
}

export interface WidgetDefinition<O extends z.ZodType = z.ZodType> {
  component: ComponentLike<WidgetProps<z.output<O>>>
  /** Options schema, checked when dashboard.yaml loads. */
  options?: O
  /** For the settings page: "A banner". */
  label?: string
  /**
   * Server data the page works out for the widget. `health`: health cards from the widget's `cards:` option, in the
   * same format as the built-in health widget, passed as `data` and served at `GET /api/widgets/<index>`.
   */
  data?: 'health'
}

// ---------------------------------------------------------------------------------------------- collectors

/** Server-side jobs the worker runs on a schedule (only one worker per database holds the lease). */
export interface Collector {
  /** Slug, unique in the plugin. Shown as "<plugin>/<id>" in logs. */
  id: string
  /** Duration: "60s", "5m". */
  every: string
  run(ctx: CollectorCtx): Promise<void>
}

export interface CollectorCtx {
  log: Logger
  signal: AbortSignal
  /** Epoch seconds when this run started. */
  now: number
  /**
   * Record numeric samples for a source, as one batch (SPEC.md write budget). Keys are free-form
   * ("solar.yield_today") and land in the narrow history tables like agent metrics.
   */
  writeSamples(
    source: { kind: 'host' | 'instance'; id: string },
    metrics: Record<string, number>,
    ts?: number,
  ): Promise<void>
  /** Record an event (a state change that matters), with JSON-serialisable data. */
  writeEvent(
    source: { kind: 'host' | 'instance'; id: string },
    kind: string,
    data?: unknown,
    ts?: number,
  ): Promise<void>
}

// ---------------------------------------------------------------------------------------------- manifest

export interface PluginTheme {
  /** Slug; becomes a theme name in portalgoo.yaml's `theme:`. */
  id: string
  name?: string
  /** tweakcn CSS file, relative to the plugin root. */
  css: string
}

export interface PluginFont {
  family: string
  /** WOFF2 file, relative to the plugin root. */
  src: string
  weight?: number | string
  style?: 'normal' | 'italic'
}

/**
 * A database migration for the plugin's own tables, which must be named `plugin_<id>_*` (see `pluginTablePrefix`).
 * `db` is the shared Kysely instance; typed loosely here so core doesn't depend on the database package.
 */
export interface PluginMigration<DB = unknown> {
  /** Unique within the plugin, sortable: "0001_files". Stored as "<plugin>/<name>". */
  name: string
  up(db: DB): Promise<void>
  down?(db: DB): Promise<void>
}

export interface PluginManifest {
  id: string
  name: string
  version: string
  description?: string
  integrations?: AnyIntegration[]
  /** By short name; rendered as "<plugin id>/<name>" in dashboard.yaml. A bare component is fine. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  widgets?: Record<string, WidgetDefinition<any> | ComponentLike<WidgetProps<any>>>
  collectors?: Collector[]
  themes?: PluginTheme[]
  /** Folder served at /plugins/<id>/..., relative to the plugin root. */
  assets?: string
  fonts?: PluginFont[]
  migrations?: PluginMigration[]
}

export class PluginDefinitionError extends Error {}

/** Declares a plugin and checks the manifest's shape once at import time. */
export function definePlugin<const M extends PluginManifest>(m: M): M {
  const fail = (msg: string) => {
    throw new PluginDefinitionError(`Plugin "${m.id}": ${msg}`)
  }
  if (!SLUG.test(m.id)) fail('id must be lower-case letters, digits and dashes')
  if (!m.name) fail('name is required')
  if (!/^\d+\.\d+\.\d+/.test(m.version)) fail(`version "${m.version}" isn't semver`)
  for (const w of Object.keys(m.widgets ?? {})) if (!SLUG.test(w)) fail(`widget name "${w}" must be a slug`)
  const ids = new Set<string>()
  for (const c of m.collectors ?? []) {
    if (!SLUG.test(c.id)) fail(`collector id "${c.id}" must be a slug`)
    if (ids.has(c.id)) fail(`collector "${c.id}" is defined twice`)
    ids.add(c.id)
    try {
      parseDuration(c.every)
    } catch {
      fail(`collector "${c.id}": every "${c.every}" isn't a duration`)
    }
  }
  for (const t of m.themes ?? []) if (!SLUG.test(t.id)) fail(`theme id "${t.id}" must be a slug`)
  const names = new Set<string>()
  for (const mig of m.migrations ?? []) {
    if (names.has(mig.name)) fail(`migration "${mig.name}" is defined twice`)
    names.add(mig.name)
  }
  for (const p of [m.assets, ...(m.themes ?? []).map((t) => t.css), ...(m.fonts ?? []).map((f) => f.src)])
    if (p !== undefined && !isInside(p)) fail(`path "${p}" must stay inside the plugin folder`)
  return m
}

/** "example-pack/banner". */
export const widgetType = (pluginId: string, widget: string) => `${pluginId}/${widget}`

/** Table prefix for a plugin's own tables: "plugin_example_pack_". */
export const pluginTablePrefix = (pluginId: string) => `plugin_${pluginId.replace(/-/g, '_')}_`

/** URL prefix for a plugin's assets: "/plugins/example-pack/". */
export const pluginAssetPrefix = (pluginId: string) => `/plugins/${pluginId}/`

/** Whether a manifest path stays inside the plugin folder. Pure string logic, so this module also loads in the browser. */
function isInside(rel: string): boolean {
  if (rel.startsWith('/') || rel.startsWith('\\') || /^[A-Za-z]:/.test(rel)) return false
  let depth = 0
  for (const part of rel.split(/[\\/]/)) {
    if (part === '..') depth--
    else if (part !== '.' && part !== '') depth++
    if (depth < 0) return false
  }
  return true
}

/** Resolves a manifest path against the plugin root (absolute), refusing anything that climbs out of it. */
export function resolvePluginPath(root: string, rel: string): string {
  if (!isInside(rel)) throw new Error(`"${rel}" is outside the plugin folder`)
  const parts = rel.split(/[\\/]/).filter((p) => p !== '' && p !== '.')
  const out: string[] = []
  for (const p of parts)
    if (p === '..') out.pop()
    else out.push(p)
  const base = root.replace(/[\\/]+$/, '')
  return out.length ? `${base}/${out.join('/')}` : base
}

// ---------------------------------------------------------------------------------------------- loading

/** One entry in the build's list of bundled plugins. */
export interface BundledPlugin {
  manifest: PluginManifest
  /** Absolute path of the plugin package (where `assets`, theme and font paths start). */
  root: string
}

export interface LoadedPlugins {
  /** The plugins that are on, in portalgoo.yaml order. */
  plugins: BundledPlugin[]
  /** Built-in integrations plus every enabled plugin's. */
  integrations: IntegrationRegistry
  /** Namespaced widget types to definitions. Built-in widgets (health, fleet) are added by the web app. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  widgets: Map<string, WidgetDefinition<any> & { plugin: string }>
  collectors: (Collector & { plugin: string })[]
  themes: (PluginTheme & { plugin: string; path: string })[]
  fonts: (PluginFont & { plugin: string; path: string })[]
  migrations: (PluginMigration & { plugin: string; key: string })[]
  /** Plain words for the config banner: an unknown plugin name, a clashing integration type. */
  problems: string[]
}

/**
 * Turns on the bundled plugins listed in portalgoo.yaml. Unknown names and clashes become problems rather than
 * errors, so a typo in `plugins:` never takes the dashboard down.
 */
export function loadPlugins(
  bundled: readonly BundledPlugin[],
  enabled: readonly string[],
  builtinIntegrations: Iterable<AnyIntegration> = [],
): LoadedPlugins {
  const out: LoadedPlugins = {
    plugins: [],
    integrations: createRegistry(builtinIntegrations),
    widgets: new Map(),
    collectors: [],
    themes: [],
    fonts: [],
    migrations: [],
    problems: [],
  }
  const byId = new Map(bundled.map((b) => [b.manifest.id, b]))
  for (const id of new Set(enabled)) {
    const b = byId.get(id)
    if (!b) {
      out.problems.push(
        `portalgoo.yaml: plugin "${id}" isn't in this build. Available: ${[...byId.keys()].join(', ') || '(none)'}`,
      )
      continue
    }
    const m = b.manifest
    out.plugins.push(b)
    for (const i of m.integrations ?? []) {
      if (out.integrations.has(i.type)) {
        out.problems.push(`Plugin "${id}": integration type "${i.type}" already exists; skipped`)
        continue
      }
      out.integrations.register(i)
    }
    for (const [name, w] of Object.entries(m.widgets ?? {})) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const def: WidgetDefinition<any> = typeof w === 'function' ? { component: w } : w
      out.widgets.set(widgetType(id, name), { ...def, plugin: id })
    }
    for (const c of m.collectors ?? []) out.collectors.push({ ...c, plugin: id })
    for (const t of m.themes ?? []) out.themes.push({ ...t, plugin: id, path: resolvePluginPath(b.root, t.css) })
    for (const f of m.fonts ?? []) out.fonts.push({ ...f, plugin: id, path: resolvePluginPath(b.root, f.src) })
    for (const mig of m.migrations ?? []) out.migrations.push({ ...mig, plugin: id, key: `${id}/${mig.name}` })
  }
  return out
}
