import type { ConfigStore } from '@portalgoo/core/config'
import { createLogger } from '@portalgoo/core/log'
import { createRegistry, defineIntegration } from '@portalgoo/core/integration'
import { definePlugin, loadPlugins } from '@portalgoo/core/plugin'
import { connect, migrateToLatest, querySeries, type Connection } from '@portalgoo/db'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { collectorsJob } from '../src/jobs/collectors'
import { createHistoryPoller } from '../src/jobs/integration-history'
import { Worker } from '../src/worker'

const T0 = 1_764_590_400
let conn: Connection
const lines: string[] = []
const log = createLogger('test', 'info')
const capture = ((obj: unknown, msg?: string) => void lines.push(typeof obj === 'string' ? obj : (msg ?? ''))) as never
log.info = capture
log.warn = capture

const cfg = (integrations: unknown[]) =>
  ({
    current: {
      config: { hosts: [], integrations, settings: { polling: { integrationHistory: '60s' }, plugins: ['p'] } },
    },
  }) as unknown as ConfigStore

/** An integration that takes `ms` to answer and honours its signal. */
const slow = defineIntegration({
  type: 'slow',
  name: 'Slow',
  icon: 'x',
  category: 'other',
  options: z.object({ ms: z.number(), fail: z.boolean().default(false) }),
  secrets: [],
  fields: { n: { label: 'N', format: 'integer' } },
  defaultFields: ['n'],
  history: { n: { aggregate: 'avg' } },
  async test() {
    return { ok: true, message: 'ok' }
  },
  async fetchStats(ctx) {
    await new Promise<void>((res, rej) => {
      const t = setTimeout(res, ctx.options.ms)
      ctx.signal.addEventListener('abort', () => (clearTimeout(t), rej(new Error('aborted'))), { once: true })
    })
    if (ctx.options.fail) throw new Error('nope')
    return { status: 'up', fields: { n: ctx.options.ms } }
  },
})
const registry = createRegistry([slow])

beforeAll(async () => {
  conn = connect('file::memory:')
  await migrateToLatest(conn)
})
afterAll(() => conn.destroy())

describe('history polling nits', () => {
  it('1: each instance gets its own timeout, not a share of one per cycle', async () => {
    lines.length = 0
    const poller = createHistoryPoller({
      registry: () => registry,
      secret: async () => null,
      timeoutMs: 150,
      concurrency: 1,
    })
    const config = cfg([
      { id: 'a', type: 'slow', ms: 100 },
      { id: 'b', type: 'slow', ms: 100 },
    ])
    const rows = await poller.cycle({ conn, config, log }, T0)
    expect(lines).toEqual([])
    expect(rows).toBe(2)
  })

  it('1: an instance that never answers is cut off at its timeout', async () => {
    const never = defineIntegration({
      ...slow,
      type: 'never',
      async fetchStats() {
        return new Promise<never>(() => {})
      },
    })
    const poller = createHistoryPoller({
      registry: () => createRegistry([never, slow]),
      secret: async () => null,
      timeoutMs: 100,
    })
    const config = cfg([
      { id: 'stuck', type: 'never', ms: 1 },
      { id: 'ok', type: 'slow', ms: 1 },
    ])
    const started = Date.now()
    expect(await poller.cycle({ conn, config, log }, T0 + 60)).toBe(1)
    expect(Date.now() - started).toBeLessThan(1000)
  })

  it('4: an instance that stops being polled is no longer marked paused', async () => {
    lines.length = 0
    const poller = createHistoryPoller({ registry: () => registry, secret: async () => null })
    await poller.cycle({ conn, config: cfg([{ id: 'x', type: 'slow', ms: 1, fail: true }]), log }, T0)
    expect(poller.paused()).toEqual(['x'])
    // history: [] stops polling it; it's still in integrations.yaml.
    await poller.cycle({ conn, config: cfg([{ id: 'x', type: 'slow', ms: 1, fail: true, history: [] }]), log }, T0 + 60)
    expect(poller.paused()).toEqual([])
    // Polled again and failing again: logged again as a new pause.
    await poller.cycle({ conn, config: cfg([{ id: 'x', type: 'slow', ms: 1, fail: true }]), log }, T0 + 120)
    expect(lines.filter((l) => l.startsWith('History for x paused'))).toHaveLength(2)
  })
})

describe('collector nits', () => {
  const mk = (
    run: (
      ctx: Parameters<NonNullable<ReturnType<typeof definePlugin>['collectors']>[number]['run']>[0],
    ) => Promise<void>,
    every = '60s',
  ) =>
    loadPlugins(
      [
        {
          manifest: definePlugin({ id: 'p', name: 'P', version: '1.0.0', collectors: [{ id: 'c', every, run }] }),
          root: '/x',
        },
      ],
      ['p'],
      [],
    )

  it('2: a collector that ignores its signal is let go when its time is up', async () => {
    lines.length = 0
    let runs = 0
    const loaded = mk(async () => {
      runs++
      await new Promise(() => {})
    }, '1s')
    let clock = 0
    const job = collectorsJob(
      () => loaded,
      () => clock,
    ) as ReturnType<typeof collectorsJob> & { idle(): Promise<void> }
    await job.run({ conn, config: cfg([]), log })
    await job.idle() // returns once the 1 s limit lets it go
    expect(lines).toEqual(['Collector p/c failed: p/c ran out of time'])
    clock += 1000
    await job.run({ conn, config: cfg([]), log })
    expect(runs).toBe(1) // the stray is still alive, so no second run beside it (round 4, review 4)
    await job.stop?.()
  }, 5000)

  it('2: stopping waits for a run to store what it wrote', async () => {
    const loaded = mk(async (ctx) => {
      await new Promise((r) => setTimeout(r, 100))
      await ctx.writeSamples({ kind: 'instance', id: 'stop-test' }, { 'k.v': 7 }, T0)
    })
    const dir = await mkdtemp(join(tmpdir(), 'portalgoo-stop-'))
    const job = collectorsJob(
      () => loaded,
      () => 0,
    )
    const { ConfigStore } = await import('@portalgoo/core/config')
    const w = new Worker(conn, new ConfigStore(dir, {}, { info() {}, warn() {} }), createLogger('t', 'silent'), [job])
    await w.start()
    await new Promise((r) => setTimeout(r, 20)) // the run is in flight
    await w.stop()
    const s = await querySeries(conn, { kind: 'instance', id: 'stop-test' }, ['k.v'], '1h', T0)
    expect(s.series[0]!.points.at(-1)![1]).toBe(7)
    await rm(dir, { recursive: true, force: true })
  })

  it('3: a failing collector logs once, even when its message changes', async () => {
    lines.length = 0
    let n = 0
    const loaded = mk(async () => {
      throw new Error(`failure ${++n}`)
    })
    let clock = 0
    const job = collectorsJob(
      () => loaded,
      () => clock,
    ) as ReturnType<typeof collectorsJob> & { idle(): Promise<void> }
    for (let i = 0; i < 3; i++) {
      await job.run({ conn, config: cfg([]), log })
      await job.idle()
      clock += 60_000
    }
    expect(lines).toEqual(['Collector p/c failed: failure 1'])
    await job.stop?.()
  })
})
