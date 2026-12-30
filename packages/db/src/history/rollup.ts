import { sql } from 'kysely'
import type { Connection } from '../connect'
import { chunks } from '../helpers'
import { getState, setState } from '../jobs'

/**
 * Rollups and retention (SPEC.md "Rollup and retention"). Watermarks live in `jobs_state`, so a restart carries on
 * where it stopped, and every write is an upsert computed from the source table, so a rerun gives the same rows.
 */

export const BUCKET_15M = 900
export const BUCKET_1H = 3600
/** A bucket is rolled once its last minute had time to arrive. */
export const SETTLE_SECONDS = 120
/**
 * Agents buffer up to 60 minutes while Portalgoo is away, so each run rolls the last 75 minutes again: a late batch
 * lands in a bucket that is recomputed from the raw rows.
 */
export const LOOKBACK_SECONDS = 75 * 60
/** Longest stretch one statement covers, so a first run over a long backlog stays in steady pieces. */
const MAX_SPAN = 86_400

export const WATERMARK_15M = 'history.rollup.15m'
export const WATERMARK_1H = 'history.rollup.1h'
/** The oldest sample written behind the lookback since the last rollup (late agent batches, collectors). */
export const LATE_MARK = 'history.rollup.late'

/**
 * Notes samples older than the rollup's lookback so the next rollup reaches back to them. Writes only when `ts` is
 * that old, so normal minutes cost nothing. Each late 15-minute bucket gets its own row
 * (`history.rollup.late.<bucket>`), written with an upsert: concurrent writers can't overwrite each other's marks,
 * and the rollup deletes exactly the marks it read, so one written while it runs survives to the next run.
 */
export async function markLate(conn: Pick<Connection, 'db' | 'dialect'>, ts: number, now: number): Promise<void> {
  if (ts >= now - LOOKBACK_SECONDS + BUCKET_15M) return
  await setState(conn as Connection, `${LATE_MARK}.${floorTo(ts, BUCKET_15M)}`, String(ts))
}

/** The late marks waiting for the rollup: their row names and the oldest sample time among them. */
export async function lateMarks(conn: Connection): Promise<{ names: string[]; oldest: number | null }> {
  const rows = await conn.db
    .selectFrom('jobs_state')
    .select(['name', 'value'])
    .where((eb) => eb.or([eb('name', '=', LATE_MARK), eb('name', 'like', `${LATE_MARK}.%`)]))
    .execute()
  const times = rows.map((r) => Number(r.value)).filter(Number.isFinite)
  return { names: rows.map((r) => r.name), oldest: times.length ? Math.min(...times) : null }
}

const floorTo = (t: number, step: number) => t - (((t % step) + step) % step)

export interface RollupResult {
  /** Rows written (inserted or updated) in samples_15m and samples_1h. */
  rows15m: number
  rows1h: number
  /** Watermarks after the run: everything before them is rolled. */
  through15m: number | null
  through1h: number | null
}

