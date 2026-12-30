/**
 * Pure helpers that turn the series API (`GET /api/hosts/:id/series`, points `[ts, avg, min, max]` with nulls for
 * gaps) into chart rows, and summarise them in words. No React here, so it's testable and usable on the server.
 */
import { formatTime, formatDate, formatValue, type Format } from '@portalgoo/core/format'

export type RangeName = '1h' | '24h' | '7d' | '30d' | '1y'
export const RANGE_NAMES: RangeName[] = ['1h', '24h', '7d', '30d', '1y']
export const isRangeName = (v: unknown): v is RangeName =>
  typeof v === 'string' && (RANGE_NAMES as string[]).includes(v)

export type Point = [ts: number, avg: number | null, min: number | null, max: number | null]
export interface SeriesData {
  key: string
  unit: string | null
  points: Point[]
}
export interface SeriesResponse {
  range: RangeName
  step: number
  from: number
  to: number
  series: SeriesData[]
}

/** One row per time bucket: `{ ts, [key]: value | null }`. `ts` is epoch seconds. */
export type TimeRow = { ts: number } & Record<string, number | null>

/**
 * Rows for a chart from several series on the same grid. `pick` maps each wanted row key to an API key (or a
 * function of the row's raw values, for derived series like "used" = total - available).
 */
export function toRows(
  res: Pick<SeriesResponse, 'series'> | undefined,
  pick: Record<string, string | ((get: (key: string) => number | null) => number | null)>,
  which: 'avg' | 'min' | 'max' = 'avg',
): TimeRow[] {
  if (!res?.series.length) return []
  const idx = which === 'avg' ? 1 : which === 'min' ? 2 : 3
  const byKey = new Map(res.series.map((s) => [s.key, s.points]))
  const grid = res.series[0]!.points.map((p) => p[0])
  return grid.map((ts, i) => {
    const get = (key: string) => {
      const v = byKey.get(key)?.[i]?.[idx]
      return v == null ? null : Number(v)
    }
    const row: TimeRow = { ts } as TimeRow
    for (const [name, src] of Object.entries(pick)) row[name] = typeof src === 'string' ? get(src) : src(get)
    return row
  })
}

/** True when any row has a number for any of the keys. Sections with no data don't render. */
export const hasData = (rows: TimeRow[], keys: string[]) =>
  rows.some((r) => keys.some((k) => r[k] != null && Number.isFinite(r[k] as number)))

export interface Stats {
  avg: number
  min: number
  max: number
  maxAt: number
  last: number | null
  count: number
}

export function seriesStats(rows: TimeRow[], key: string): Stats | null {
  let sum = 0
  let count = 0
  let min = Infinity
  let max = -Infinity
  let maxAt = 0
  let last: number | null = null
  for (const r of rows) {
    const v = r[key]
    if (v == null || !Number.isFinite(v)) continue
    sum += v
    count++
    if (v < min) min = v
    if (v > max) {
      max = v
      maxAt = r.ts
    }
    last = v
  }
  return count ? { avg: sum / count, min, max, maxAt, last, count } : null
}

/** "03:31" inside a day, "Tue 03:31" inside a week, "1 Dec" beyond. Browser time zone. */
export function formatWhen(ts: number, range: RangeName): string {
  if (range === '1h' || range === '24h') return formatTime(ts)
  if (range === '7d')
    return `${new Intl.DateTimeFormat('en-GB', { weekday: 'short' }).format(ts * 1000)} ${formatTime(ts)}`
  return formatDate(ts).replace(/ \d{4}$/, '')
}

/** Axis ticks: shorter than `formatWhen`. */
export function formatTick(ts: number, range: RangeName): string {
  if (range === '1h' || range === '24h') return formatTime(ts)
  if (range === '7d') return new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric' }).format(ts * 1000)
  if (range === '30d') return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(ts * 1000)
  return new Intl.DateTimeFormat('en-GB', { month: 'short' }).format(ts * 1000)
}

