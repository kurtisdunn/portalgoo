import type { Connection } from '../connect'
import { chunks, insertIgnore } from '../helpers'
import type { SourceKind } from '../types'
import { markLate } from './rollup'
import { unitForKey } from './units'

export interface Source {
  kind: SourceKind
  id: string
}

interface Cached {
  id: number
  lastSeen: number
}

/** `last_seen` on a series is refreshed at most once a day, so ingest doesn't write a row per metric. */
const LAST_SEEN_EVERY = 86_400

/**
 * Key-to-id lookups for the narrow history tables, cached per process. A batch with known keys costs no reads;
 * new keys cost one select, one multi-row insert and one select.
 */
export class SeriesIds {
  private readonly cache = new Map<string, Map<string, Cached>>()

  async resolve(conn: Connection, source: Source, keys: readonly string[], now: number): Promise<Map<string, number>> {
    const sk = `${source.kind}:${source.id}`
    let known = this.cache.get(sk)
    if (!known) this.cache.set(sk, (known = new Map()))
    const missing = keys.filter((k) => !known.has(k))
    if (missing.length) {
      await this.load(conn, source, missing, known)
      const stillMissing = missing.filter((k) => !known.has(k))
      if (stillMissing.length) {
        await insertIgnore(
          conn,
          'series',
          stillMissing.map((key) => ({
            source_kind: source.kind,
            source_id: source.id,
            key,
            unit: unitForKey(key),
            created_at: now,
            last_seen: now,
          })),
          ['source_kind', 'source_id', 'key'],
        )
        await this.load(conn, source, stillMissing, known)
      }
    }
    const stale: number[] = []
    const out = new Map<string, number>()
    for (const k of keys) {
      const c = known.get(k)
      if (!c) continue
      out.set(k, c.id)
      if (now - c.lastSeen >= LAST_SEEN_EVERY) {
        stale.push(c.id)
        c.lastSeen = now
      }
    }
    for (const part of chunks(stale, 500))
      await conn.db.updateTable('series').set({ last_seen: now }).where('id', 'in', part).execute()
    return out
  }

  /** Drops the cache (tests, or after series are deleted). */
  clear() {
    this.cache.clear()
  }

  private async load(conn: Connection, source: Source, keys: string[], into: Map<string, Cached>) {
    for (const part of chunks(keys, 500)) {
      const rows = await conn.db
        .selectFrom('series')
        .select(['id', 'key', 'last_seen'])
        .where('source_kind', '=', source.kind)
        .where('source_id', '=', source.id)
        .where('key', 'in', part)
        .execute()
      for (const r of rows) into.set(r.key, { id: Number(r.id), lastSeen: Number(r.last_seen) })
    }
  }
}

/** One per process: the web process (ingest) and the worker (collectors, ping) each keep their own. */
export const seriesIds = new SeriesIds()

/**
 * Writes one batch of numeric samples for a source: one multi-row insert, duplicates (same series and minute)
 * ignored. `ts` is rounded down to the minute. Returns how many rows were offered.
 */
export async function writeSamples(
  conn: Connection,
  source: Source,
  metrics: Record<string, number>,
  ts: number,
  now = Math.floor(Date.now() / 1000),
): Promise<number> {
  return writeSampleBatches(conn, source, [{ ts, metrics }], now)
}

export async function writeSampleBatches(
  conn: Connection,
  source: Source,
  batches: { ts: number; metrics: Record<string, number> }[],
  now = Math.floor(Date.now() / 1000),
): Promise<number> {
  const keys = new Set<string>()
  for (const b of batches) for (const [k, v] of Object.entries(b.metrics)) if (Number.isFinite(v)) keys.add(k)
  if (!keys.size) return 0
  const ids = await seriesIds.resolve(conn, source, [...keys], now)
  const rows: { series_id: number; ts: number; value: number }[] = []
  for (const b of batches) {
    const ts = b.ts - (b.ts % 60)
    for (const [k, v] of Object.entries(b.metrics)) {
      const id = ids.get(k)
      if (id !== undefined && Number.isFinite(v)) rows.push({ series_id: id, ts, value: v })
    }
  }
  await insertIgnore(conn, 'samples_raw', rows, ['series_id', 'ts'])
  if (rows.length) await markLate(conn, Math.min(...batches.map((b) => b.ts)), now)
  return rows.length
}

/**
 * Samples for several sources in one multi-row insert (a worker cycle: integration history, plugin collectors).
 * Returns how many rows were offered.
 */
export async function writeSamplesMany(
  conn: Connection,
  entries: { source: Source; ts: number; metrics: Record<string, number> }[],
  now = Math.floor(Date.now() / 1000),
): Promise<number> {
  const rows: { series_id: number; ts: number; value: number }[] = []
  const bySource = new Map<string, { source: Source; batches: { ts: number; metrics: Record<string, number> }[] }>()
  for (const e of entries) {
    const k = `${e.source.kind}:${e.source.id}`
    let g = bySource.get(k)
    if (!g) bySource.set(k, (g = { source: e.source, batches: [] }))
    g.batches.push({ ts: e.ts, metrics: e.metrics })
  }
  for (const { source, batches } of bySource.values()) {
    const keys = new Set<string>()
    for (const b of batches) for (const [k, v] of Object.entries(b.metrics)) if (Number.isFinite(v)) keys.add(k)
    if (!keys.size) continue
    const ids = await seriesIds.resolve(conn, source, [...keys], now)
    for (const b of batches) {
      const ts = b.ts - (b.ts % 60)
      for (const [k, v] of Object.entries(b.metrics)) {
        const id = ids.get(k)
        if (id !== undefined && Number.isFinite(v)) rows.push({ series_id: id, ts, value: v })
      }
    }
  }
  await insertIgnore(conn, 'samples_raw', rows, ['series_id', 'ts'])
  if (rows.length) await markLate(conn, Math.min(...entries.map((e) => e.ts)), now)
  return rows.length
}

/** Events for several sources in one insert. */
export async function writeEventsMany(conn: Connection, entries: { source: Source; event: NewEvent }[]): Promise<void> {
  if (!entries.length) return
  for (const part of chunks(entries, 1000))
    await conn.db
      .insertInto('events')
      .values(
        part.map(({ source, event: e }) => ({
          source_kind: source.kind,
          source_id: source.id,
          ts: e.ts,
          kind: e.kind,
          data: e.data === undefined ? null : JSON.stringify(e.data),
        })),
      )
      .execute()
}

export interface NewEvent {
  ts: number
  kind: string
  data?: unknown
}

/** Writes events for a source in one insert. */
export async function writeEvents(conn: Connection, source: Source, events: NewEvent[]): Promise<void> {
  if (!events.length) return
  for (const part of chunks(events, 1000))
    await conn.db
      .insertInto('events')
      .values(
        part.map((e) => ({
          source_kind: source.kind,
          source_id: source.id,
          ts: e.ts,
          kind: e.kind,
          data: e.data === undefined ? null : JSON.stringify(e.data),
        })),
      )
      .execute()
}
