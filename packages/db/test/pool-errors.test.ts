import { sql } from 'kysely'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { connect, type Connection } from '../src'

// A database server ending an idle pooled connection (a restart, or an admin) must not crash the process; the pool
// opens a new connection on the next query. SQLite has no server, so this runs on Postgres and MySQL only.
const URL = process.env.TEST_DATABASE_URL ?? 'file::memory:'
const server = !URL.startsWith('file:')

describe.skipIf(!server)(`idle connections ended by the server (${URL.split(':')[0]})`, () => {
  let conn: Connection
  let admin: Connection
  const poolErrors: Error[] = []

  beforeAll(() => {
    conn = connect(URL, { onPoolError: (e) => poolErrors.push(e) })
    admin = connect(URL)
  })
  afterAll(async () => {
    await conn.destroy()
    await admin.destroy()
  })

  /** Opens several pooled connections at once and returns their server-side session ids. */
  async function poolSessions(): Promise<number[]> {
    const one = () =>
      conn.dialect === 'postgres'
        ? sql<{ id: number }>`select pg_backend_pid() as id, pg_sleep(0.2)`.execute(conn.db)
        : sql<{ id: number }>`select connection_id() as id, sleep(0.2)`.execute(conn.db)
    const rows = await Promise.all(Array.from({ length: 4 }, one))
    return [...new Set(rows.map((r) => Number(r.rows[0]!.id)))]
  }

  /** Ends those sessions from another connection, as a database restart would. */
  async function endSessions(ids: number[]) {
    for (const id of ids)
      if (conn.dialect === 'postgres') await sql`select pg_terminate_backend(${id})`.execute(admin.db)
      else await sql`kill ${sql.raw(String(id))}`.execute(admin.db)
  }

  it('keeps working after its idle connections are ended', async () => {
    const ids = await poolSessions()
    expect(ids.length).toBeGreaterThan(1)
    await endSessions(ids)
    // Give the closed sockets time to reach the pool.
    await new Promise((r) => setTimeout(r, 300))
    expect(poolErrors.length).toBeGreaterThan(0)
    const r = await sql<{ v: number }>`select 1 as v`.execute(conn.db)
    expect(Number(r.rows[0]!.v)).toBe(1)
  })
})
