/**
 * The tile service behind `GET /api/tiles/:id` (SPEC.md "API", "Status from integrations", "Logging and write
 * budget"). It finds the tile in dashboard.yaml by `<group index>.<tile index>`, gets its integration's stats or runs
 * its plain check, and formats each field for display.
 *
 * - One upstream call per instance per cache TTL, however many tabs ask: results are cached per instance (and per
 *   check) with shared in-flight calls, keyed by the instance's config so an edit takes effect at once.
 * - The shared call isn't tied to any one request, so a closed tab never cancels another tab's answer.
 * - Logs state changes only: "Sonarr went down: ..." once, "Sonarr is back after 4 min" once.
 * - Config problems (unknown integration, bad options, missing secret) show as unknown (grey) with the reason.
 */
import { parseDuration, type PortalgooConfig, type IntegrationInstance, type Tile } from '@portalgoo/core/config'
import { formatDuration, formatValue, type FormatOptions } from '@portalgoo/core/format'
import {
  createCtx,
  createMemoryCache,
  fieldDefsFor,
  safeFetchStats,
  type AnyIntegration,
  type FieldDef,
  type InstanceCache,
  type IntegrationRegistry,
  type Stats,
} from '@portalgoo/core/integration'
import { tileStatus, type HostState, type ServiceStatus } from '@portalgoo/core/status'
import type { Logger } from 'pino'
import { describeCheck, runCheck, type CheckResult, type CheckSpec } from './checks'

export interface TileField {
  key: string
  label: string
  value: number | string | null
  /** Formatted with @portalgoo/core/format from the field's FieldDef: "212 GB". */
  display: string
}

export interface TileResponse {
  id: string
  status: ServiceStatus
  fields: TileField[]
  /** Plain words for the tooltip: "No answer from http://... after 8 s". */
  detail?: string
  /** When the numbers were fetched from the app, epoch ms. */
  fetchedAt: number
  /** The integration's detail-panel data (`Stats.data`), when it has some. Never holds secrets. */
  data?: unknown
}

export interface TileServiceDeps {
  registry: IntegrationRegistry
  /** The config in use (ConfigStore.current.config). */
  config: () => PortalgooConfig | null
  /** Resolves a secret by name (env first, then the store); null when it isn't set. */
  secret: (name: string) => Promise<string | null>
  log: Logger
  now?: () => number
  /** State of a host from hosts.yaml, so a service on a sleeping host shows Asleep. */
  hostState?: (hostId: string) => HostState | undefined | Promise<HostState | undefined>
  /** Underlying fetch for integrations (tests). */
  fetch?: typeof fetch
  /** Runs a plain check (tests). */
  check?: (c: CheckSpec) => Promise<CheckResult>
  format?: FormatOptions
}

export interface Result {
  status: ServiceStatus
  fields: Record<string, number | string | null>
  detail?: string
  data?: unknown
  fetchedAt: number
}

export const DEFAULT_TTL_MS = 15_000

/** "2.0" to [2, 0]; anything else is null. */
export function parseTileId(id: string): [number, number] | null {
  const m = /^(\d{1,4})\.(\d{1,4})$/.exec(id)
  return m ? [Number(m[1]), Number(m[2])] : null
}

/** Every tile id in dashboard.yaml order, for server-rendering a page of tiles. */
export function tileIds(config: PortalgooConfig | null): string[] {
  return (config?.dashboard.groups ?? []).flatMap((g, gi) => g.tiles.map((_, ti) => `${gi}.${ti}`))
}

export interface TileService {
  /** Null for an unknown tile id. */
  getTile(id: string): Promise<TileResponse | null>
  /**
   * The tile from the cache only, never calling the app: null when nothing fresh is cached. The dashboard page uses it
   * so tiles show real numbers on first paint without waiting on slow apps.
   */
  cachedTile(id: string): Promise<TileResponse | null>
  /** Stats for one instance by id, through the same cache (health cards, history). */
  instanceStats(instanceId: string): Promise<Result | null>
  /** A plain check through the same cache as check tiles (health cards). `name` is for state-change logs. */
  checkStatus(spec: CheckSpec, name?: string): Promise<Result>
}