/**
 * Axis ticks at local boundaries between `from` and `to` (epoch s): every 10 minutes for 1h, every 3 hours for 24h,
 * midnights for 7d, every 5th midnight for 30d, the 1st of each month for 1y. Recharts' own time ticks fall at fixed
 * intervals, which can land twice on one day and label it twice.
 */
export function timeTicks(from: number, to: number, range: RangeName): number[] {
  const out: number[] = []
  if (!(to > from)) return out
  if (range === '1h') {
    for (let t = Math.ceil(from / 600) * 600; t <= to; t += 600) out.push(t)
    return out
  }
  const d = new Date(from * 1000)
  d.setMinutes(0, 0, 0)
  if (range === '24h') {
    while (d.getTime() / 1000 < from || d.getHours() % 3) d.setHours(d.getHours() + 1)
    for (; d.getTime() / 1000 <= to; d.setHours(d.getHours() + 3)) out.push(d.getTime() / 1000)
    return out
  }
  d.setHours(0)
  if (range === '1y') {
    d.setDate(1)
    if (d.getTime() / 1000 < from) d.setMonth(d.getMonth() + 1)
    for (; d.getTime() / 1000 <= to; d.setMonth(d.getMonth() + 1)) out.push(d.getTime() / 1000)
    return out
  }
  if (d.getTime() / 1000 < from) d.setDate(d.getDate() + 1)
  const every = range === '30d' ? 5 : 1
  for (; d.getTime() / 1000 <= to; d.setDate(d.getDate() + every)) out.push(d.getTime() / 1000)
  return out
}

/** The tooltip's heading: the bucket's start, with the date when the range is longer than a day. */
export function formatBucket(ts: number, range: RangeName): string {
  if (range === '1h' || range === '24h') return formatTime(ts)
  if (range === '1y') return formatDate(ts)
  return `${formatDate(ts).replace(/ \d{4}$/, '')}, ${formatTime(ts)}`
}

/** "Averaged 14%, peaked at 92% at 03:31". */
export function summarise(
  rows: TimeRow[],
  key: string,
  format: Format,
  range: RangeName,
  unit?: string,
): string | null {
  const s = seriesStats(rows, key)
  if (!s) return null
  const f = (v: number) => formatValue(v, format, { unit })
  return `Averaged ${f(s.avg)}, peaked at ${f(s.max)} at ${formatWhen(s.maxAt, range)}`
}

/** Least-squares line through the non-null points: slope per second, and R². */
export function linearFit(
  rows: TimeRow[],
  key: string,
): { slope: number; intercept: number; r2: number; n: number } | null {
  const xs: number[] = []
  const ys: number[] = []
  for (const r of rows) {
    const v = r[key]
    if (v != null && Number.isFinite(v)) {
      xs.push(r.ts)
      ys.push(v)
    }
  }
  const n = xs.length
  if (n < 3) return null
  const mx = xs.reduce((a, b) => a + b, 0) / n
  const my = ys.reduce((a, b) => a + b, 0) / n
  let sxy = 0
  let sxx = 0
  let syy = 0
  for (let i = 0; i < n; i++) {
    const dx = xs[i]! - mx
    const dy = ys[i]! - my
    sxy += dx * dy
    sxx += dx * dx
    syy += dy * dy
  }
  if (sxx === 0) return null
  const slope = sxy / sxx
  const r2 = syy === 0 ? 0 : (sxy * sxy) / (sxx * syy)
  return { slope, intercept: my - slope * mx, r2, n }
}

/**
 * When a volume fills up, from a linear fit over the rows (SPEC.md "Disk growth": shown only if R² > 0.8). Null when
 * the trend isn't clear, isn't growing, or is further than five years away.
 */
export function projectFull(rows: TimeRow[], usedKey: string, total: number, now: number): number | null {
  const fit = linearFit(rows, usedKey)
  if (!fit || fit.r2 <= 0.8 || fit.slope <= 0 || !(total > 0)) return null
  const at = (total - fit.intercept) / fit.slope
  if (!Number.isFinite(at) || at <= now || at - now > 5 * 365 * 86400) return null
  return Math.round(at)
}

/**
 * Keeps the first `max - 1` items by `weight` and folds the rest into "Other" (SPEC.md: the sixth series and beyond
 * fold into Other). Returns them in the original order so colours follow the entity, not its rank.
 */
