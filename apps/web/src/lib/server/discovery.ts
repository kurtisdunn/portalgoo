import 'server-only'
import type { PortalgooConfig } from '@portalgoo/core/config'
import { applyDiscovery, type DiscoveryResult, type DiscoverySource } from '@portalgoo/core/discovery'
import { getHostSnapshots } from '@portalgoo/db'
import { integrationRegistry } from './integrations'
import type { Runtime } from './runtime'

/**
 * Docker discovery in the web process (SPEC.md "Docker discovery"): the config in use plus the tiles that labelled
 * containers describe, from the hosts' latest inventories. Worked out at most every 15 s and whenever the config
 * changes, then shared by the dashboard, the tile route, the health row, search and status.json, so they all see
 * the same tiles.
 */
const TTL_MS = 15_000

interface State {
  at: number
  base: PortalgooConfig
  result: DiscoveryResult
}

const g = globalThis as unknown as { __portalgooDiscovery?: State; __portalgooDiscoveryPending?: Promise<DiscoveryResult | null> }

const empty = (config: PortalgooConfig): DiscoveryResult => ({ config, discovered: new Map(), notes: [] })

async function compute(rt: Runtime, base: PortalgooConfig): Promise<DiscoveryResult> {
  if (!base.settings.discovery) return empty(base)
  const snapshots = await getHostSnapshots(
    rt.conn,
    base.hosts.filter((h) => h.agent && h.discovery !== false).map((h) => h.id),
  )
  const sources: DiscoverySource[] = []
  for (const [host, s] of snapshots) {
    const containers = s.data.inventory?.containers
    if (containers?.length) sources.push({ host, containers, states: s.data.states })
  }
  return applyDiscovery(base, sources, (type) => integrationRegistry().get(type)?.secrets as readonly string[] | undefined)
}

/** The config with discovered tiles, fresh to within 15 s. Null while the config has problems. */
export async function discovery(rt: Runtime): Promise<DiscoveryResult | null> {
  const base = rt.config.current.config
  if (!base) return null
  const s = g.__portalgooDiscovery
  if (s && s.base === base && Date.now() - s.at < TTL_MS) return s.result
  g.__portalgooDiscoveryPending ??= compute(rt, base)
    .then((result) => {
      g.__portalgooDiscovery = { at: Date.now(), base, result }
      return result
    })
    .catch((e) => {
      rt.log.warn({ err: e }, 'Docker discovery failed; showing the YAML tiles only')
      return empty(base)
    })
    .finally(() => {
      g.__portalgooDiscoveryPending = undefined
    })
  return g.__portalgooDiscoveryPending
}

export async function effectiveConfig(rt: Runtime): Promise<PortalgooConfig | null> {
  return (await discovery(rt))?.config ?? rt.config.current.config
}

/**
 * The same without waiting, for synchronous callers (the tile service): the last result if it was worked out from
 * the config in use, else the plain config. A stale result starts a refresh in the background.
 */
export function effectiveConfigNow(rt: Runtime): PortalgooConfig | null {
  const base = rt.config.current.config
  if (!base) return null
  const s = g.__portalgooDiscovery
  if (!s || s.base !== base || Date.now() - s.at >= TTL_MS) void discovery(rt)
  return s && s.base === base ? s.result.config : base
}
