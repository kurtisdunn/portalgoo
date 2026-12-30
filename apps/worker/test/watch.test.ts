import { alertsFile, portalgooFile, type ConfigStore, type PortalgooConfig } from '@portalgoo/core/config'
import { createRegistry } from '@portalgoo/core/integration'
import { createLogger } from '@portalgoo/core/log'
import { fakeIntegration } from '@portalgoo/core/testing'
import { connect, getState, ingestAgentRequest, migrateToLatest, type Connection } from '@portalgoo/db'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createWatcher } from '../src/jobs/watch'

const T0 = 1_764_590_400
let conn: Connection
const lines: string[] = []
const log = createLogger('test', 'info')
log.info = ((_o: unknown, msg?: string) => void lines.push(`info ${msg}`)) as never
log.warn = ((_o: unknown, msg?: string) => void lines.push(`warn ${msg}`)) as never

let current: PortalgooConfig
const store = { current: { get config() { return current } } } as unknown as ConfigStore
const registry = createRegistry([fakeIntegration])

const posts: { url: string; body: string }[] = []
const notifyFetch = (async (url: string, init: RequestInit) => {
  posts.push({ url, body: String(init.body) })
  return new Response('ok')
}) as unknown as typeof fetch

function configWith(alerts: object, statusServices: string[] = []): PortalgooConfig {
  return {
    settings: portalgooFile.parse({ title: 'Portalgoo', statusPage: { enabled: statusServices.length > 0, services: statusServices } }),
    hosts: [{ id: 'srv', name: 'Server', agent: true, links: [] }],
    integrations: [{ id: 'fake', type: 'fake', name: 'Fake app', mode: 'down', apiKey: { secret: 'fake_key' } }],
    dashboard: { widgets: [], groups: [], footer: [] },
    alerts: alertsFile.parse(alerts),
  }
}

beforeAll(async () => {
  conn = connect('file::memory:')
  await migrateToLatest(conn)
})
afterAll(() => conn.destroy())

const disk = (used: number, ts: number) =>
  ingestAgentRequest(
    conn,
    'srv',
    { agent: { version: '1', os: 'linux', arch: 'amd64' }, batches: [{ ts, metrics: { 'disk./.total': 100, 'disk./.used': used } }] },
    { now: ts + 5, rawRetentionSeconds: 172800 },
  )

describe('watch job', () => {
  it('fires a metric alert after `for`, sends it, stores it, and clears it once', async () => {
    current = configWith({
      channels: [{ id: 'hook', type: 'webhook', url: 'https://hooks.example/portalgoo' }],
      rules: [{ id: 'disk', name: 'Disk nearly full', metric: 'disk', above: 90, for: '2m' }],
    })
    const w = createWatcher({ registry: () => registry, secret: async () => 'k', notify: { fetch: notifyFetch } })
    const ctx = { conn, config: store, log }
    await disk(95, T0 - 60)
    await w.run(ctx, T0)
    await disk(95, T0)
    await w.run(ctx, T0 + 60)
    expect(posts).toEqual([])
    await disk(95, T0 + 60)
    await w.run(ctx, T0 + 120)
    expect(posts.map((p) => JSON.parse(p.body).title)).toEqual(['Server /: Disk nearly full'])
    expect(JSON.parse((await getState(conn, 'alerts.firing'))!)).toHaveProperty(['disk|srv|/'])
    expect(lines).toEqual(['warn Alert: Disk nearly full: Server /, 95% full (over 90%)'])

    // Restarted worker: it knows the alert is firing and doesn't send it again.
    const w2 = createWatcher({ registry: () => registry, secret: async () => 'k', notify: { fetch: notifyFetch } })
    await disk(95, T0 + 120)
    await w2.run(ctx, T0 + 180)
    expect(posts).toHaveLength(1)

    await disk(40, T0 + 180)
    await w2.run(ctx, T0 + 240)
    expect(posts.map((p) => JSON.parse(p.body).state)).toEqual(['firing', 'cleared'])
    expect(JSON.parse((await getState(conn, 'alerts.firing'))!)).toEqual({})
    const ev = await conn.db.selectFrom('events').select(['source_kind', 'kind']).where('kind', '=', 'alert').execute()
    expect(ev).toHaveLength(2)
  })

  it('records status changes of the instances on the status page, and service alerts', async () => {
    posts.length = 0
    current = configWith(
      {
        channels: [{ id: 'hook', type: 'webhook', url: 'https://hooks.example/portalgoo' }],
        rules: [{ id: 'apps', name: 'App down', service: 'down' }],
      },
      ['fake'],
    )
    const w = createWatcher({ registry: () => registry, secret: async () => 'k', notify: { fetch: notifyFetch } })
    await w.run({ conn, config: store, log }, T0 + 600)
    await w.run({ conn, config: store, log }, T0 + 660)
    const status = await conn.db.selectFrom('events').select(['source_id', 'data']).where('kind', '=', 'status').execute()
    expect(status.map((s) => [s.source_id, JSON.parse(s.data!)])).toEqual([['fake', { from: null, to: 'down' }]])
    expect(posts.map((p) => JSON.parse(p.body).subject)).toEqual(['Fake app'])
  })
})
