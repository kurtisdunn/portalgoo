import { sql } from 'kysely'
import type { Connection } from '../connect'

/** The tables that hold history, in the order Settings > History lists them. */
export const HISTORY_STAT_TABLES = ['samples_raw', 'samples_15m', 'samples_1h', 'events'] as const
export type HistoryStatTable = (typeof HISTORY_STAT_TABLES)[number]

export interface HistoryTableStats {
  table: HistoryStatTable
  rows: number
  /** Epoch seconds of the oldest and newest row; null when empty. */
  oldest: number | null
  newest: number | null
  /** Table plus its indexes on disk; null where the database can't say. */
  bytes: number | null
}

export interface HistoryStats {
  tables: HistoryTableStats[]
  /** Series by source: machines (host), integration instances (instance), plugin collectors. */
  series: Record<string, number>
  /** The whole database on disk; null where the database can't say. */
  databaseBytes: number | null
}

const num = (v: unknown): number | null => (v == null ? null : Number(v))

async function tableBytes(conn: Connection, table: string): Promise<number | null> {
  try {
    if (conn.dialect === 'postgres') {
      const r = await sql<{ b: string }>`select pg_total_relation_size(${table}::regclass) as b`.execute(conn.db)
      return num(r.rows[0]?.b)
    }
    if (conn.dialect === 'mysql') {
      const r = await sql<{ b: string }>`select data_length + index_length as b from information_schema.tables
        where table_schema = database() and table_name = ${table}`.execute(conn.db)
      return num(r.rows[0]?.b)
    }
    // SQLite: the dbstat table, where the build has it (better-sqlite3's does).
    const r = await sql<{ b: number }>`select sum(pgsize) as b from dbstat where name = ${table}
      or name in (select name from sqlite_master where type = 'index' and tbl_name = ${table})`.execute(conn.db)
    return num(r.rows[0]?.b)
  } catch {
    return null
  }
}

async function databaseBytes(conn: Connection): Promise<number | null> {
  try {
    if (conn.dialect === 'postgres') {
      const r = await sql<{ b: string }>`select pg_database_size(current_database()) as b`.execute(conn.db)
      return num(r.rows[0]?.b)
    }
    if (conn.dialect === 'mysql') {
      const r = await sql<{ b: string }>`select sum(data_length + index_length) as b from information_schema.tables
        where table_schema = database()`.execute(conn.db)
      return num(r.rows[0]?.b)
    }
    const c = await sql<{ page_count: number }>`pragma page_count`.execute(conn.db)
    const s = await sql<{ page_size: number }>`pragma page_size`.execute(conn.db)
    return Number(c.rows[0]?.page_count ?? 0) * Number(s.rows[0]?.page_size ?? 0)
  } catch {
    return null
  }
}

/**
 * How much history there is (SPEC.md "Settings > History"): rows, age and size per table, series by source, and the
 * database's size. Counts are exact; on big Postgres tables they take a moment, which is fine for a settings page.
 */
export async function historyStats(conn: Connection): Promise<HistoryStats> {
  const tables: HistoryTableStats[] = []
  for (const table of HISTORY_STAT_TABLES) {
    const r = await conn.db
      .selectFrom(table)
      .select((eb) => [eb.fn.countAll<number>().as('rows'), eb.fn.min('ts').as('oldest'), eb.fn.max('ts').as('newest')])
      .executeTakeFirst()
    tables.push({
      table,
      rows: Number(r?.rows ?? 0),
      oldest: num(r?.oldest),
      newest: num(r?.newest),
      bytes: await tableBytes(conn, table),
    })
  }
  const series: Record<string, number> = {}
  for (const r of await conn.db
    .selectFrom('series')
    .select((eb) => ['source_kind', eb.fn.countAll<number>().as('n')])
    .groupBy('source_kind')
    .execute())
    series[r.source_kind] = Number(r.n)
  return { tables, series, databaseBytes: await databaseBytes(conn) }
}
