import { describe, expect, it } from 'vitest'
import { parseDocument } from 'yaml'
import type { Group } from '@portalgoo/core/config'
import {
  hasOverrides,
  arrangeOrders,
  moveItem,
  orderOverrides,
  resolveLayout,
  shiftAfterRemoval,
  type TileMeta,
} from '../src/lib/dashboard-layout'
import { addTile, foldLayout, removeTile, updateTile } from '../src/lib/dashboard-yaml'

const meta = (t: { name?: string; integration?: string }): TileMeta => ({
  name: t.name ?? t.integration ?? 'Tile',
  fields: [],
  labels: {},
})
const groups = (): Group[] => [
  { name: 'A', tiles: [{ name: 'a0' }, { name: 'a1', span: 2 }, { name: 'a2' }] },
  { name: 'B', order: 0, tiles: [{ name: 'b0' }] },
  { name: 'C', tiles: [] },
]

describe('resolveLayout', () => {
  it('keeps YAML order without overrides, with pinned order first', () => {
    const l = resolveLayout(groups(), {}, meta)
    expect(l.map((g) => g.name)).toEqual(['B', 'A', 'C'])
    expect(l[1]!.tiles.map((t) => t.id)).toEqual(['0.0', '0.1', '0.2'])
    expect(l[1]!.span).toBe(2)
  })

  it('applies overrides only where YAML is silent', () => {
    const l = resolveLayout(
      groups(),
      {
        'group:0': { order: 5, collapsed: true },
        'group:1': { order: 9 }, // pinned in YAML: ignored
        'tile:0.1': { span: 4, order: 0 }, // span pinned, order not
        'tile:0.0': { order: 2, span: 3 },
        'tile:0.2': { order: 1 },
      },
      meta,
    )
    expect(l.map((g) => g.name)).toEqual(['B', 'C', 'A'])
    const a = l.find((g) => g.name === 'A')!
    expect(a.collapsed).toBe(true)
    expect(a.tiles.map((t) => t.name)).toEqual(['a1', 'a2', 'a0'])
    expect(a.tiles.find((t) => t.name === 'a1')!.span).toBe(2)
    expect(a.tiles.find((t) => t.name === 'a1')!.pinned.span).toBe(true)
    expect(a.tiles.find((t) => t.name === 'a0')!.span).toBe(3)
    expect(a.span).toBe(3)
  })

  it('clamps stored spans', () => {
    const l = resolveLayout([{ name: 'A', tiles: [{ name: 'x' }] }], { 'tile:0.0': { span: 9 } }, meta)
    expect(l[0]!.tiles[0]!.span).toBe(8)
  })
})

describe('orderOverrides', () => {
  it('writes keys for unpinned items only, following the pinned one', () => {
    const l = resolveLayout(groups(), {}, meta)
    const next = moveItem(l, 1, 2)
    expect(orderOverrides(next)).toEqual([
      { target: 'group:2', order: 0 },
      { target: 'group:0', order: 1 },
    ])
  })
})

describe('shiftAfterRemoval', () => {
  it('moves later tiles up and empties the last slot', () => {
    const ops = shiftAfterRemoval(
      { 'tile:0.1': { span: 2 }, 'tile:0.2': { span: 3, order: 1 } },
      { gi: 0, ti: 0 },
      { groups: 1, tilesInGroup: [3] },
    )
    expect(ops).toEqual([
      { target: 'tile:0.0', data: { span: 2 } },
      { target: 'tile:0.1', data: { span: 3 } },
      { target: 'tile:0.2', data: {} },
    ])
  })
  it('moves later groups and their tiles up', () => {
    const ops = shiftAfterRemoval(
      { 'group:1': { collapsed: true }, 'tile:1.0': { span: 2 } },
      { gi: 0 },
      { groups: 2, tilesInGroup: [1, 1] },
    )
    expect(ops).toContainEqual({ target: 'group:0', data: { collapsed: true } })
    expect(ops).toContainEqual({ target: 'tile:0.0', data: { span: 2 } })
    expect(ops).toContainEqual({ target: 'group:1', data: {} })
  })
})

