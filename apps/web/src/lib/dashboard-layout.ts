/**
 * The rendered layout (SPEC.md, "Layout: YAML and the editor"): YAML order and values first, then the editor's
 * overrides from `layout_overrides`, applied only for properties the YAML doesn't set. A property set in YAML is
 * pinned and the editor shows a lock on it.
 *
 * Overrides are keyed by position in dashboard.yaml: `group:<group index>` and `tile:<group index>.<tile index>`.
 * The tile id used by `/api/tiles/:id` is the same `<group index>.<tile index>`. Pure code: no server imports.
 */
import type { Group, Tile } from '@portalgoo/core/config'

export interface LayoutOverride {
  order?: number
  span?: number
  collapsed?: boolean
}
export type Overrides = Record<string, LayoutOverride>

export const groupTarget = (gi: number) => `group:${gi}`
export const tileId = (gi: number, ti: number) => `${gi}.${ti}`
export const tileTarget = (gi: number, ti: number) => `tile:${tileId(gi, ti)}`

/** Matches the largest `maxColumns`; the page caps a span at the configured column count. */
export const MAX_SPAN = 8
export const MAX_FIELDS = 4

/** What the page needs to know about a tile's integration (from the registry and integrations.yaml). */
export interface TileMeta {
  /** Display name: the tile's own name, else the instance's, else the integration's. */
  name: string
  icon?: string
  /** Field keys shown, at most four: the tile's `fields`, else the integration's defaults. */
  fields: string[]
  /** Labels by field key, when the integration is known. */
  labels: Record<string, string>
  integrationType?: string
  /** Set when the tile comes from a container's portalgoo.* labels (Docker discovery), not dashboard.yaml. */
  discovered?: { host: string; container: string; stopped?: string }
}

export interface ResolvedTile {
  /** `<group index>.<tile index>` in dashboard.yaml. */
  id: string
  target: string
  gi: number
  ti: number
  name: string
  icon?: string
  href?: string
  description?: string
  integration?: string
  integrationType?: string
  fields: string[]
  labels: Record<string, string>
  span: number
  pinned: { order: boolean; span: boolean }
  /** The `order` set in dashboard.yaml, when pinned. */
  yamlOrder?: number
  /** From a container's labels (Docker discovery); its edit-mode changes are kept by position like any tile's. */
  discovered?: { host: string; container: string; stopped?: string }
}

export interface ResolvedGroup {
  gi: number
  target: string
  name: string
  icon?: string
  collapsed: boolean
  /** Columns the group takes on a wide screen: its widest tile. */
  span: number
  pinned: { order: boolean; collapsed: boolean }
  /** The `order` set in dashboard.yaml, when pinned. */
  yamlOrder?: number
  tiles: ResolvedTile[]
}

interface Sortable {
  index: number
  yamlOrder?: number
  overrideOrder?: number
}

/** Order by YAML `order`, then the editor's order, then position in the file. Ties: pinned, then moved, then the rest. */
function sortKeyed<T extends Sortable>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const ka = a.yamlOrder ?? a.overrideOrder ?? a.index
    const kb = b.yamlOrder ?? b.overrideOrder ?? b.index
    if (ka !== kb) return ka - kb
    const rank = (x: T) => (x.yamlOrder !== undefined ? 0 : x.overrideOrder !== undefined ? 1 : 2)
    return rank(a) - rank(b) || a.index - b.index
  })
}

const clampSpan = (n: number | undefined) =>
  n === undefined || !Number.isFinite(n) ? undefined : Math.min(MAX_SPAN, Math.max(1, Math.round(n)))

export function resolveLayout(groups: Group[], overrides: Overrides, meta: (tile: Tile) => TileMeta): ResolvedGroup[] {
  const resolved = groups.map((g, gi) => {
    const go = overrides[groupTarget(gi)] ?? {}
    const tiles = sortKeyed(
      g.tiles.map((t, ti) => {
        const to = overrides[tileTarget(gi, ti)] ?? {}
        const m = meta(t)
        const tile: ResolvedTile = {
          id: tileId(gi, ti),
          target: tileTarget(gi, ti),
          gi,
          ti,
          name: m.name,
          icon: t.icon ?? m.icon,
          href: t.href,
          description: t.description,
          integration: t.integration,
          integrationType: m.integrationType,
          fields: m.fields.slice(0, MAX_FIELDS),
          labels: m.labels,
          span: t.span ?? clampSpan(to.span) ?? 1,
          pinned: { order: t.order !== undefined, span: t.span !== undefined },
          yamlOrder: t.order,
          ...(m.discovered ? { discovered: m.discovered } : {}),
        }
        return { tile, index: ti, yamlOrder: t.order, overrideOrder: to.order }
      }),
    ).map((x) => x.tile)
    const group: ResolvedGroup = {
      gi,
      target: groupTarget(gi),
      name: g.name,
      icon: g.icon,
      collapsed: g.collapsed ?? go.collapsed ?? false,
      span: Math.max(1, ...tiles.map((t) => t.span)),
      pinned: { order: g.order !== undefined, collapsed: g.collapsed !== undefined },
      yamlOrder: g.order,
      tiles,
    }
    return { group, index: gi, yamlOrder: g.order, overrideOrder: go.order }
  })
  return sortKeyed(resolved).map((x) => x.group)
}

/** Order overrides are kept in this range (negative values let an item sit before one pinned at 0). */
export const ORDER_MIN = -1000
export const ORDER_MAX = 1000

