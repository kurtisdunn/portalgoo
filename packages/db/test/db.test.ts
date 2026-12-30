import { secrets } from '@portalgoo/core'
import { sql } from 'kysely'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  acquireLease,
  clearLayoutOverrides,
  connect,
  dropPortalgooTables,
  getLayoutOverrides,
  getState,
  migrateDown,
  migrateToLatest,
  pendingMigrations,
  releaseLease,
  rotateSecretKey,
  SecretStore,
  setLayoutOverride,
  setState,
  upsert,
  waitForMigrations,
  type Connection,
} from '../src'

const URL = process.env.TEST_DATABASE_URL ?? 'file::memory:'
let conn: Connection

async function dropAll(c: Connection) {
  await dropPortalgooTables(c)
}

beforeAll(async () => {
  conn = connect(URL)
  await dropAll(conn)
  await migrateToLatest(conn)
})
afterAll(async () => {
  await dropAll(conn)
  await conn.destroy()
})

describe(`database (${URL.split(':')[0]})`, () => {
  it('has migrated everything', async () => {
    expect(await pendingMigrations(conn)).toEqual([])
    await waitForMigrations(conn, { timeoutMs: 1000 })
  })

  it('migrates down and up again', async () => {
    expect(await migrateDown(conn)).toBe('0002_history')
    expect(await migrateDown(conn)).toBe('0001_foundations')
    expect(await pendingMigrations(conn)).toEqual(['0001_foundations', '0002_history'])
    expect(await migrateToLatest(conn)).toEqual(['0001_foundations', '0002_history'])
  })

  it('two processes migrating at once both succeed', async () => {
    await migrateDown(conn)
    const other = connect(URL === 'file::memory:' ? URL : URL)
    try {
      if (URL === 'file::memory:') return // a second in-memory SQLite is a different database
      const results = await Promise.all([migrateToLatest(conn), migrateToLatest(other)])
      expect(results.flat()).toEqual(['0002_history'])
    } finally {
      await other.destroy()
      await migrateToLatest(conn)
    }
  })

  it('upserts', async () => {
    await upsert(conn, 'jobs_state', { name: 'x', value: '1', updated_at: 1 }, ['name'], ['value', 'updated_at'])
    await upsert(conn, 'jobs_state', { name: 'x', value: '2', updated_at: 2 }, ['name'], ['value', 'updated_at'])
    const rows = await conn.db.selectFrom('jobs_state').selectAll().where('name', '=', 'x').execute()
    expect(rows).toEqual([{ name: 'x', value: '2', updated_at: 2 }])
  })

  it('stores big epoch values as numbers', async () => {
    await setState(conn, 'big', 'v')
    const row = await conn.db
      .selectFrom('jobs_state')
      .select('updated_at')
      .where('name', '=', 'big')
      .executeTakeFirstOrThrow()
    expect(typeof row.updated_at).toBe('number')
    expect(row.updated_at).toBeGreaterThan(1_700_000_000)
    expect(await getState(conn, 'big')).toBe('v')
    expect(await getState(conn, 'missing')).toBeNull()
  })

  it('hands out a lease to one holder at a time', async () => {
    expect(await acquireLease(conn, 'worker', 'a', 60)).toBe(true)
    expect(await acquireLease(conn, 'worker', 'b', 60)).toBe(false)
    expect(await acquireLease(conn, 'worker', 'a', 60)).toBe(true) // renew
    await conn.db.updateTable('jobs_lease').set({ expires_at: 1 }).where('name', '=', 'worker').execute()
    expect(await acquireLease(conn, 'worker', 'b', 60)).toBe(true) // expired: taken over
    await releaseLease(conn, 'worker', 'b')
    expect(await acquireLease(conn, 'worker', 'a', 60)).toBe(true)
    const races = await Promise.all(['p', 'q', 'r'].map((h) => acquireLease(conn, 'race', h, 60)))
    expect(races.filter(Boolean)).toHaveLength(1)
  })

  it('stores secrets encrypted, env first, and rotates the key', async () => {
    const key = secrets.parseKey(secrets.generateKey())
    const store = new SecretStore(conn, key, { PORTALGOO_SECRET_FROM_ENV: 'env-value', PORTALGOO_SECRET_KEY: 'ignored' })
    await store.set('sonarr_api_key', 'abc')
    await store.set('sonarr_api_key', 'def')
    await store.set('from_env', 'db-value')
    expect(await store.get('sonarr_api_key')).toBe('def')
    expect(await store.get('from_env')).toBe('env-value')
    expect(await store.get('nope')).toBeNull()
    expect(await store.get('key')).toBeNull() // never PORTALGOO_SECRET_KEY, the master key
    const raw = await conn.db
      .selectFrom('secrets')
      .selectAll()
      .where('name', '=', 'sonarr_api_key')
      .executeTakeFirstOrThrow()
    expect(raw.ciphertext).not.toContain('def')
    expect((await store.list()).map((s) => [s.name, s.source])).toEqual([
      ['from_env', 'environment'],
      ['sonarr_api_key', 'database'],
    ])
    await expect(store.set('Bad-Name', 'x')).rejects.toThrow()

    const newKey = secrets.parseKey(secrets.generateKey())
    await expect(rotateSecretKey(conn, newKey, key)).rejects.toThrow() // wrong old key: nothing changes
    expect(await store.get('sonarr_api_key')).toBe('def')
    expect(await rotateSecretKey(conn, key, newKey)).toBe(2)
    expect(await new SecretStore(conn, newKey, {}).get('sonarr_api_key')).toBe('def')
    await expect(new SecretStore(conn, key, {}).get('sonarr_api_key')).rejects.toThrow()
    expect(await store.delete('sonarr_api_key')).toBe(true)
  })

  it('keeps layout overrides', async () => {
    await setLayoutOverride(conn, 'group:Media', { order: 2 })
    await setLayoutOverride(conn, 'group:Media', { order: 3, collapsed: true })
    expect(await getLayoutOverrides(conn)).toEqual({ 'group:Media': { order: 3, collapsed: true } })
    await clearLayoutOverrides(conn)
    expect(await getLayoutOverrides(conn)).toEqual({})
  })

  it('runs raw SQL on the right dialect', async () => {
    const r = await sql<{ one: number }>`select 1 as one`.execute(conn.db)
    expect(Number(r.rows[0]!.one)).toBe(1)
  })
})
