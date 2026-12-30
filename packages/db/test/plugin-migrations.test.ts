import type { Kysely } from 'kysely'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { connect, dropPortalgooTables, migratePlugins, migrateToLatest, pendingMigrations, type Connection } from '../src'

const URL = process.env.TEST_DATABASE_URL ?? 'file::memory:'
let conn: Connection
const TABLE = 'plugin_test_pack_notes'
const drop = async () => {
  await conn.db.schema.dropTable(TABLE).ifExists().execute()
  await conn.db.schema.dropTable('plugin_other_things').ifExists().execute()
  await dropPortalgooTables(conn)
}

beforeAll(async () => {
  conn = connect(URL)
  await drop()
  await migrateToLatest(conn)
})
afterAll(async () => {
  await drop()
  await conn.destroy()
})

const notes = {
  key: 'test-pack/0001_notes',
  up: async (db: unknown) => {
    await (db as Kysely<unknown>).schema
      .createTable(TABLE)
      .addColumn('id', 'varchar(255)', (c) => c.primaryKey())
      .addColumn('body', 'text')
      .execute()
  },
}
const other = {
  key: 'other/0001_things',
  up: async (db: unknown) => {
    await (db as Kysely<unknown>).schema.createTable('plugin_other_things').addColumn('id', 'integer').execute()
  },
}

describe(`plugin migrations (${URL.split(':')[0]})`, () => {
  it('runs once, records "<plugin>/<name>", and does nothing the second time', async () => {
    expect(await migratePlugins(conn, [notes])).toEqual(['test-pack/0001_notes'])
    expect(await migratePlugins(conn, [notes])).toEqual([])
    await (conn.db as unknown as Kysely<Record<string, { id: string; body: string }>>)
      .insertInto(TABLE)
      .values({ id: 'a', body: 'hello' })
      .execute()
  })

  it('takes a plugin turned on later, whatever its name sorts as, without touching core migrations', async () => {
    // "other/..." sorts before "test-pack/...", which an ordered migrator would refuse.
    expect(await migratePlugins(conn, [notes, other])).toEqual(['other/0001_things'])
    expect(await pendingMigrations(conn)).toEqual([])
  })

  it('keeps working when a plugin whose migrations ran is turned off', async () => {
    expect(await migratePlugins(conn, [notes])).toEqual([])
  })

  it('does nothing with no plugin migrations', async () => {
    expect(await migratePlugins(conn, [])).toEqual([])
  })

  it('names the migration that failed', async () => {
    const bad = { key: 'bad/0001_oops', up: async () => Promise.reject(new Error('no such thing')) }
    await expect(migratePlugins(conn, [notes, bad])).rejects.toThrow(/bad\/0001_oops failed: no such thing/)
  })
})