type Arrangeable = { target: string; pinned: { order: boolean }; yamlOrder?: number }

/**
 * After a drag: order overrides for the unpinned items, chosen so the rendered order matches `arranged` wherever
 * that's possible. Items pinned in YAML keep their `order`; the unpinned ones between two pinned items get keys
 * between theirs (a run before the first pinned item counts down from it, a run after the last counts up). Where the
 * YAML leaves no room (two items wanted before something pinned at `order: 0` with nothing free), the result is the
 * nearest order that renders; `result` is that order, so the page shows exactly what will be saved.
 */
export function arrangeOrders<T extends Arrangeable>(
  arranged: T[],
  /** Position in dashboard.yaml, which breaks ties between equal keys when the page renders. */
  indexOf: (item: T, pos: number) => number = (_item, pos) => pos,
): { overrides: Array<{ target: string; order: number }>; result: T[] } {
  const keys = new Map<string, number>()
  const pinnedAt = arranged.flatMap((item, i) => (item.pinned.order && item.yamlOrder !== undefined ? [i] : []))
  if (!pinnedAt.length) arranged.forEach((item, i) => keys.set(item.target, i))
  else {
    // Before the first pinned item: count down from its key.
    const first = pinnedAt[0]!
    const k0 = arranged[first]!.yamlOrder!
    for (let i = first - 1, k = k0 - 1; i >= 0; i--, k--) keys.set(arranged[i]!.target, k)
    // After each pinned item: count up from its key (an equal key sorts after the pinned one).
    for (const p of pinnedAt) {
      const k = arranged[p]!.yamlOrder!
      keys.set(arranged[p]!.target, k)
      for (let i = p + 1, next = k; i < arranged.length && !arranged[i]!.pinned.order; i++, next++)
        keys.set(arranged[i]!.target, next)
    }
  }
  const clamp = (n: number) => Math.min(ORDER_MAX, Math.max(ORDER_MIN, n))
  const overrides = arranged.flatMap((item) =>
    item.pinned.order ? [] : [{ target: item.target, order: clamp(keys.get(item.target)!) }],
  )
  const key = (item: T) => (item.pinned.order ? item.yamlOrder! : clamp(keys.get(item.target)!))
  const result = arranged
    .map((item, pos) => ({ item, index: indexOf(item, pos) }))
    .sort(
      (a, b) =>
        key(a.item) - key(b.item) || Number(b.item.pinned.order) - Number(a.item.pinned.order) || a.index - b.index,
    )
    .map((x) => x.item)
  return { overrides, result }
}

/** Order overrides that reproduce `arranged`; see `arrangeOrders`. */
export function orderOverrides<T extends Arrangeable>(arranged: T[]): Array<{ target: string; order: number }> {
  return arrangeOrders(arranged).overrides
}

/** Moves one item in a list, like dnd-kit's arrayMove. */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  const out = [...list]
  const [x] = out.splice(from, 1)
  out.splice(to, 0, x as T)
  return out
}

/**
 * Overrides to write after a tile (or group, with `ti` undefined) is removed from dashboard.yaml: everything after it
 * shifts up one position, and the last position is emptied. Returns the full set of targets to write.
 */
export function shiftAfterRemoval(
  overrides: Overrides,
  removed: { gi: number; ti?: number },
  counts: { groups: number; tilesInGroup?: number[] },
): Array<{ target: string; data: LayoutOverride }> {
  const out: Array<{ target: string; data: LayoutOverride }> = []
  const strip = (o: LayoutOverride | undefined): LayoutOverride => {
    if (!o) return {}
    const rest = { ...o }
    delete rest.order // positions changed, so the saved order no longer means anything
    return rest
  }
  if (removed.ti !== undefined) {
    const n = counts.tilesInGroup?.[removed.gi] ?? 0
    for (let ti = removed.ti; ti < n; ti++) {
      const next = ti + 1 < n ? overrides[tileTarget(removed.gi, ti + 1)] : undefined
      out.push({ target: tileTarget(removed.gi, ti), data: strip(next) })
    }
    for (let ti = 0; ti < removed.ti; ti++) {
      const o = overrides[tileTarget(removed.gi, ti)]
      if (o?.order !== undefined) out.push({ target: tileTarget(removed.gi, ti), data: strip(o) })
    }
    return out
  }
  for (let gi = removed.gi; gi < counts.groups; gi++) {
    const next = gi + 1 < counts.groups ? overrides[groupTarget(gi + 1)] : undefined
    out.push({ target: groupTarget(gi), data: strip(next) })
    const tilesHere = counts.tilesInGroup?.[gi] ?? 0
    const tilesNext = gi + 1 < counts.groups ? (counts.tilesInGroup?.[gi + 1] ?? 0) : 0
    for (let ti = 0; ti < Math.max(tilesHere, tilesNext); ti++)
      out.push({
        target: tileTarget(gi, ti),
        data: ti < tilesNext ? { ...(overrides[tileTarget(gi + 1, ti)] ?? {}) } : {},
      })
  }
  for (let gi = 0; gi < removed.gi; gi++) {
    const o = overrides[groupTarget(gi)]
    if (o?.order !== undefined) out.push({ target: groupTarget(gi), data: strip(o) })
  }
  return out
}

/** True when there's anything in the overrides worth writing to YAML or resetting. */
export const hasOverrides = (o: Overrides) =>
  Object.values(o).some((v) => v.order !== undefined || v.span !== undefined || v.collapsed !== undefined)
