import 'server-only'
import { parseDuration } from '@portalgoo/core/config'
import { isRangeName, type RangeName } from '@portalgoo/ui/series'
import { currentLayout } from './dashboard'
import { effectiveConfig } from './discovery'
import { hostViews, type HostsResponse } from './hosts'
import { runtime } from './runtime'
import { currentViewer } from './session'
import type { ResolvedTile } from '@/lib/dashboard-layout'

/** What the machine view needs from the server for one host, or null when the host isn't in hosts.yaml. */
export async function machineProps(
  id: string,
  rangeParam: unknown,
): Promise<{
  hostId: string
  hostName: string
  range: RangeName
  initial: HostsResponse
  tiles: ResolvedTile[]
  pollMs: number
  admin: boolean
} | null> {
  const rt = await runtime()
  const config = rt.config.current.config
  const host = config?.hosts.find((h) => h.id === id)
  if (!config || !host) return null
  const initial = await hostViews(rt)
  // Discovered instances run on the host whose container described them.
  const onHost = new Set(((await effectiveConfig(rt)) ?? config).integrations.filter((i) => i.host === id).map((i) => i.id))
  const layout = await currentLayout()
  const tiles = (layout?.layout ?? []).flatMap((g) => g.tiles).filter((t) => t.integration && onHost.has(t.integration))
  return {
    hostId: id,
    hostName: host.name,
    range: isRangeName(rangeParam) ? rangeParam : '24h',
    initial,
    tiles,
    pollMs: Math.max(5, parseDuration(config.settings.polling.tiles)) * 1000,
    admin: (await currentViewer())?.role === 'admin',
  }
}
