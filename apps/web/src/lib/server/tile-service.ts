import 'server-only'
import type { HostState } from '@portalgoo/core/status'
import { createTileService, type TileService } from '@portalgoo/integrations/tiles'
import { effectiveConfigNow } from '@/lib/server/discovery'
import { integrationRegistry } from '@/lib/server/integrations'
import { hostViews } from '@/lib/server/hosts'
import { runtime, type Runtime } from '@/lib/server/runtime'

/**
 * One tile service per process, on globalThis like the runtime, so its per-instance cache survives dev reloads and
 * is shared by every request. The registry is the one the settings pages use.
 */
const g = globalThis as unknown as { __portalgooTiles?: Promise<TileService> }

export function tileService(): Promise<TileService> {
  g.__portalgooTiles ??= runtime()
    .then((rt) =>
      createTileService({
        registry: integrationRegistry(),
        // The YAML plus Docker-discovered tiles and instances, so their ids resolve like any other.
        config: () => effectiveConfigNow(rt),
        secret: (name) => rt.secrets.get(name),
        log: rt.log,
        // A service on a sleeping host shows Asleep, not Down (SPEC.md "Status from integrations").
        hostState: async (hostId) => (await hostStates(rt)).get(hostId),
      }),
    )
    .catch((e) => {
      g.__portalgooTiles = undefined
      throw e
    })
  return g.__portalgooTiles
}

/** Host states from the snapshots, shared by every tile for 10 s, so polling tiles cost one snapshot read. */
let states: { at: number; value: Promise<Map<string, HostState>> } | undefined
function hostStates(rt: Runtime): Promise<Map<string, HostState>> {
  if (!states || Date.now() - states.at > 10_000)
    states = {
      at: Date.now(),
      value: hostViews(rt).then((r) => new Map(r.hosts.map((h) => [h.id, h.state]))),
    }
  return states.value
}