export function createTileService(deps: TileServiceDeps): TileService {
  const now = deps.now ?? Date.now
  const results = createMemoryCache(now)
  const instanceCaches = new Map<string, { sig: string; cache: InstanceCache }>()
  const states = new Map<string, { status: ServiceStatus; since: number }>()
  const check = deps.check ?? ((c: CheckSpec) => runCheck(c))

  /** Logs only transitions into and out of Down. */
  function noteState(key: string, name: string, r: Result) {
    const prev = states.get(key)
    if (prev?.status === r.status) return
    states.set(key, { status: r.status, since: r.fetchedAt })
    if (r.status === 'down')
      deps.log.warn({ source: key }, `${name} ${prev ? 'went down' : 'is down'}: ${r.detail ?? 'no reason given'}`)
    else if (prev?.status === 'down' && (r.status === 'up' || r.status === 'degraded'))
      deps.log.info(
        { source: key },
        `${name} is back after ${formatDuration((r.fetchedAt - prev.since) / 1000, deps.format)}`,
      )
  }

  function cacheFor(id: string, sig: string): InstanceCache {
    const e = instanceCaches.get(id)
    if (e?.sig === sig) return e.cache
    const cache = createMemoryCache(now)
    instanceCaches.set(id, { sig, cache })
    return cache
  }

  async function fetchInstance(inst: IntegrationInstance, def: AnyIntegration, sig: string): Promise<Result> {
    const parsed = deps.registry.parseInstance(inst)
    const at = now()
    if (!parsed.ok)
      return {
        status: 'unknown',
        fields: {},
        detail: `integrations.yaml, "${inst.id}": ${parsed.problems.join('; ')}`,
        fetchedAt: at,
      }
    const secrets: Record<string, string | undefined> = {}
    for (const opt of def.secrets as string[]) {
      const name = parsed.secretNames[opt]
      if (!name) continue
      let v: string | null
      try {
        v = await deps.secret(name)
      } catch (e) {
        return {
          status: 'unknown',
          fields: {},
          detail: `Couldn't read the secret "${name}" (${e instanceof Error ? e.message : 'unknown error'}).`,
          fetchedAt: at,
        }
      }
      if (v == null)
        return {
          status: 'unknown',
          fields: {},
          detail: `Needs its key. Set "${name}" in Settings > Keys and passwords.`,
          fetchedAt: at,
        }
      secrets[opt] = v
    }
    const ctx = createCtx({
      instanceId: parsed.id,
      definition: def,
      options: parsed.options,
      secrets,
      log: deps.log,
      cache: cacheFor(parsed.id, sig),
      fetch: deps.fetch,
    })
    const s: Stats = await safeFetchStats(def, ctx)
    return { status: s.status, fields: s.fields as Result['fields'], detail: s.detail, data: s.data, fetchedAt: now() }
  }

  async function instanceStats(instanceId: string, cachedOnly = false): Promise<Result | null> {
    const config = deps.config()
    const inst = config?.integrations.find((i) => i.id === instanceId)
    if (!inst) return null
    const def = deps.registry.get(inst.type)
    if (!def)
      return {
        status: 'unknown',
        fields: {},
        detail: `Unknown integration type "${inst.type}". Check the spelling, or turn on the plugin that adds it.`,
        fetchedAt: now(),
      }
    const sig = JSON.stringify(inst)
    if (cachedOnly) return results.get<Result>(`i:${inst.id}:${sig}`) ?? null
    const r = await results.getOrSet(`i:${inst.id}:${sig}`, def.cacheTtlMs ?? DEFAULT_TTL_MS, () =>
      fetchInstance(inst, def, sig),
    )
    noteState(`integration:${inst.id}`, inst.name ?? def.name, r)
    return r
  }

  function formatFields(
    tile: Tile,
    def: AnyIntegration,
    options: Record<string, unknown>,
    values: Result['fields'],
  ): TileField[] {
    const defs: Record<string, FieldDef> = fieldDefsFor(def, options)
    const keys = tile.fields ?? (def.defaultFields.length ? [...def.defaultFields] : Object.keys(defs).slice(0, 4))
    return keys.map((key: string) => {
      const fd = defs[key]
      const raw = values[key]
      const value = raw === undefined ? null : raw
      return {
        key,
        label: fd?.label ?? key,
        value,
        display: formatValue(value, fd?.format ?? 'number', { ...deps.format, unit: fd?.unit }),
      }
    })
  }

  async function getTile(id: string, cachedOnly = false): Promise<TileResponse | null> {
    const idx = parseTileId(id)
    const config = deps.config()
    if (!idx || !config) return null
    const tile = config.dashboard.groups[idx[0]]?.tiles[idx[1]]
    if (!tile) return null

    if (tile.integration) {
      const inst = config.integrations.find((i) => i.id === tile.integration)
      if (!inst)
        return {
          id,
          status: 'unknown',
          fields: [],
          detail: `dashboard.yaml: no integration "${tile.integration}" in integrations.yaml`,
          fetchedAt: now(),
        }
      const r = await instanceStats(inst.id, cachedOnly)
      if (!r) return null
      const def = deps.registry.get(inst.type)
      const parsed = def ? deps.registry.parseInstance(inst) : null
      const host = inst.host ? await Promise.resolve(deps.hostState?.(inst.host)).catch(() => undefined) : undefined
      return {
        id,
        status: tileStatus(r.status, host),
        fields: def ? formatFields(tile, def, parsed?.ok ? parsed.options : {}, r.fields) : [],
        ...(r.detail ? { detail: r.detail } : {}),
        fetchedAt: r.fetchedAt,
        ...(r.data !== undefined ? { data: r.data } : {}),
      }
    }

    if (tile.check) {
      const key = describeCheck(tile.check)
      const ttl = checkTtl(config)
      if (cachedOnly) {
        const c = results.get<Result>(`c:${JSON.stringify(tile.check)}`)
        return c
          ? { id, status: c.status, fields: [], ...(c.detail ? { detail: c.detail } : {}), fetchedAt: c.fetchedAt }
          : null
      }
      const r = await checkStatus(tile.check, tile.name ?? key, ttl)
      return { id, status: r.status, fields: [], ...(r.detail ? { detail: r.detail } : {}), fetchedAt: r.fetchedAt }
    }

    return { id, status: 'unknown', fields: [], fetchedAt: now() }
  }

  async function checkStatus(spec: CheckSpec, name?: string, ttl?: number): Promise<Result> {
    const config = deps.config()
    // Keyed on the full spec: describeCheck drops the query string, which can tell two checks apart.
    const r = await results.getOrSet(
      `c:${JSON.stringify(spec)}`,
      ttl ?? (config ? checkTtl(config) : DEFAULT_TTL_MS),
      async (): Promise<Result> => {
        const c = await check(spec)
        return { status: c.status, fields: {}, detail: c.detail, fetchedAt: now() }
      },
    )
    noteState(`check:${describeCheck(spec)}`, name ?? describeCheck(spec), r)
    return r
  }

  return {
    checkStatus: (spec, name) => checkStatus(spec, name),
    getTile: (id) => getTile(id),
    cachedTile: (id) => getTile(id, true),
    instanceStats: (id) => instanceStats(id),
  }
}

function checkTtl(config: PortalgooConfig): number {
  try {
    return parseDuration(config.settings.polling.tiles) * 1000
  } catch {
    return DEFAULT_TTL_MS
  }
}
