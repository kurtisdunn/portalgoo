/**
 * PostgreSQL, read with a monitoring-only login (SPEC.md "v1 integrations"): a role with `pg_monitor`, which can
 * read the statistics views and every database's size without reading any data.
 *
 *   create role portalgoo_monitor login password '...';
 *   grant pg_monitor to portalgoo_monitor;
 *
 * Databases and size leave out the templates and the `postgres` maintenance database.
 * Transactions/s is the rate of commits plus rollbacks between two polls (blank on the first). Replication lag is
 * bytes: on a primary, how far the furthest-behind slot is from the current WAL position; on a standby, WAL received
 * but not yet replayed.
 */
import { defineIntegration, secretOption, type Ctx } from '@portalgoo/core/integration'
import pg from 'pg'
import { z } from 'zod'
import { bounded, dbError, timeoutOption } from '../src/db'
import { rateFrom } from '../src/lib'
import { iconPath } from '../src/icons'

const APP = 'Postgres'

const options = z.object({
  hostname: z.string().min(1).describe('Server name or address'),
  port: z.number().int().min(1).max(65535).default(5432),
  user: z.string().min(1).default('portalgoo_monitor').describe('A role with pg_monitor'),
  password: secretOption('Password for that role').optional(),
  database: z.string().min(1).default('postgres').describe('Database to connect to'),
  ssl: z
    .enum(['disable', 'require', 'verify'])
    .default('disable')
    .describe('disable, require (encrypt, no certificate check) or verify (encrypt and check the certificate)'),
  timeoutSeconds: timeoutOption,
})
type PgCtx = Ctx<typeof options, 'password'>

const SUMMARY = `
select current_setting('server_version') as version,
  pg_is_in_recovery() as standby,
  (select count(*) from pg_stat_activity where backend_type = 'client backend') as connections,
  (select sum(xact_commit + xact_rollback) from pg_stat_database) as xacts,
  (select round(100.0 * sum(blks_hit) / nullif(sum(blks_hit + blks_read), 0), 1) from pg_stat_database) as cache_hit,
  (select count(*) from pg_replication_slots) as slots,
  case when pg_is_in_recovery()
    then pg_wal_lsn_diff(pg_last_wal_receive_lsn(), pg_last_wal_replay_lsn())
    else (select max(pg_wal_lsn_diff(pg_current_wal_lsn(), coalesce(confirmed_flush_lsn, restart_lsn)))
          from pg_replication_slots)
  end as lag`

const SIZES = `
select datname as name, pg_database_size(datname) as bytes
from pg_database
where not datistemplate and datallowconn and datname <> 'postgres'
order by datname`

const num = (v: unknown) => (v == null ? null : Number(v))

async function withClient<T>(ctx: PgCtx, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const o = ctx.options
  const ms = o.timeoutSeconds * 1000
  const client = new pg.Client({
    host: o.hostname,
    port: o.port,
    user: o.user,
    password: ctx.secrets.password,
    database: o.database,
    ssl: o.ssl === 'disable' ? false : { rejectUnauthorized: o.ssl === 'verify' },
    connectionTimeoutMillis: ms,
    statement_timeout: ms,
    query_timeout: ms,
    application_name: 'portalgoo',
  })
  client.on('error', () => {}) // a dropped connection after we're done shouldn't crash the process
  try {
    return await bounded(
      async () => {
        await client.connect()
        return fn(client)
      },
      ms + 500,
      ctx.signal,
      // After a timeout, drop the socket rather than wait for the query to end.
      (finished) =>
        finished
          ? client.end()
          : (client as unknown as { connection?: { stream?: { destroy(): void } } }).connection?.stream?.destroy(),
    )
  } catch (e) {
    throw dbError(e, APP, `${o.hostname}:${o.port}`, o.user, o.timeoutSeconds)
  }
}

export default defineIntegration({
  type: 'postgres',
  name: 'Postgres',
  icon: iconPath('postgres'),
  category: 'data',
  docsUrl: 'https://www.postgresql.org/docs/current/monitoring-stats.html',
  options,
  secrets: ['password'],
  fields: {
    databases: { label: 'Databases', format: 'integer' },
    size: { label: 'Size', format: 'bytes', description: 'All databases together' },
    connections: { label: 'Connections', format: 'integer', description: 'Client connections' },
    tps: { label: 'Transactions', format: 'perSecond', unit: 'tx', description: 'Commits and rollbacks per second' },
    cache_hit: { label: 'Cache hit', format: 'percent', description: 'Reads served from memory, since the last reset' },
    replication_lag: { label: 'Behind', format: 'bytes', description: 'Replication lag in WAL bytes' },
    slots: { label: 'Slots', format: 'integer', description: 'Replication slots' },
  },
  defaultFields: ['databases', 'size', 'connections', 'tps'],
  history: {
    connections: { aggregate: 'max' },
    tps: { aggregate: 'avg' },
    size: { aggregate: 'last' },
    replication_lag: { aggregate: 'max' },
    database_sizes: { aggregate: 'last', perItem: true, label: 'Size by database', format: 'bytes' },
  },
  async test(ctx) {
    const r = await withClient(ctx, (c) => c.query(SUMMARY))
    await withClient(ctx, (c) => c.query(SIZES)) // checks the grants that sizes need
    const v = String(r.rows[0]?.version ?? '').split(' ')[0]!
    return { ok: true, message: `Connected to Postgres ${v} as ${ctx.options.user}`, version: v }
  },
  async fetchStats(ctx) {
    const { summary, sizes } = await withClient(ctx, async (c) => ({
      summary: (await c.query(SUMMARY)).rows[0] as Record<string, unknown>,
      sizes: (await c.query(SIZES)).rows as { name: string; bytes: string }[],
    }))
    const database_sizes = Object.fromEntries(sizes.map((r) => [r.name, Number(r.bytes)]))
    const xacts = num(summary.xacts)
    return {
      status: 'up',
      fields: {
        databases: sizes.length,
        size: Object.values(database_sizes).reduce((a, b) => a + b, 0),
        connections: num(summary.connections),
        tps: xacts === null ? null : rateFrom(ctx, 'xacts', xacts),
        cache_hit: num(summary.cache_hit),
        replication_lag: num(summary.lag),
        slots: num(summary.slots),
      },
      items: { database_sizes },
      data: { version: String(summary.version ?? ''), standby: summary.standby === true },
    }
  },
})