export function foldOther<T extends { key: string; weight: number }>(items: T[], max = 5): { kept: T[]; other: T[] } {
  if (items.length <= max) return { kept: items, other: [] }
  const top = new Set(
    [...items]
      .sort((a, b) => b.weight - a.weight)
      .slice(0, max - 1)
      .map((i) => i.key),
  )
  return { kept: items.filter((i) => top.has(i.key)), other: items.filter((i) => !top.has(i.key)) }
}

export type CellState = 'up' | 'asleep' | 'down' | 'unknown'
export interface StripCell {
  from: number
  to: number
  state: CellState
}

/**
 * Status strip cells (SPEC.md "Uptime"): one per hour for 1h/24h/7d, one per day for 30d/1y. A cell is up when it
 * has data, asleep when it falls in a scheduled sleep window (`isAsleep(ts)`), down otherwise. Cells before the
 * first data point are unknown (the host wasn't watched yet).
 */
export function statusCells(
  rows: TimeRow[],
  key: string,
  range: RangeName,
  isAsleep: (ts: number) => boolean,
  from: number,
  to: number,
): StripCell[] {
  const size = range === '30d' || range === '1y' ? 86400 : 3600
  const firstData = rows.find((r) => r[key] != null)?.ts
  const cells: StripCell[] = []
  const start = from - (from % size)
  for (let t = start; t <= to; t += size) {
    const inCell = rows.filter((r) => r.ts >= t && r.ts < t + size)
    const has = inCell.some((r) => r[key] != null)
    let state: CellState
    if (has) state = 'up'
    else if (firstData === undefined || t + size <= firstData) state = 'unknown'
    else if (isAsleep(t + size / 2)) state = 'asleep'
    else if (t + size > to + size) state = 'unknown'
    else state = 'down'
    cells.push({ from: t, to: t + size, state })
  }
  return cells
}

/** "99.6% up, not counting scheduled sleep". Null with nothing to count. */
export function availability(cells: StripCell[]): { percent: number; words: string } | null {
  const counted = cells.filter((c) => c.state === 'up' || c.state === 'down')
  if (!counted.length) return null
  const up = counted.filter((c) => c.state === 'up').length
  const percent = (up / counted.length) * 100
  const asleep = cells.some((c) => c.state === 'asleep')
  const shown = percent === 100 ? '100' : percent >= 99.95 ? '99.9' : formatValue(percent, 'number', { decimals: 1 })
  return { percent, words: `${shown}% up${asleep ? ', not counting scheduled sleep' : ''}` }
}

/** Average of `key` by weekday (0 = Monday) and hour of day, for the heatmap. Null where there's no data. */
export function hourByWeekday(rows: TimeRow[], key: string): (number | null)[][] {
  const sum = Array.from({ length: 7 }, () => Array<number>(24).fill(0))
  const n = Array.from({ length: 7 }, () => Array<number>(24).fill(0))
  for (const r of rows) {
    const v = r[key]
    if (v == null || !Number.isFinite(v)) continue
    const d = new Date(r.ts * 1000)
    const wd = (d.getDay() + 6) % 7
    const h = d.getHours()
    sum[wd]![h]! += v
    n[wd]![h]!++
  }
  return sum.map((row, wd) => row.map((s, h) => (n[wd]![h]! ? s / n[wd]![h]! : null)))
}

/** Disk mounts present in a set of keys like `disk./srv/media.used`, in key order. */
export function mountsIn(keys: string[]): string[] {
  const out = new Set<string>()
  for (const k of keys) {
    const m = /^disk\.(.+)\.(total|used|free)$/.exec(k)
    if (m) out.add(m[1]!)
  }
  return [...out]
}

/** Container names present in keys like `container.plex.cpu_percent`. */
export function containersIn(keys: string[]): string[] {
  const out = new Set<string>()
  for (const k of keys) {
    const m = /^container\.(.+)\.(cpu_percent|mem_bytes|state)$/.exec(k)
    if (m) out.add(m[1]!)
  }
  return [...out]
}
