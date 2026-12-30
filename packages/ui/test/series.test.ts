import { describe, expect, it } from 'vitest'
import {
  availability,
  containersIn,
  foldOther,
  hasData,
  hourByWeekday,
  linearFit,
  mountsIn,
  projectFull,
  seriesStats,
  statusCells,
  summarise,
  toRows,
  type SeriesResponse,
} from '../src/series'

const res: SeriesResponse = {
  range: '1h',
  step: 60,
  from: 0,
  to: 240,
  series: [
    { key: 'cpu.percent', unit: '%', points: [[0, 10, 9, 11], [60, null, null, null], [120, 30, 20, 40], [180, 20, 20, 20], [240, null, null, null]] },
    { key: 'mem.total', unit: 'B', points: [[0, 100, 100, 100], [60, null, null, null], [120, 100, 100, 100], [180, 100, 100, 100], [240, null, null, null]] },
    { key: 'mem.available', unit: 'B', points: [[0, 40, 40, 40], [60, null, null, null], [120, 30, 30, 30], [180, 20, 20, 20], [240, null, null, null]] },
  ],
}

describe('toRows', () => {
  it('keeps gaps as null and derives series', () => {
    const rows = toRows(res, {
      cpu: 'cpu.percent',
      used: (g) => {
        const t = g('mem.total')
        const a = g('mem.available')
        return t == null || a == null ? null : t - a
      },
    })
    expect(rows.map((r) => r.cpu)).toEqual([10, null, 30, 20, null])
    expect(rows.map((r) => r.used)).toEqual([60, null, 70, 80, null])
    expect(toRows(res, { cpu: 'cpu.percent' }, 'max').map((r) => r.cpu)).toEqual([11, null, 40, 20, null])
    expect(hasData(rows, ['cpu'])).toBe(true)
    expect(hasData(rows, ['nothing'])).toBe(false)
    expect(toRows(undefined, { a: 'b' })).toEqual([])
  })
})

describe('stats and words', () => {
  const rows = toRows(res, { cpu: 'cpu.percent' })
  it('averages and finds the peak, skipping gaps', () => {
    expect(seriesStats(rows, 'cpu')).toEqual({ avg: 20, min: 10, max: 30, maxAt: 120, last: 20, count: 3 })
    expect(summarise(rows, 'cpu', 'percent', '1h')).toMatch(/^Averaged 20%, peaked at 30% at \d\d:\d\d$/)
    expect(summarise(rows, 'missing', 'percent', '1h')).toBeNull()
  })
})

describe('disk growth', () => {
  const day = 86400
  const rows = Array.from({ length: 30 }, (_, i) => ({ ts: i * day, used: 100 + i * 10 }))
  it('fits a clear trend and projects when the volume is full', () => {
    const fit = linearFit(rows, 'used')!
    expect(fit.r2).toBeCloseTo(1)
    expect(projectFull(rows, 'used', 1000, 29 * day)).toBe(90 * day)
  })
  it('says nothing when the trend is unclear or shrinking', () => {
    const noisy = rows.map((r, i) => ({ ...r, used: i % 2 ? 900 : 100 }))
    expect(projectFull(noisy, 'used', 1000, 29 * day)).toBeNull()
    const shrinking = rows.map((r, i) => ({ ...r, used: 500 - i }))
    expect(projectFull(shrinking, 'used', 1000, 29 * day)).toBeNull()
  })
})

describe('foldOther', () => {
  it('keeps the four largest in their original order and folds the rest', () => {
    const items = ['a', 'b', 'c', 'd', 'e', 'f'].map((key, i) => ({ key, weight: [5, 1, 9, 3, 7, 2][i]! }))
    const r = foldOther(items, 5)
    expect(r.kept.map((x) => x.key)).toEqual(['a', 'c', 'd', 'e'])
    expect(r.other.map((x) => x.key)).toEqual(['b', 'f'])
  })
})

describe('status cells', () => {
  it('marks up, asleep, down and unknown, and counts availability without sleep', () => {
    const h = 3600
    const rows = [
      { ts: 0, v: null },
      { ts: h, v: 1 },
      { ts: 2 * h, v: null },
      { ts: 3 * h, v: null },
      { ts: 4 * h, v: 1 },
    ]
    const cells = statusCells(rows, 'v', '24h', (t) => t >= 2 * h && t < 3 * h, 0, 4 * h)
    expect(cells.map((c) => c.state)).toEqual(['unknown', 'up', 'asleep', 'down', 'up'])
    expect(availability(cells)!.words).toBe('66.7% up, not counting scheduled sleep')
  })
})

describe('heatmap and key helpers', () => {
  it('averages by weekday and hour', () => {
    const monday9 = new Date(2026, 10, 30, 9, 0).getTime() / 1000 // Monday 30 Nov 2026, local time
    const grid = hourByWeekday([{ ts: monday9, v: 10 }, { ts: monday9 + 60, v: 20 }], 'v')
    expect(grid[0]![9]).toBe(15)
    expect(grid[1]![9]).toBeNull()
  })
  it('finds mounts and containers', () => {
    expect(mountsIn(['disk./.used', 'disk./srv/media.total', 'disk./.free', 'cpu.percent'])).toEqual(['/', '/srv/media'])
    expect(containersIn(['container.plex.cpu_percent', 'container.plex.mem_bytes', 'container.sonarr.state'])).toEqual(['plex', 'sonarr'])
  })
})