export async function rollup(conn: Connection, now: number): Promise<RollupResult> {
  const result: RollupResult = { rows15m: 0, rows1h: 0, through15m: null, through1h: null }

  // 15m from raw
  const end15 = floorTo(now - SETTLE_SECONDS, BUCKET_15M)
  const wm15 = await watermark(conn, WATERMARK_15M)
  const marks = await lateMarks(conn)
  const late = marks.oldest
  let start15: number | null = wm15 == null ? await oldest(conn, 'samples_raw') : wm15 - LOOKBACK_SECONDS
  if (start15 != null && late != null && Number.isFinite(late)) start15 = Math.min(start15, late)
  if (start15 != null) {
    start15 = floorTo(start15, BUCKET_15M)
    for (let a = start15; a < end15; a += MAX_SPAN)
      result.rows15m += await rollInto(conn, 'samples_raw', 'samples_15m', BUCKET_15M, a, Math.min(a + MAX_SPAN, end15))
  }
  await setState(conn, WATERMARK_15M, String(end15))
  // Only the marks read above: one written while this run rolled stays for the next run.
  if (marks.names.length) await conn.db.deleteFrom('jobs_state').where('name', 'in', marks.names).execute()
  result.through15m = end15

  // 1h from 15m: every hour touched by this run, plus anything since the last 1h watermark
  const end1h = floorTo(end15, BUCKET_1H)
  const wm1h = await watermark(conn, WATERMARK_1H)
  const candidates = [wm1h, start15 == null ? null : floorTo(start15, BUCKET_1H)].filter((v): v is number => v != null)
  let start1h = candidates.length ? Math.min(...candidates) : await oldest(conn, 'samples_15m')
  if (start1h != null) {
    start1h = floorTo(start1h, BUCKET_1H)
    for (let a = start1h; a < end1h; a += MAX_SPAN)
      result.rows1h += await rollInto(conn, 'samples_15m', 'samples_1h', BUCKET_1H, a, Math.min(a + MAX_SPAN, end1h))
  }
  await setState(conn, WATERMARK_1H, String(end1h))
  result.through1h = end1h
  return result
}

/**
 * One INSERT ... SELECT ... GROUP BY with an upsert. From raw: plain avg/min/max/count. From 15m: averages
 * weighted by count. MySQL needs the select in a derived table to refer to it in ON DUPLICATE KEY UPDATE.
 */
async function rollInto(
  conn: Connection,
  from: 'samples_raw' | 'samples_15m',
  into: 'samples_15m' | 'samples_1h',
  step: number,
  a: number,
  b: number,
): Promise<number> {
  if (a >= b) return 0
  const r = sql.ref
  const bucket = sql`${r('ts')} - (${r('ts')} % ${sql.lit(step)})`
  const select =
    from === 'samples_raw'
      ? sql`select ${r('series_id')} as sid, ${bucket} as bts, avg(${r('value')}) as a, min(${r('value')}) as mn,
          max(${r('value')}) as mx, count(*) as c
          from ${sql.table(from)} where ${r('ts')} >= ${a} and ${r('ts')} < ${b}
          group by ${r('series_id')}, ${bucket}`
      : sql`select ${r('series_id')} as sid, ${bucket} as bts,
          sum(${r('avg')} * ${r('count')}) / sum(${r('count')}) as a, min(${r('min')}) as mn,
          max(${r('max')}) as mx, sum(${r('count')}) as c
          from ${sql.table(from)} where ${r('ts')} >= ${a} and ${r('ts')} < ${b}
          group by ${r('series_id')}, ${bucket}`
  const cols = sql`(${r('series_id')}, ${r('ts')}, ${r('avg')}, ${r('min')}, ${r('max')}, ${r('count')})`
  const q =
    conn.dialect === 'mysql'
      ? sql`insert into ${sql.table(into)} ${cols} select * from (${select}) as dt
          on duplicate key update ${r('avg')} = dt.a, ${r('min')} = dt.mn, ${r('max')} = dt.mx, ${r('count')} = dt.c`
      : sql`insert into ${sql.table(into)} ${cols} select * from (${select}) as dt where true
          on conflict (${r('series_id')}, ${r('ts')}) do update set ${r('avg')} = excluded.${r('avg')},
          ${r('min')} = excluded.${r('min')}, ${r('max')} = excluded.${r('max')}, ${r('count')} = excluded.${r('count')}`
  // Affected-row counts differ by dialect (MySQL counts an updated row twice), so count the groups instead.
  const counted = await sql<{ n: number | string }>`select count(*) as n from (${select}) as g`.execute(conn.db)
  await q.execute(conn.db)
  return Number(counted.rows[0]?.n ?? 0)
}

async function watermark(conn: Connection, name: string): Promise<number | null> {
  const v = await getState(conn, name)
  return v == null || !Number.isFinite(Number(v)) ? null : Number(v)
}

