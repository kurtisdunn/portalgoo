import type { Connection } from './connect'
import { nowSeconds, upsert } from './helpers'

/**
 * A lease makes sure only one process does a job (one worker per database, SPEC.md Architecture).
 * Returns true if `holder` has the lease now. Safe under races: the insert loses on the primary key, and the
 * take-over is a conditional update.
 */
export async function acquireLease(
  conn: Connection,
  name: string,
  holder: string,
  ttlSeconds: number,
): Promise<boolean> {
  const now = nowSeconds()
  const expires = now + ttlSeconds
  const taken = await conn.db
    .updateTable('jobs_lease')
    .set({ holder, expires_at: expires })
    .where('name', '=', name)
    .where((eb) => eb.or([eb('holder', '=', holder), eb('expires_at', '<', now)]))
    .executeTakeFirst()
  if (Number(taken.numUpdatedRows) > 0) return true
  try {
    await conn.db.insertInto('jobs_lease').values({ name, holder, expires_at: expires }).execute()
    return true
  } catch {
    return false // someone else holds it (the insert hit the primary key)
  }
}

export async function releaseLease(conn: Connection, name: string, holder: string): Promise<void> {
  await conn.db.deleteFrom('jobs_lease').where('name', '=', name).where('holder', '=', holder).execute()
}

export async function getState(conn: Connection, name: string): Promise<string | null> {
  const row = await conn.db.selectFrom('jobs_state').select('value').where('name', '=', name).executeTakeFirst()
  return row?.value ?? null
}

export async function setState(conn: Connection, name: string, value: string): Promise<void> {
  await upsert(conn, 'jobs_state', { name, value, updated_at: nowSeconds() }, ['name'], ['value', 'updated_at'])
}
