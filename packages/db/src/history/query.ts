import { sql } from 'kysely'
import type { Connection } from '../connect'
import { chunks } from '../helpers'
import { getState } from '../jobs'
import { BUCKET_15M, BUCKET_1H, WATERMARK_15M, WATERMARK_1H } from './rollup'
import type { Source } from './series'

/**
 * Reading history for charts (SPEC.md "Which table a chart reads"). Each range reads one table and downsamples in
 * SQL to a fixed step. Buckets the rollup hasn't reached yet are filled from the finer tables, so a 7-day chart
 * still reaches the current minute.
 */
export const RANGES = {
  '1h': { seconds: 3_600, step: 60, table: 'raw' },
  '24h': { seconds: 86_400, step: 300, table: 'raw' },
  '7d': { seconds: 7 * 86_400, step: BUCKET_15M, table: '15m' },
  '30d': { seconds: 30 * 86_400, step: BUCKET_1H, table: '1h' },
  '1y': { seconds: 365 * 86_400, step: 86_400, table: '1h' },
} as const

export type RangeName = keyof typeof RANGES
export const RANGE_NAMES = Object.keys(RANGES) as RangeName[]
export const isRange = (v: unknown): v is RangeName => typeof v === 'string' && v in RANGES

/** A point: `[ts, avg, min, max]`. Missing buckets are `[ts, null, null, null]` so a chart draws a gap. */
export type Point = [ts: number, avg: number | null, min: number | null, max: number | null]

export interface SeriesData {
  key: string
  unit: string | null
  points: Point[]
}

export interface SeriesResponse {
  range: RangeName
  /** Seconds between points. */
  step: number
  /** First and last bucket start, epoch seconds. Points run from `from` to `to` inclusive, every `step`. */
  from: number
  to: number
  series: SeriesData[]
}

/** The bucket grid for a range: `seconds / step` points ending with the bucket that holds `now`. */
export function rangeWindow(range: RangeName, now: number) {
  const { seconds, step } = RANGES[range]
  const to = now - (now % step)
  return { step, from: to - seconds + step, to }
}

const MAX_KEYS = 50

/**
 * Series for a source. `keys` are exact keys or globs with `*` (`disk.*.used`); exact keys with no data still come
 * back, with every point null. Globs return matches sorted by key. At most 50 series.
 */
export async function querySeries(
  conn: Connection,
  source: Source,
  keys: string[],
  range: RangeName,
  now: number,
): Promise<SeriesResponse> {
  const { step, from, to } = rangeWindow(range, now)
  const all = await conn.db
    .selectFrom('series')
    .select(['id', 'key', 'unit'])
    .where('source_kind', '=', source.kind)
    .where('source_id', '=', source.id)
    .execute()
  const byKey = new Map(all.map((s) => [s.key, s]))
  const picked: { key: string; id: number | null; unit: string | null }[] = []
  const seen = new Set<string>()
  for (const k of keys) {
    if (k.includes('*')) {
      const re = new RegExp('^' + k.split('*').map(escapeRe).join('[^]*') + '$')
      for (const s of all.filter((s) => re.test(s.key)).sort((a, b) => a.key.localeCompare(b.key)))
        if (!seen.has(s.key)) {
          seen.add(s.key)
          picked.push({ key: s.key, id: Number(s.id), unit: s.unit })
        }
    } else if (!seen.has(k)) {
      seen.add(k)
      const s = byKey.get(k)
      picked.push({ key: k, id: s ? Number(s.id) : null, unit: s?.unit ?? null })
    }
  }
  const series = picked.slice(0, MAX_KEYS)
  const ids = series.map((s) => s.id).filter((v): v is number => v != null)
  const buckets = ids.length ? await readBuckets(conn, ids, range, from, to + step, step) : new Map()
  const n = Math.round((to - from) / step) + 1
  return {
    range,
    step,
    from,
    to,
    series: series.map((s) => {
      const got = s.id == null ? undefined : buckets.get(s.id)
      const points: Point[] = new Array(n)
      for (let i = 0; i < n; i++) {
        const ts = from + i * step
        const b = got?.get(ts)
        points[i] = b ? [ts, round(b.sum / b.count), round(b.min), round(b.max)] : [ts, null, null, null]
      }
      return { key: s.key, unit: s.unit, points }
    }),
  }
}

interface Agg {
  sum: number
  count: number
  min: number
  max: number
}

/**
 * Aggregates [a, b) into `step` buckets per series. For rollup ranges the coarse table covers what the rollup has
 * reached; the rest comes from 15m and raw. Partial buckets from two sources merge, weighted by count.
 */
