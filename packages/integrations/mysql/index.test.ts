import { safeFetchStats, safeTest } from '@portalgoo/core/integration'
import { createTestCtx } from '@portalgoo/core/testing'
import mysqlDriver from 'mysql2/promise'
import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { decodeMysqlName } from '../src/db'
import { closedPort, silentServer } from '../src/db-testing'
import mysql from './index'

describe('mysql without a server', () => {
  it('says when the server takes too long', async () => {
    const srv = await silentServer()
    const ctx = createTestCtx(mysql, { options: { hostname: '127.0.0.1', port: srv.port, timeoutSeconds: 1 } })
    const s = await safeFetchStats(mysql, ctx)
    await srv.close()
    expect(s).toEqual({ status: 'down', fields: {}, detail: `No answer from 127.0.0.1:${srv.port} after 1 s` })
  })

  it('says when nothing listens', async () => {
    const port = await closedPort()
    const t = await safeTest(mysql, createTestCtx(mysql, { options: { hostname: '127.0.0.1', port } }))
    expect(t).toEqual({
      ok: false,
      message: `127.0.0.1:${port} refused the connection. Is MySQL running on that port?`,
    })
  })

  it('decodes schema names from tablespace names', () => {
    expect(decodeMysqlName('my@002dshop')).toBe('my-shop')
  })
})

const url = process.env.PORTALGOO_TEST_MYSQL_URL
describe.skipIf(!url)('mysql against MySQL 8.4 (pnpm test:db)', () => {
  const u = new URL(url ?? 'mysql://x@localhost/x')
  const options = { hostname: u.hostname, port: Number(u.port), user: 'portalgoo_monitor', password: { secret: 'pw' } }
  const secrets = { password: 'monitor-pw' }

  beforeAll(async () => {
    const c = await mysqlDriver.createConnection({ uri: url, multipleStatements: true, allowPublicKeyRetrieval: true })
    await c.query(readFileSync(new URL('./fixtures/setup.sql', import.meta.url), 'utf8'))
    await c.end()
  })

  it('reads schemas, sizes, connections and a query rate with the monitoring-only grants', async () => {
    const ctx = createTestCtx(mysql, { options, secrets })
    const first = await mysql.fetchStats(ctx)
    expect(first.status).toBe('up')
    const sizes = first.items!.database_sizes!
    expect(Object.keys(sizes).sort()).toEqual(['app', 'empty_one', 'my-shop', 'portalgoo'])
    expect(sizes.app).toBeGreaterThan(0)
    expect(sizes['my-shop']).toBeGreaterThan(0)
    expect(sizes.empty_one).toBe(0)
    expect(first.fields.databases).toBe(4)
    expect(first.fields.size).toBe(Object.values(sizes).reduce((a, b) => a + b, 0))
    expect(first.fields.connections as number).toBeGreaterThanOrEqual(1)
    expect(first.fields.qps).toBeNull()
    expect(first.fields.replicas).toBe(0)
    expect(first.fields.uptime as number).toBeGreaterThan(0)
    await new Promise((r) => setTimeout(r, 1100))
    const second = await mysql.fetchStats(ctx)
    expect(second.fields.qps as number).toBeGreaterThan(0)
  })

  it('tests the connection and the grants', async () => {
    const t = await mysql.test(createTestCtx(mysql, { options, secrets }))
    expect(t).toMatchObject({
      ok: true,
      message: expect.stringMatching(/^Connected to MySQL 8\.4\.\d+ as portalgoo_monitor$/),
    })
  })

  it('names the user on a wrong password', async () => {
    const s = await safeFetchStats(mysql, createTestCtx(mysql, { options, secrets: { password: 'wrong' } }))
    expect(s).toEqual({
      status: 'down',
      fields: {},
      detail: 'MySQL refused the user or password for "portalgoo_monitor". Check them in Settings > Apps.',
    })
  })
})
