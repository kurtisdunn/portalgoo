import type { ConfigStore } from '@portalgoo/core/config'
import { createLogger } from '@portalgoo/core/log'
import { createRegistry } from '@portalgoo/core/integration'
import { definePlugin, loadPlugins } from '@portalgoo/core/plugin'
import { fakeIntegration } from '@portalgoo/core/testing'
import { connect, migrateToLatest, queryEvents, querySeries, type Connection } from '@portalgoo/db'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { collectorsJob } from '../src/jobs/collectors'
import { createHistoryPoller, historyMetrics, itemKey } from '../src/jobs/integration-history'

const T0 = 1_764_590_400
let conn: Connection
const lines: string[] = []
const log = createLogger('test', 'info')
const capture = ((obj: unknown, msg?: string) => void lines.push(typeof obj === 'string' ? obj : (msg ?? ''))) as never
log.info = capture
log.warn = capture

let integrations: Record<string, unknown>[] = []
const config = {
  current: {
    config: {
      hosts: [],
      integrations: [] as unknown[],
      settings: { polling: { integrationHistory: '60s' }, plugins: ['demo'] },
    },
  },
} as unknown as ConfigStore
const setInstances = (list: Record<string, unknown>[]) => {
  integrations = list
  ;(config.current.config as { integrations: unknown[] }).integrations = integrations
}
const registry = createRegistry([fakeIntegration])
const secrets: Record<string, string> = { fake_key: 'k' }

beforeAll(async () => {
  conn = connect('file::memory:')
  await migrateToLatest(conn)
})
afterAll(() => conn.destroy())

describe('integration history', () => {
  it('keeps fields and per-item keys, in one cycle, and logs pauses once', async () => {
    setInstances([
      { id: 'fake1', type: 'fake', name: 'Fake one', apiKey: { secret: 'fake_key' } },
      { id: 'fake2', type: 'fake', apiKey: { secret: 'fake_key' }, history: ['queued'] },
      { id: 'nokey', type: 'fake', apiKey: { secret: 'missing' } },
      { id: 'broken', type: 'fake', mode: 'down', apiKey: { secret: 'fake_key' } },
    ])
    const poller = createHistoryPoller({ registry: () => registry, secret: async (n) => secrets[n] ?? null })
    const ctx = { conn, config, log }
    const rows = await poller.cycle(ctx, T0)
    expect(rows).toBe(4 + 1) // fake1: queued, download, disk_by_folder.movies, .tv; fake2: queued
    const s = await querySeries(
      conn,
      { kind: 'instance', id: 'fake1' },
      ['queued', 'download', 'disk_by_folder.*'],
      '1h',
      T0,
    )
    expect(s.series.map((x) => [x.key, x.points.at(-1)![1]])).toEqual([
      ['queued', 3],
      ['download', 1250000],
      ['disk_by_folder.movies', 1.2e12],
      ['disk_by_folder.tv', 8.4e11],
    ])
    const two = await querySeries(conn, { kind: 'instance', id: 'fake2' }, ['*'], '1h', T0)
    expect(two.series.map((x) => x.key)).toEqual(['queued'])
    expect(lines).toEqual([
      `History for nokey paused: the secret "missing" isn't set`,
      'History for broken paused: Fake reports it is down',
    ])
    await poller.cycle(ctx, T0 + 60)
    expect(lines).toHaveLength(2)
    setInstances([{ id: 'broken', type: 'fake', apiKey: { secret: 'fake_key' } }])
    await poller.cycle(ctx, T0 + 120)
    expect(lines[2]).toBe('History for broken resumed')
  })

  it('maps stats to keys', () => {
    expect(
      historyMetrics(fakeIntegration, ['queued', 'disk_by_folder'], {
        status: 'up',
        fields: { queued: 'x' },
        items: { disk_by_folder: { 'a b/c': 1, bad: NaN } },
      }),
    ).toEqual({ 'disk_by_folder.a_b/c': 1 })
    expect(itemKey('my db!')).toBe('my_db_')
  })
})

describe('plugin collectors', () => {
  it('run with a CollectorCtx, store what they wrote in one go, and log failures once', async () => {
    lines.length = 0
    let runs = 0
    let fail = false
    let seenSignal: AbortSignal | undefined
    const plugin = definePlugin({
      id: 'demo',
      name: 'Demo',
      version: '1.0.0',
      collectors: [
        {
          id: 'counter',
          every: '60s',
          async run(ctx) {
            runs++
            seenSignal = ctx.signal
            await ctx.writeSamples({ kind: 'instance', id: 'demo-thing' }, { 'demo.count': runs }, T0 + runs * 60)
            await ctx.writeEvent({ kind: 'host', id: 'srv' }, 'demo', { run: runs }, T0 + runs * 60)
            if (fail) throw new Error('upstream said no')
          },
        },
      ],
    })
    const loaded = loadPlugins([{ manifest: plugin, root: '/x' }], ['demo'], [])
    let clock = T0 * 1000
    const job = collectorsJob(
      () => loaded,
      () => clock,
    ) as ReturnType<typeof collectorsJob> & { idle(): Promise<void> }
    const ctx = { conn, config, log }
    await job.run(ctx)
    await job.idle()
    await job.run(ctx) // not due yet
    await job.idle()
    expect(runs).toBe(1)
    expect(seenSignal?.aborted).toBe(false)
    clock += 60_000
    fail = true
    await job.run(ctx)
    await job.idle()
    clock += 60_000
    await job.run(ctx)
    await job.idle()
    expect(lines).toEqual(['Collector demo/counter failed: upstream said no'])
    fail = false
    clock += 60_000
    await job.run(ctx)
    await job.idle()
    expect(lines[1]).toBe('Collector demo/counter is working again')
    const s = await querySeries(conn, { kind: 'instance', id: 'demo-thing' }, ['demo.count'], '1h', T0 + 300)
    expect(s.series[0]!.points.filter((p) => p[1] != null).map((p) => p[1])).toEqual([1, 2, 3, 4])
    const ev = await queryEvents(conn, { kind: 'host', id: 'srv' }, '1h', T0 + 300)
    expect(ev.events.filter((e) => e.kind === 'demo')).toHaveLength(4)
    job.stop?.()
  })
})
