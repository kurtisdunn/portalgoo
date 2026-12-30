/**
 * Changes to dashboard.yaml through yaml's Document API, so comments on untouched nodes survive. Used by the
 * dashboard's Write to YAML and by Settings > Dashboard. Pure code: the caller passes these to `updateConfigFile`.
 */
import { isMap, isSeq, YAMLMap, YAMLSeq, type Document } from 'yaml'
import type { Overrides, ResolvedGroup } from './dashboard-layout'
import { groupTarget, tileTarget } from './dashboard-layout'

function seqAt(doc: Document, path: (string | number)[], create = false): YAMLSeq {
  const node = doc.getIn(path, true)
  if (isSeq(node)) return node
  if (!create) throw new Error(`dashboard.yaml has no ${path.join('.')} list`)
  const seq = doc.createNode([]) as YAMLSeq
  doc.setIn(path, seq)
  return seq
}

function mapAt(doc: Document, path: (string | number)[]): YAMLMap {
  const node = doc.getIn(path, true)
  if (!isMap(node)) throw new Error(`dashboard.yaml has nothing at ${path.join('.')}; reload and try again`)
  return node
}

/**
 * Folds the editor's layout into the file: groups and tiles are put in the order shown, and spans and collapsed
 * states from the overrides are written where the YAML didn't set them. The caller clears the overrides afterwards.
 */
export function foldLayout(doc: Document, layout: ResolvedGroup[], overrides: Overrides): void {
  const groups = seqAt(doc, ['groups'])
  const groupItems = [...groups.items]
  for (const g of layout) {
    const gnode = groupItems[g.gi]
    if (!isMap(gnode)) continue
    const go = overrides[groupTarget(g.gi)]
    if (!g.pinned.collapsed && go?.collapsed !== undefined) {
      if (go.collapsed) gnode.set('collapsed', true)
      else gnode.delete('collapsed')
    }
    const tiles = gnode.get('tiles', true)
    if (isSeq(tiles)) {
      const tileItems = [...tiles.items]
      for (const t of g.tiles) {
        const tnode = tileItems[t.ti]
        const to = overrides[tileTarget(g.gi, t.ti)]
        if (isMap(tnode) && !t.pinned.span && to?.span !== undefined) {
          if (to.span > 1) tnode.set('span', to.span)
          else tnode.delete('span')
        }
      }
      tiles.items = g.tiles.map((t) => tileItems[t.ti]).filter((x) => x !== undefined)
    }
  }
  groups.items = layout.map((g) => groupItems[g.gi]).filter((x) => x !== undefined)
}

export interface GroupInput {
  name: string
  icon?: string
}

export interface TileInput {
  integration?: string
  name?: string
  href?: string
  icon?: string
  description?: string
  /** Empty or missing: the integration's defaults. */
  fields?: string[]
  check?: { http?: string; tcp?: string; ping?: string }
}

/** Sets or removes simple keys on a map, leaving untouched keys (and their comments) alone. */
function assign(doc: Document, map: YAMLMap, values: Record<string, unknown>) {
  for (const [k, v] of Object.entries(values)) {
    const empty = v === undefined || v === '' || (Array.isArray(v) && v.length === 0)
    if (empty) {
      map.delete(k)
      continue
    }
    const current = map.get(k, true)
    const currentJs =
      current && typeof current === 'object' && 'toJSON' in current
        ? (current as { toJSON(): unknown }).toJSON()
        : current
    if (JSON.stringify(currentJs) === JSON.stringify(v)) continue
    map.set(k, doc.createNode(v, { flow: Array.isArray(v) || (typeof v === 'object' && v !== null) }))
  }
}

export function addGroup(doc: Document, input: GroupInput): void {
  const groups = seqAt(doc, ['groups'], true)
  const node = doc.createNode({ name: input.name, ...(input.icon ? { icon: input.icon } : {}), tiles: [] }) as YAMLMap
  groups.add(node)
}

export function updateGroup(doc: Document, gi: number, input: GroupInput): void {
  assign(doc, mapAt(doc, ['groups', gi]), { name: input.name, icon: input.icon })
}

export function removeGroup(doc: Document, gi: number): void {
  const groups = seqAt(doc, ['groups'])
  if (gi < 0 || gi >= groups.items.length) throw new Error("That group isn't in dashboard.yaml any more; reload")
  groups.items.splice(gi, 1)
}

const tileValues = (t: TileInput) => ({
  integration: t.integration,
  name: t.name,
  href: t.href,
  icon: t.icon,
  description: t.description,
  fields: t.fields,
  check: t.check && Object.values(t.check).some(Boolean) ? t.check : undefined,
})

export function addTile(doc: Document, gi: number, input: TileInput): void {
  mapAt(doc, ['groups', gi])
  const tiles = seqAt(doc, ['groups', gi, 'tiles'], true)
  const values = Object.fromEntries(Object.entries(tileValues(input)).filter(([, v]) => v !== undefined && v !== ''))
  if (Array.isArray(values.fields) && values.fields.length === 0) delete values.fields
  const node = doc.createNode(values) as YAMLMap
  for (const k of ['fields', 'check']) {
    const child = node.get(k, true)
    if (child && (isSeq(child) || isMap(child))) child.flow = true
  }
  tiles.add(node)
}

export function updateTile(doc: Document, gi: number, ti: number, input: TileInput): void {
  assign(doc, mapAt(doc, ['groups', gi, 'tiles', ti]), tileValues(input))
}

export function removeTile(doc: Document, gi: number, ti: number): void {
  const tiles = seqAt(doc, ['groups', gi, 'tiles'])
  if (ti < 0 || ti >= tiles.items.length) throw new Error("That tile isn't in dashboard.yaml any more; reload")
  tiles.items.splice(ti, 1)
}