describe('hasOverrides', () => {
  it('ignores empty entries', () => {
    expect(hasOverrides({ 'tile:0.0': {} })).toBe(false)
    expect(hasOverrides({ 'tile:0.0': { span: 1 } })).toBe(true)
  })
})

const YAML = `# top comment
groups:
  - name: A # group A
    tiles:
      - name: a0 # first
      - name: a1
        span: 2
      - name: a2
  - name: B
    tiles: []
`

describe('foldLayout', () => {
  it('reorders groups and tiles, writes spans and collapsed, keeps comments', () => {
    const doc = parseDocument(YAML)
    const g = parseDocument(YAML).toJS().groups as Group[]
    const overrides = {
      'group:1': { order: 0 },
      'group:0': { order: 1, collapsed: true },
      'tile:0.2': { order: 0, span: 3 },
    }
    foldLayout(doc, resolveLayout(g, overrides, meta), overrides)
    const out = doc.toString()
    expect(out).toContain('# top comment')
    expect(out).toContain('# group A')
    expect(out).toContain('# first')
    const js = doc.toJS()
    expect(js.groups.map((x: Group) => x.name)).toEqual(['B', 'A'])
    expect(js.groups[1].collapsed).toBe(true)
    expect(js.groups[1].tiles.map((t: { name: string }) => t.name)).toEqual(['a2', 'a0', 'a1'])
    expect(js.groups[1].tiles[0].span).toBe(3)
    expect(js.groups[1].tiles[2].span).toBe(2)
  })
})

describe('tile edits', () => {
  it('adds, changes and removes tiles without touching other comments', () => {
    const doc = parseDocument(YAML)
    addTile(doc, 1, { integration: 'sonarr', fields: ['wanted', 'queued'] })
    updateTile(doc, 0, 0, { name: 'a0', href: 'https://a.example.home' })
    removeTile(doc, 0, 2)
    const js = doc.toJS()
    expect(js.groups[1].tiles).toEqual([{ integration: 'sonarr', fields: ['wanted', 'queued'] }])
    expect(js.groups[0].tiles[0]).toEqual({ name: 'a0', href: 'https://a.example.home' })
    expect(js.groups[0].tiles).toHaveLength(2)
    expect(doc.toString()).toContain('# first')
  })
})

describe('arrangeOrders (drops next to pinned items)', () => {
  const item = (target: string, yamlOrder?: number) => ({ target, pinned: { order: yamlOrder !== undefined }, yamlOrder })
  it('puts an item before one pinned at 1 by counting down', () => {
    // YAML: A, P (order: 1), B. Drag B to the front.
    const { overrides, result } = arrangeOrders([item('B'), item('A'), item('P', 1)])
    expect(result.map((x) => x.target)).toEqual(['B', 'A', 'P'])
    expect(overrides).toEqual([
      { target: 'B', order: -1 },
      { target: 'A', order: 0 },
    ])
  })
  it('renders what it saves: the overrides reproduce the result through resolveLayout', () => {
    const tiles = [{ name: 'A' }, { name: 'P', order: 1 }, { name: 'B' }]
    const g: Group[] = [{ name: 'G', tiles }]
    const before = resolveLayout(g, {}, meta)[0]!.tiles
    const moved = moveItem(before, before.findIndex((t) => t.name === 'B'), 0)
    const { overrides, result } = arrangeOrders(moved, (t) => t.ti)
    const o = Object.fromEntries(overrides.map((x) => [x.target, { order: x.order }]))
    expect(resolveLayout(g, o, meta)[0]!.tiles.map((t) => t.name)).toEqual(result.map((t) => t.name))
    expect(result.map((t) => t.name)).toEqual(['B', 'A', 'P'])
  })
  it('items after a pinned item follow it', () => {
    const { result } = arrangeOrders([item('P', 0), item('A'), item('B')])
    expect(result.map((x) => x.target)).toEqual(['P', 'A', 'B'])
  })
})
