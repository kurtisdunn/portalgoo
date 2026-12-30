import 'server-only'
import type { PortalgooConfig, Tile } from '@portalgoo/core/config'
import { getLayoutOverrides } from '@portalgoo/db'
import { resolveLayout, type Overrides, type ResolvedGroup, type TileMeta } from '@/lib/dashboard-layout'
import type { DiscoveredTile } from '@portalgoo/core/discovery'
import { discovery } from './discovery'
import { integrationRegistry } from './integrations'
import { runtime } from './runtime'

/** Name, icon, fields and labels for a tile, from its integration instance and the registry. */
export function tileMeta(config: PortalgooConfig, tile: Tile, discovered?: DiscoveredTile): TileMeta {
  const instance = tile.integration ? config.integrations.find((i) => i.id === tile.integration) : undefined
  const def = instance ? integrationRegistry().get(instance.type) : undefined
  const fields = tile.fields?.length ? tile.fields : def ? [...def.defaultFields] : []
  const labels: Record<string, string> = {}
  if (def) for (const [k, f] of Object.entries(def.fields as Record<string, { label: string }>)) labels[k] = f.label
  return {
    name: tile.name ?? instance?.name ?? def?.name ?? tile.integration ?? 'Tile',
    icon: def?.icon,
    fields,
    labels,
    integrationType: instance?.type,
    ...(discovered ? { discovered } : {}),
  }
}

export async function loadOverrides(): Promise<Overrides> {
  return getLayoutOverrides((await runtime()).conn)
}

export async function currentLayout(): Promise<{ layout: ResolvedGroup[]; overrides: Overrides } | null> {
  const rt = await runtime()
  const d = await discovery(rt)
  if (!d) return null
  const overrides = await loadOverrides()
  return {
    layout: resolveLayout(d.config.dashboard.groups, overrides, (t) => tileMeta(d.config, t, d.discovered.get(t))),
    overrides,
  }
}
