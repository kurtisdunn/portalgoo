/**
 * MySQL 8, read with a monitoring-only login (SPEC.md "v1 integrations"), with these grants:
 *
 *   create user 'portalgoo_monitor'@'%' identified by '...';
 *   grant process, replication client, show databases on *.* to 'portalgoo_monitor'@'%';
 *
 * Sizes are InnoDB tablespace sizes on disk per schema (PROCESS is enough to read them; table statistics would need
 * SELECT on the data). Queries/s is the rate of `Questions` between two polls (blank on the first). Replicas
 * connected counts binlog dump threads.
 */
import { defineIntegration, secretOption, type Ctx } from '@portalgoo/core/integration'
import mysql from 'mysql2/promise'
import { z } from 'zod'
import { bounded, dbError, decodeMysqlName, timeoutOption } from '../src/db'
import { rateFrom } from '../src/lib'
import { iconPath } from '../src/icons'

const APP = 'MySQL'

const options = z.object({
  hostname: z.string().min(1).describe('Server name or address'),
  port: z.number().int().min(1).max(65535).default(3306),
  user: z.string().min(1).default('portalgoo_monitor').describe('A user with PROCESS, REPLICATION CLIENT, SHOW DATABASES'),
  password: secretOption('Password for that user').optional(),
  ssl: z
    .enum(['disable', 'require', 'verify'])
    .default('disable')
    .describe('disable, require (encrypt, no certificate check) or verify (encrypt and check the certificate)'),
  timeoutSeconds: timeoutOption,
})
type MyCtx = Ctx<typeof options, 'password'>

const SYSTEM = `('mysql', 'sys', 'performance_schema', 'information_schema')`
const SUMMARY = `
select @@version as version,
  (select count(*) from information_schema.schemata where schema_name not in ${SYSTEM}) as dbs,
  (select variable_value from performance_schema.global_status where variable_name = 'Threads_connected') as connections,
  (select variable_value from performance_schema.global_status where variable_name = 'Questions') as questions,
  (select variable_value from performance_schema.global_status where variable_name = 'Uptime') as uptime,
  (select count(*) from information_schema.processlist where command like 'Binlog Dump%') as replicas`
const SIZES = `
select substring_index(name, '/', 1) as name, sum(allocated_size) as bytes
from information_schema.innodb_tablespaces
where name like '%/%' and substring_index(name, '/', 1) not in ${SYSTEM}
group by substring_index(name, '/', 1)`
const SCHEMAS = `select schema_name as name from information_schema.schemata where schema_name not in ${SYSTEM}`

const num = (v: unknown) => (v == null ? null : Number(v))

async function withConnection<T>(ctx: MyCtx, fn: (c: mysql.Connection) => Promise<T>): Promise<T> {
  const o = ctx.options
  const ms = o.timeoutSeconds * 1000
  let conn: mysql.Connection | undefined
  try {
    return await bounded(
      async () => {
        conn = await mysql.createConnection({
          host: o.hostname,
          port: o.port,
          user: o.user,
          password: ctx.secrets.password,
          connectTimeout: ms,
          ssl: o.ssl === 'disable' ? undefined : { rejectUnauthorized: o.ssl === 'verify' },
          // MySQL 8's caching_sha2_password needs TLS or the server's public key for the first login.
          allowPublicKeyRetrieval: o.ssl === 'disable',
          supportBigNumbers: true,
          bigNumberStrings: true,
        })
        conn.on('error', () => {})
        return fn(conn)
      },
      ms + 500,
      ctx.signal,
      // After a timeout, destroy: end() would wait for the hung query to finish.
      (finished) => (finished ? conn?.end() : conn?.destroy()),
    )
  } catch (e) {
    throw dbError(e, APP, `${o.hostname}:${o.port}`, o.user, o.timeoutSeconds)
  }
}

export default defineIntegration({
  type: 'mysql',
  name: 'MySQL',
  icon: iconPath('mysql'),
  category: 'data',
  docsUrl: 'https://dev.mysql.com/doc/refman/8.4/en/performance-schema.html',
  options,
  secrets: ['password'],
  fields: {
    databases: { label: 'Databases', format: 'integer' },
    size: { label: 'Size', format: 'bytes', description: 'InnoDB tablespaces on disk' },
    connections: { label: 'Connections', format: 'integer' },
    qps: { label: 'Queries', format: 'perSecond', unit: 'q', description: 'Statements per second' },
    replicas: { label: 'Replicas', format: 'integer', description: 'Replicas connected' },
    uptime: { label: 'Uptime', format: 'duration' },
  },
  defaultFields: ['databases', 'size', 'connections', 'qps'],
  history: {
    connections: { aggregate: 'max' },
    qps: { aggregate: 'avg' },
    size: { aggregate: 'last' },
    database_sizes: { aggregate: 'last', perItem: true, label: 'Size by database', format: 'bytes' },
  },
  async test(ctx) {
    const v = await withConnection(ctx, async (c) => {
      const [rows] = await c.query(SUMMARY)
      await c.query(SIZES)
      return String((rows as Record<string, unknown>[])[0]?.version ?? '')
    })
    return { ok: true, message: `Connected to MySQL ${v} as ${ctx.options.user}`, version: v }
  },
  async fetchStats(ctx) {
    const { summary, sizes, schemas } = await withConnection(ctx, async (c) => ({
      summary: ((await c.query(SUMMARY))[0] as Record<string, unknown>[])[0]!,
      sizes: (await c.query(SIZES))[0] as { name: string; bytes: string }[],
      schemas: (await c.query(SCHEMAS))[0] as { name: string }[],
    }))
    // Every schema gets a size, 0 when it has no InnoDB tables yet.
    const database_sizes: Record<string, number> = Object.fromEntries(schemas.map((s) => [s.name, 0]))
    for (const r of sizes) database_sizes[decodeMysqlName(r.name)] = Number(r.bytes)
    const questions = num(summary.questions)
    return {
      status: 'up',
      fields: {
        databases: num(summary.dbs),
        size: Object.values(database_sizes).reduce((a, b) => a + b, 0),
        connections: num(summary.connections),
        qps: questions === null ? null : rateFrom(ctx, 'questions', questions),
        replicas: num(summary.replicas),
        uptime: num(summary.uptime),
      },
      items: { database_sizes },
      data: { version: String(summary.version ?? '') },
    }
  },
})
