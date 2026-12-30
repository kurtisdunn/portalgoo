import type { Insertable, Kysely } from 'kysely'
import type { Connection } from './connect'
import type { DB } from './types'

export const nowSeconds = () => Math.floor(Date.now() / 1000)

/**
 * Insert or update, the same on all three dialects: ON CONFLICT on SQLite and Postgres, ON DUPLICATE KEY UPDATE on
 * MySQL. `keys` must be the table's primary key or a unique index.
 */
export async function upsert<T extends keyof DB & string>(
  conn: Pick<Connection, 'dialect'> & { db: Kysely<DB> },
  table: T,
  values: Insertable<DB[T]>,
  keys: (keyof DB[T] & string)[],
  update: (keyof DB[T] & string)[],
): Promise<void> {
  const db = conn.db as unknown as Kysely<any>
  const set: any = Object.fromEntries(update.map((c) => [c, (values as Record<string, unknown>)[c]]))
  if (conn.dialect === 'mysql') await db.insertInto(table).values(values).onDuplicateKeyUpdate(set).execute()
  else
    await db
      .insertInto(table)
      .values(values)
      .onConflict((oc) => oc.columns(keys).doUpdateSet(set))
      .execute()
}

/**
 * Inserts rows, skipping any that hit `conflict` (the primary key or a unique index): ON CONFLICT DO NOTHING on
 * SQLite and Postgres, INSERT IGNORE on MySQL. Rows go in multi-row statements, chunked so no statement passes
 * about 30,000 bound parameters (well inside every dialect's limit).
 */
export async function insertIgnore<T extends keyof DB & string>(
  conn: Pick<Connection, 'dialect'> & { db: Kysely<DB> },
  table: T,
  rows: Insertable<DB[T]>[],
  conflict: (keyof DB[T] & string)[],
): Promise<void> {
  if (!rows.length) return
  const db = conn.db as unknown as Kysely<any>
  const per = Math.max(1, Math.floor(30_000 / Object.keys(rows[0] as object).length))
  for (const part of chunks(rows, per)) {
    const q = db.insertInto(table).values(part)
    if (conn.dialect === 'mysql') await q.ignore().execute()
    else await q.onConflict((oc) => oc.columns(conflict).doNothing()).execute()
  }
}

/** Splits a list into pieces of at most `size`. */
export function chunks<T>(list: readonly T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}
