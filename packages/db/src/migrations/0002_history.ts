import { PostgresAdapter, sql, type ColumnDefinitionBuilder, type Kysely } from 'kysely'

/**
 * Metrics history, host snapshots and agent tokens (SPEC.md "Metrics history", "Tokens").
 *
 * Dialect-neutral like 0001: keys varchar(255), times bigint epoch seconds, values double precision, JSON as text.
 * On Postgres `samples_raw` is created UNLOGGED (the default of `history.postgresUnloggedRaw`); the worker switches
 * it with `syncRawTableLogging` when the setting says otherwise.
 */
export async function up(db: Kysely<any>): Promise<void> {
  const pg = await isPostgres(db)

  await db.schema
    .createTable('series')
    .addColumn('id', 'integer', autoId(pg))
    .addColumn('source_kind', 'varchar(16)', (c) => c.notNull())
    .addColumn('source_id', 'varchar(255)', (c) => c.notNull())
    .addColumn('key', 'varchar(255)', (c) => c.notNull())
    .addColumn('unit', 'varchar(32)')
    .addColumn('created_at', 'bigint', (c) => c.notNull())
    .addColumn('last_seen', 'bigint', (c) => c.notNull())
    .addUniqueConstraint('series_source_key', ['source_kind', 'source_id', 'key'])
    .execute()

  let raw = db.schema
    .createTable('samples_raw')
    .addColumn('series_id', 'integer', (c) => c.notNull())
    .addColumn('ts', 'bigint', (c) => c.notNull())
    .addColumn('value', 'double precision', (c) => c.notNull())
    .addPrimaryKeyConstraint('samples_raw_pk', ['series_id', 'ts'])
  if (pg) raw = raw.modifyFront(sql`unlogged`)
  await raw.execute()

  for (const t of ['samples_15m', 'samples_1h'])
    await db.schema
      .createTable(t)
      .addColumn('series_id', 'integer', (c) => c.notNull())
      .addColumn('ts', 'bigint', (c) => c.notNull())
      .addColumn('avg', 'double precision', (c) => c.notNull())
      .addColumn('min', 'double precision', (c) => c.notNull())
      .addColumn('max', 'double precision', (c) => c.notNull())
      .addColumn('count', 'integer', (c) => c.notNull())
      .addPrimaryKeyConstraint(`${t}_pk`, ['series_id', 'ts'])
      .execute()

  await db.schema
    .createTable('events')
    .addColumn('id', 'integer', autoId(pg))
    .addColumn('source_kind', 'varchar(16)', (c) => c.notNull())
    .addColumn('source_id', 'varchar(255)', (c) => c.notNull())
    .addColumn('ts', 'bigint', (c) => c.notNull())
    .addColumn('kind', 'varchar(64)', (c) => c.notNull())
    .addColumn('data', 'text')
    .execute()
  await db.schema.createIndex('events_source_ts').on('events').columns(['source_id', 'ts']).execute()
  await db.schema.createIndex('events_ts').on('events').column('ts').execute()

  await db.schema
    .createTable('host_snapshots')
    .addColumn('host_id', 'varchar(255)', (c) => c.primaryKey())
    .addColumn('ts', 'bigint', (c) => c.notNull())
    .addColumn('received_at', 'bigint')
    .addColumn('sleeping_at', 'bigint')
    .addColumn('data', 'text', (c) => c.notNull())
    .execute()

  await db.schema
    .createTable('agent_tokens')
    .addColumn('id', 'varchar(32)', (c) => c.primaryKey())
    .addColumn('host_id', 'varchar(255)', (c) => c.notNull())
    .addColumn('token_hash', 'varchar(64)', (c) => c.notNull().unique())
    .addColumn('hint', 'varchar(32)', (c) => c.notNull())
    .addColumn('created_at', 'bigint', (c) => c.notNull())
    .addColumn('created_by', 'varchar(255)')
    .addColumn('last_used_at', 'bigint')
    .addColumn('revoked_at', 'bigint')
    .execute()
  await db.schema.createIndex('agent_tokens_host').on('agent_tokens').column('host_id').execute()
}

export async function down(db: Kysely<any>): Promise<void> {
  for (const t of ['agent_tokens', 'host_snapshots', 'events', 'samples_1h', 'samples_15m', 'samples_raw', 'series'])
    await db.schema.dropTable(t).execute()
}

async function isPostgres(db: Kysely<any>): Promise<boolean> {
  return db.getExecutor().adapter instanceof PostgresAdapter
}

/** An integer id the database assigns: identity on Postgres, AUTO_INCREMENT on MySQL, AUTOINCREMENT on SQLite. */
const autoId = (pg: boolean) => (c: ColumnDefinitionBuilder) =>
  pg ? c.primaryKey().generatedByDefaultAsIdentity() : c.primaryKey().autoIncrement().notNull()