async function oldest(conn: Connection, table: 'samples_raw' | 'samples_15m' | 'samples_1h'): Promise<number | null> {
  const row = await conn.db
    .selectFrom(table)
    .select((eb) => eb.fn.min('ts').as('t'))
    .executeTakeFirst()
  return row?.t == null ? null : Number(row.t)
}

// ---------------------------------------------------------------------------------------------- prune

export interface Retention {
  raw: number
  medium: number
  long: number
  events?: number
}

export interface PruneResult {
  raw: number
  medium: number
  long: number
  events: number
}

/** About this many rows per delete, so a prune never holds a long lock. */
export const PRUNE_CHUNK = 5000
const SERIES_PER_DELETE = 50

/**
 * Deletes history older than each table's retention, in chunks of about 5,000 rows. Deletes walk the primary key
 * (series id, then time) for a group of series and a slice of time, which every dialect can do from the index.
 */
export async function prune(conn: Connection, now: number, keep: Retention): Promise<PruneResult> {
  const ids = (await conn.db.selectFrom('series').select('id').orderBy('id').execute()).map((r) => Number(r.id))
  return {
    raw: await pruneTable(conn, 'samples_raw', ids, now - keep.raw, 60),
    medium: await pruneTable(conn, 'samples_15m', ids, now - keep.medium, BUCKET_15M),
    long: await pruneTable(conn, 'samples_1h', ids, now - keep.long, BUCKET_1H),
    events: await pruneEvents(conn, now - (keep.events ?? 365 * 86_400)),
  }
}

async function pruneTable(
  conn: Connection,
  table: 'samples_raw' | 'samples_15m' | 'samples_1h',
  ids: number[],
  cutoff: number,
  step: number,
): Promise<number> {
  const mark = `history.prune.${table}`
  const from = (await watermark(conn, mark)) ?? (await oldest(conn, table))
  let deleted = 0
  if (from != null && from < cutoff) {
    const slice = Math.floor(PRUNE_CHUNK / SERIES_PER_DELETE) * step
    for (const group of chunks(ids, SERIES_PER_DELETE))
      for (let b = Math.min(floorTo(from, step) + slice, cutoff); ; b = Math.min(b + slice, cutoff)) {
        const r = await conn.db.deleteFrom(table).where('series_id', 'in', group).where('ts', '<', b).executeTakeFirst()
        deleted += Number(r.numDeletedRows)
        if (b >= cutoff) break
      }
  }
  await setState(conn, mark, String(cutoff))
  return deleted
}

async function pruneEvents(conn: Connection, cutoff: number): Promise<number> {
  let deleted = 0
  for (;;) {
    const ids = (
      await conn.db.selectFrom('events').select('id').where('ts', '<', cutoff).limit(PRUNE_CHUNK).execute()
    ).map((r) => Number(r.id))
    if (!ids.length) break
    for (const part of chunks(ids, 1000)) {
      const r = await conn.db.deleteFrom('events').where('id', 'in', part).executeTakeFirst()
      deleted += Number(r.numDeletedRows)
    }
    if (ids.length < PRUNE_CHUNK) break
  }
  return deleted
}

// ---------------------------------------------------------------------------------------------- unlogged raw

/**
 * Postgres only: makes `samples_raw` UNLOGGED or LOGGED to match `history.postgresUnloggedRaw`. Returns true when it
 * changed something (the table is rewritten, so this runs only on a real difference). No-op on other dialects.
 */
export async function syncRawTableLogging(conn: Connection, unlogged: boolean): Promise<boolean> {
  if (conn.dialect !== 'postgres') return false
  const r = await sql<{ p: string }>`select c.relpersistence as p from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where c.relname = 'samples_raw' and n.nspname = current_schema()`.execute(conn.db)
  const current = r.rows[0]?.p
  if (!current || (current === 'u') === unlogged) return false
  await sql`alter table samples_raw set ${sql.raw(unlogged ? 'unlogged' : 'logged')}`.execute(conn.db)
  return true
}