async function readBuckets(
  conn: Connection,
  ids: number[],
  range: RangeName,
  a: number,
  b: number,
  step: number,
): Promise<Map<number, Map<number, Agg>>> {
  const table = RANGES[range].table
  const wm15 = Number((await getState(conn, WATERMARK_15M)) ?? NaN)
  const wm1h = Number((await getState(conn, WATERMARK_1H)) ?? NaN)
  const parts: { table: 'samples_raw' | 'samples_15m' | 'samples_1h'; a: number; b: number }[] = []
  if (table === 'raw') parts.push({ table: 'samples_raw', a, b })
  else {
    const rawFrom = Number.isFinite(wm15) ? Math.max(a, wm15) : a
    if (table === '1h') {
      const m15From = Number.isFinite(wm1h) ? Math.max(a, Math.min(wm1h, rawFrom)) : rawFrom
      parts.push({ table: 'samples_1h', a, b: m15From }, { table: 'samples_15m', a: m15From, b: rawFrom })
    } else parts.push({ table: 'samples_15m', a, b: rawFrom })
    parts.push({ table: 'samples_raw', a: rawFrom, b })
  }
  const out = new Map<number, Map<number, Agg>>()
  for (const p of parts) {
    if (p.a >= p.b) continue
    for (const group of chunks(ids, 500)) {
      const rows = await aggregate(conn, p.table, group, p.a, p.b, step)
      for (const r of rows) {
        const sid = Number(r.sid)
        const ts = Number(r.bts)
        const add: Agg = { sum: Number(r.s), count: Number(r.c), min: Number(r.mn), max: Number(r.mx) }
        let m = out.get(sid)
        if (!m) out.set(sid, (m = new Map()))
        const cur = m.get(ts)
        if (!cur) m.set(ts, add)
        else
          m.set(ts, {
            sum: cur.sum + add.sum,
            count: cur.count + add.count,
            min: Math.min(cur.min, add.min),
            max: Math.max(cur.max, add.max),
          })
      }
    }
  }
  return out
}

async function aggregate(
  conn: Connection,
  table: 'samples_raw' | 'samples_15m' | 'samples_1h',
  ids: number[],
  a: number,
  b: number,
  step: number,
) {
  const r = sql.ref
  const bucket = sql`${r('ts')} - (${r('ts')} % ${sql.lit(step)})`
  const idList = sql.join(ids.map((id) => sql.lit(id)))
  const where = sql`${r('series_id')} in (${idList}) and ${r('ts')} >= ${a} and ${r('ts')} < ${b}`
  const q =
    table === 'samples_raw'
      ? sql<Row>`select ${r('series_id')} as sid, ${bucket} as bts, sum(${r('value')}) as s, count(*) as c,
          min(${r('value')}) as mn, max(${r('value')}) as mx
          from samples_raw where ${where} group by ${r('series_id')}, ${bucket}`
      : sql<Row>`select ${r('series_id')} as sid, ${bucket} as bts, sum(${r('avg')} * ${r('count')}) as s,
          sum(${r('count')}) as c, min(${r('min')}) as mn, max(${r('max')}) as mx
          from ${sql.table(table)} where ${where} group by ${r('series_id')}, ${bucket}`
  return (await q.execute(conn.db)).rows
}

interface Row {
  sid: number
  bts: number
  s: number | string
  c: number | string
  mn: number
  mx: number
}

/**
 * Values are rounded to 12 significant digits: byte counts stay exact up to a terabyte, and the last-bit
 * differences between dialects' averages disappear.
 */
const round = (v: number) => (Number.isFinite(v) ? Number(v.toPrecision(12)) : null)
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// ---------------------------------------------------------------------------------------------- events

export interface EventRow {
  id: number
  ts: number
  kind: string
  data: unknown
}

export interface EventsResponse {
  range: RangeName
  from: number
  to: number
  /** Newest first, at most `limit` (default 500). */
  events: EventRow[]
}

export async function queryEvents(
  conn: Connection,
  source: Source,
  range: RangeName,
  now: number,
  limit = 500,
  /** Only these kinds (run, unit, container...); all when left out. */
  kinds?: string[],
): Promise<EventsResponse> {
  const from = now - RANGES[range].seconds
  let q = conn.db
    .selectFrom('events')
    .select(['id', 'ts', 'kind', 'data'])
    .where('source_kind', '=', source.kind)
    .where('source_id', '=', source.id)
    .where('ts', '>=', from)
  if (kinds?.length) q = q.where('kind', 'in', kinds)
  const rows = await q
    .orderBy('ts', 'desc')
    .orderBy('id', 'desc')
    .limit(limit)
    .execute()
  return {
    range,
    from,
    to: now,
    events: rows.map((r) => ({ id: Number(r.id), ts: Number(r.ts), kind: r.kind, data: parseJson(r.data) })),
  }
}

function parseJson(text: string | null): unknown {
  if (text == null) return null
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}
