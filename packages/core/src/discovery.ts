/**
 * Docker discovery (SPEC.md "Docker discovery"): containers that describe their own tiles with `portalgoo.*` labels,
 * reported by host agents in their inventory, merged into the config in use. YAML always wins: a discovered tile
 * that clashes with something in YAML is left out with a note. Pure code: the web app feeds it the config and the
 * hosts' latest inventories.
 *
 * Labels:
 *   portalgoo.name, portalgoo.group, portalgoo.icon, portalgoo.href, portalgoo.description   the tile
 *   portalgoo.id                                                                  instance id (default <host>-<container>)
 *   portalgoo.type                                                                makes it an integration instance
 *   portalgoo.url                                                                 the instance's url option
 *   portalgoo.secret                                                              the secret's name, for a type with one secret
 *   portalgoo.secret.<option>                                                     the secret's name for that option
 *   portalgoo.options.<option>                                                    any other option (true/false and numbers are typed)
 *   portalgoo.fields                                                              up to four field keys, comma-separated
 */
import type { PortalgooConfig, IntegrationInstance, Tile } from './config/schema'
import { LABEL_PREFIX, OLD_LABEL_PREFIX, type InventoryContainer } from './agent-protocol'

export interface DiscoverySource {
  host: string
  containers: InventoryContainer[]
  /** container.<name>.state from the host's snapshot. */
  states: Record<string, string>
}

export interface DiscoveredTile {
  host: string
  container: string
  /** The container's state when it isn't running ("exited"), else undefined. */
  stopped?: string
}

export interface DiscoveryResult {
  config: PortalgooConfig
  /** The tiles that came from labels, by object identity in `config.dashboard.groups`. */
  discovered: Map<Tile, DiscoveredTile>
  /** Plain words for Settings > Dashboard: what was left out and why. */
  notes: string[]
}

export const DISCOVERED_GROUP = 'Discovered'

/** Secret options per integration type, to place `portalgoo.secret`. */
export type SecretsOf = (type: string) => readonly string[] | undefined

const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 63)

const typed = (v: string): string | number | boolean =>
  v === 'true' ? true : v === 'false' ? false : /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v

const isUrl = (v: string | undefined) => {
  if (!v) return false
  try {
    const u = new URL(v)
    return u.protocol === 'http:' || u.protocol === 'https:'
  } catch {
    return false
  }
}

/** Labels under today's prefix. `hangar.*` (agents up to 0.4.0) counts as `portalgoo.*`, which wins when both are set. */
function currentLabels(labels: Record<string, string>): Record<string, string> {
  const old = Object.entries(labels).filter(([k]) => k.startsWith(OLD_LABEL_PREFIX))
  return { ...Object.fromEntries(old.map(([k, v]) => [LABEL_PREFIX + k.slice(OLD_LABEL_PREFIX.length), v])), ...labels }
}

export function applyDiscovery(config: PortalgooConfig, sources: DiscoverySource[], secretsOf: SecretsOf): DiscoveryResult {
  const discovered = new Map<Tile, DiscoveredTile>()
  const notes: string[] = []
  if (!config.settings.discovery) return { config, discovered, notes }

  const hosts = new Map(config.hosts.map((h) => [h.id, h]))
  const instanceIds = new Set(config.integrations.map((i) => i.id))
  const integrations: IntegrationInstance[] = [...config.integrations]
  const groups = config.dashboard.groups.map((g) => ({ ...g, tiles: [...g.tiles] }))
  const taken = new Set(
    config.dashboard.groups.flatMap((g) => g.tiles.map((t) => `${g.name.toLowerCase()}\u0000${(t.name ?? '').toLowerCase()}`)),
  )

  for (const src of [...sources].sort((a, b) => a.host.localeCompare(b.host))) {
    const host = hosts.get(src.host)
    if (!host || host.discovery === false) continue
    for (const c of src.containers) {
      const l = currentLabels(c.labels)
      const where = `${host.name}, container ${c.name}`
      const id = slugify(l['portalgoo.id'] ?? `${src.host}-${c.name}`)
      const name = l['portalgoo.name'] ?? c.name
      const groupName = l['portalgoo.group'] ?? DISCOVERED_GROUP
      if (!id) continue
      if (instanceIds.has(id)) {
        notes.push(`${where}: "${id}" is already in integrations.yaml, so its labels are ignored.`)
        continue
      }
      const key = `${groupName.toLowerCase()}\u0000${name.toLowerCase()}`
      if (taken.has(key)) {
        notes.push(`${where}: "${name}" is already a tile in ${groupName}, so its labels are ignored.`)
        continue
      }
      taken.add(key)

      const tile: Tile = { name }
      const type = l['portalgoo.type']
      if (type) {
        const inst: IntegrationInstance = { id, type, host: src.host, name }
        if (l['portalgoo.url']) inst.url = l['portalgoo.url']
        for (const [k, v] of Object.entries(l)) {
          if (k.startsWith('portalgoo.options.')) inst[k.slice('portalgoo.options.'.length)] = typed(v)
          if (k.startsWith('portalgoo.secret.')) inst[k.slice('portalgoo.secret.'.length)] = { secret: v }
        }
        if (l['portalgoo.secret']) {
          const secrets = secretsOf(type) ?? []
          if (secrets.length === 1) inst[secrets[0]!] = { secret: l['portalgoo.secret'] }
          else
            notes.push(
              `${where}: ${type} has ${secrets.length ? `${secrets.length} secrets (${secrets.join(', ')})` : 'no secrets'}; use portalgoo.secret.<option> to say which.`,
            )
        }
        integrations.push(inst)
        instanceIds.add(id)
        tile.integration = id
        delete tile.name // the instance carries the name, as a YAML tile would
      }
      if (isUrl(l['portalgoo.href'])) tile.href = l['portalgoo.href']
      else if (l['portalgoo.href']) notes.push(`${where}: portalgoo.href "${l['portalgoo.href']}" isn't a web address; left out.`)
      if (l['portalgoo.icon']) tile.icon = l['portalgoo.icon']
      const state = src.states[`container.${c.name}.state`]
      const stopped = state && state !== 'running' ? state : undefined
      if (l['portalgoo.description']) tile.description = l['portalgoo.description']
      if (stopped && !type) tile.description = `Stopped (${stopped})`
      const fields = l['portalgoo.fields']
        ?.split(',')
        .map((f) => f.trim())
        .filter(Boolean)
      if (fields?.length) tile.fields = fields.slice(0, 4)

      let group = groups.find((g) => g.name.toLowerCase() === groupName.toLowerCase())
      if (!group) {
        group = { name: groupName, tiles: [] }
        groups.push(group)
      }
      group.tiles.push(tile)
      discovered.set(tile, { host: src.host, container: c.name, ...(stopped ? { stopped } : {}) })
    }
  }
  // A group made only of discovered tiles was appended, so it sorts after the YAML groups.
  return {
    config: { ...config, integrations, dashboard: { ...config.dashboard, groups } },
    discovered,
    notes,
  }
}
