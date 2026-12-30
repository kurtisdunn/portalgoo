import { Migrator, type Migration, type MigrationProvider, type MigrationResultSet } from 'kysely/migration'
import type { Connection } from './connect'
import * as m0001 from './migrations/0001_foundations'
import * as m0002 from './migrations/0002_history'

/** Migrations are imported, not read from a folder, so they survive bundling into the image. */
const MIGRATIONS: Record<string, Migration> = {
  '0001_foundations': m0001,
  '0002_history': m0002,
}

const provider: MigrationProvider = { getMigrations: async () => MIGRATIONS }

function migrator(conn: Connection) {
  return new Migrator({ db: conn.db, provider })
}

/** Runs pending migrations. Kysely's migrator takes a lock row, so two processes starting at once is safe. */
export async function migrateToLatest(conn: Connection): Promise<string[]> {
  const result: MigrationResultSet = await migrator(conn).migrateToLatest()
  if (result.error) {
    const failed = result.results?.find((r) => r.status === 'Error')
    throw new Error(
      `Database migration ${failed?.migrationName ?? ''} failed: ${String((result.error as Error).message ?? result.error)}`,
    )
  }
  return (result.results ?? []).filter((r) => r.status === 'Success').map((r) => r.migrationName)
}

export async function migrateDown(conn: Connection): Promise<string | null> {
  const result = await migrator(conn).migrateDown()
  if (result.error) throw result.error
  return result.results?.[0]?.migrationName ?? null
}

export async function pendingMigrations(conn: Connection): Promise<string[]> {
  try {
    return (await migrator(conn).getMigrations()).filter((m) => !m.executedAt).map((m) => m.name)
  } catch {
    return Object.keys(MIGRATIONS)
  }
}

/** For the worker: wait until the web process has finished migrating. */
export async function waitForMigrations(
  conn: Connection,
  { timeoutMs = 120_000, intervalMs = 1000 } = {},
): Promise<void> {
  const until = Date.now() + timeoutMs
  for (;;) {
    if ((await pendingMigrations(conn)).length === 0) return
    if (Date.now() > until) throw new Error('Timed out waiting for database migrations.')
    await new Promise((r) => setTimeout(r, intervalMs))
  }
}

// ---------------------------------------------------------------------------------------------- plugins

/** A plugin migration as the loader hands it over: `key` is "<plugin>/<name>". */
export interface PluginMigrationEntry {
  key: string
  up(db: unknown): Promise<void>
  down?(db: unknown): Promise<void>
}

export const PLUGIN_MIGRATION_TABLE = 'plugin_migration'

/** Names already recorded, so a plugin that has since been turned off doesn't read as a corrupted history. */
async function recordedPluginMigrations(conn: Connection): Promise<string[]> {
  try {
    const db = conn.db as unknown as import('kysely').Kysely<Record<string, { name: string }>>
    return (await db.selectFrom(PLUGIN_MIGRATION_TABLE).select('name').execute()).map((r) => r.name)
  } catch {
    return [] // the table doesn't exist yet
  }
}

async function pluginMigrator(conn: Connection, list: PluginMigrationEntry[]) {
  const migrations: Record<string, Migration> = Object.fromEntries(
    list.map((m) => [m.key, { up: (db) => m.up(db), down: m.down ? (db) => m.down!(db) : undefined }]),
  )
  for (const name of await recordedPluginMigrations(conn)) migrations[name] ??= { up: async () => {} } // already run; its plugin is off now
  return new Migrator({
    db: conn.db,
    provider: { getMigrations: async () => migrations },
    // Plugins have their own record, so turning one on later never trips the order of core's migrations, and
    // plugins turned on in any order are fine.
    migrationTableName: PLUGIN_MIGRATION_TABLE,
    migrationLockTableName: `${PLUGIN_MIGRATION_TABLE}_lock`,
    allowUnorderedMigrations: true,
  })
}

/**
 * Runs the pending migrations of the plugins that are on (SPEC.md "Plugins"), after core's. Each is recorded as
 * "<plugin>/<name>"; a plugin turned off keeps its tables and its record. Safe to run from web and worker at once.
 */
export async function migratePlugins(conn: Connection, list: PluginMigrationEntry[]): Promise<string[]> {
  if (!list.length) return []
  const result = await (await pluginMigrator(conn, list)).migrateToLatest()
  if (result.error) {
    const failed = result.results?.find((r) => r.status === 'Error')
    throw new Error(
      `Plugin migration ${failed?.migrationName ?? ''} failed: ${String((result.error as Error).message ?? result.error)}`,
    )
  }
  return (result.results ?? []).filter((r) => r.status === 'Success').map((r) => r.migrationName)
}

/**
 * Every table Portalgoo's migrations create, newest first (drop order), plus Kysely's own. For test teardown:
 * suites that list tables by hand miss the ones later migrations add.
 */
export const PORTALGOO_TABLES = [
  'agent_tokens',
  'host_snapshots',
  'events',
  'samples_1h',
  'samples_15m',
  'samples_raw',
  'series',
  'jobs_state',
  'jobs_lease',
  'layout_overrides',
  'secrets',
  'kysely_migration',
  'kysely_migration_lock',
  'plugin_migration',
  'plugin_migration_lock',
] as const

/** Drops every Portalgoo table (tests only). Better Auth's tables are the caller's. */
export async function dropPortalgooTables(conn: Connection): Promise<void> {
  for (const t of PORTALGOO_TABLES) await conn.db.schema.dropTable(t).ifExists().execute()
}
