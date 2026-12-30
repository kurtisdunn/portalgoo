import { safeFetchStats, safeTest } from '@portalgoo/core/integration'
import { createTestCtx } from '@portalgoo/core/testing'
import { readFileSync } from 'node:fs'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { closedPort, silentServer } from '../src/db-testing'
import postgres from './index'

describe('postgres without a server', () => {
  it('says when the server takes too long', async () => {
    const srv = await silentServer()
    const ctx = createTestCtx(postgres, { options: { hostname: '127.0.0.1', port: srv.port, timeoutSeconds: 1 } })
    const s = await safeFetchStats(postgres, ctx)
    await srv.close()
    expect(s).toEqual({ status: 'down', fields: {}, detail: `No answer from 127.0.0.1:${srv.port} after 1 s` })
  })

  it('says when nothing listens', async () => {
    const port = await closedPort()
    const t = await safeTest(postgres, createTestCtx(postgres, { options: { hostname: '127.0.0.1', port } }))
    expect(t).toEqual({
      ok: false,
      message: `127.0.0.1:${port} refused the connection. Is Postgres running on that port?`,
    })
  })
})

const url = process.env.PORTALGOO_TEST_PG_URL
describe.skipIf(!url)('postgres against Postgres 17 (pnpm test:db)', () => {
  const u = new URL(url ?? 'postgres://x@localhost/x')
  const options = { hostname: u.hostname, port: Number(u.port), user: 'portalgoo_monitor', password: { secret: 'pw' } }
  const secrets = { password: 'monitor-pw' }

  beforeAll(async () => {
    const c = new pg.Client({ connectionString: url })
    await c.connect()
    for (const stmt of readFileSync(new URL('./fixtures/setup.sql', import.meta.url), 'utf8').split(';\n'))
      if (stmt.replace(/--.*$/gm, '').trim()) await c.query(stmt)
    await c.end()
  })
  afterAll(() => {})

  it('reads databases, sizes, connections and a transaction rate with a pg_monitor login', async () => {
    const ctx = createTestCtx(postgres, { options, secrets })
    const first = await postgres.fetchStats(ctx)
    expect(first.status).toBe('up')
    expect(first.fields.databases).toBe(3) // portalgoo, app, auth-db
    expect(Object.keys(first.items!.database_sizes!).sort()).toEqual(['app', 'auth-db', 'portalgoo'])
    expect(first.fields.size).toBe(Object.values(first.items!.database_sizes!).reduce((a, b) => a + b, 0))
    expect(first.fields.size as number).toBeGreaterThan(1_000_000)
    expect(first.fields.connections as number).toBeGreaterThanOrEqual(1)
    expect(first.fields.tps).toBeNull() // no earlier sample yet
    expect(first.fields.cache_hit as number).toBeGreaterThan(0)
    expect(first.fields.slots).toBe(0)
    expect(first.fields.replication_lag).toBeNull()
    await new Promise((r) => setTimeout(r, 300))
    const second = await postgres.fetchStats(ctx)
    expect(second.fields.tps as number).toBeGreaterThan(0)
  })

  it('tests the connection and the grants', async () => {
    const t = await postgres.test(createTestCtx(postgres, { options, secrets }))
    expect(t).toMatchObject({
      ok: true,
      message: expect.stringMatching(/^Connected to Postgres 17\.\d+ as portalgoo_monitor$/),
    })
  })

  it('names the user on a wrong password', async () => {
    const s = await safeFetchStats(postgres, createTestCtx(postgres, { options, secrets: { password: 'wrong' } }))
    expect(s).toEqual({
      status: 'down',
      fields: {},
      detail: 'Postgres refused the user or password for "portalgoo_monitor". Check them in Settings > Apps.',
    })
  })

  it('says when the database is missing', async () => {
    const s = await safeFetchStats(
      postgres,
      createTestCtx(postgres, { options: { ...options, database: 'nope' }, secrets }),
    )
    expect(s.detail).toMatch(/Postgres has no such database/)
  })
})
