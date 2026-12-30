import { ConfigStore } from '@portalgoo/core/config'
import { createLogger } from '@portalgoo/core/log'
import { createRegistry, defineIntegration } from '@portalgoo/core/integration'
import { definePlugin, loadPlugins } from '@portalgoo/core/plugin'
import { acquireLease, connect, migrateToLatest, querySeries, type Connection } from '@portalgoo/db'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { collectorsJob } from '../src/jobs/collectors'
import { createHistoryPoller, integrationHistoryJob } from '../src/jobs/integration-history'
import { LEASE, Worker, type Job } from '../src/worker'

let conn: Connection
const lines: string[] = []
const log = createLogger('test', 'info')
const capture = ((obj: unknown, msg?: string) => void lines.push(typeof obj === 'string' ? obj : (msg ?? ''))) as never
log.info = capture
log.warn = capture
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const cfg = (integrations: unknown[]) =>
  ({
    current: {
      config: { hosts: [], integrations, settings: { polling: { integrationHistory: '60s' }, plugins: ['p'] } },
    },
  }) as unknown as ConfigStore

/** Takes `ms`, and only honours its signal when `honour` is set. */
const timed = defineIntegration({
  type: 'timed',
  name: 'Timed',
  icon: 'x',
  category: 'other',
  options: z.object({ ms: z.number(), honour: z.boolean().default(true) }),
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
      if (ctx.options.honour)
        ctx.signal.addEventListener('abort', () => (clearTimeout(t), rej(new Error('aborted'))), { once: true })
    })
    return { status: 'up', fields: { n: ctx.options.ms } }
  },
})
const registry = createRegistry([timed])

beforeAll(async () => {
  conn = connect('file::memory:')
  await migrateToLatest(conn)
})
afterAll(() => conn.destroy())

describe('round 4 review', () => {
  it('1: a poll that finishes after its deadline does not mark the instance resumed', async () => {
    lines.length = 0
    const poller = createHistoryPoller({ registry: () => registry, secret: async () => null, timeoutMs: 50 })
    await poller.cycle(
      { conn, config: cfg([{ id: 'late', type: 'timed', ms: 150, honour: false }]), log },
      1_764_590_400,
    )
    await sleep(250) // the abandoned poll finishes now
    expect(lines).toEqual(['History for late paused: no answer after 0 s'])
    expect(poller.paused()).toEqual(['late'])
  })

  it('2: the history job stops mid-cycle, keeps what finished and writes nothing after', async () => {
    const job = integrationHistoryJob({ registry: () => registry, secret: async () => null })
    const config = cfg([
      { id: 'quick', type: 'timed', ms: 1 },
      { id: 'slow', type: 'timed', ms: 5000 },
    ])
    const run = job.run({ conn, config, log })
    await sleep(50)
    const t = Date.now()
    await job.stop!()
    await run
    expect(Date.now() - t).toBeLessThan(1000)
    const now = Math.floor(Date.now() / 1000)
    const q = await querySeries(conn, { kind: 'instance', id: 'quick' }, ['n'], '1h', now)
    expect(q.series[0]!.points.some((p) => p[1] === 1)).toBe(true)
    expect(lines.some((l) => l.includes('slow'))).toBe(false) // a shutdown isn't a pause
  })

  it('3: Worker.stop() keeps to its deadline and releases the lease last', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'portalgoo-stop-'))
    const hung: Job = {
      name: 'hung',
      everySeconds: 3600,
      runAtStart: true,
      run: () => new Promise(() => {}),
      stop: () => new Promise(() => {}),
    }
    const w = new Worker(
      conn,
      new ConfigStore(dir, {}, { info() {}, warn() {} }),
      createLogger('t', 'silent'),
      [hung],
      {
        stopDeadlineMs: 300,
      },
    )
    await w.start()
    expect(w.isLeader).toBe(true)
    const t = Date.now()
    await w.stop()
    expect(Date.now() - t).toBeLessThan(1000)
    expect(await acquireLease(conn, LEASE, 'someone-else', 60)).toBe(true) // released
    await rm(dir, { recursive: true, force: true })
  })

  const plugin = (run: () => Promise<void>, every = '1s') =>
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

  it('4: a collector that ignores its signal is not started again while the stray run is alive', async () => {
    lines.length = 0
    let runs = 0
    let finish: () => void = () => {}
    const loaded = plugin(() => {
      runs++
      return new Promise<void>((r) => (finish = r))
    })
    let clock = 0
    const job = collectorsJob(
      () => loaded,
      () => clock,
    ) as Job & { idle(): Promise<void> }
    const ctx = { conn, config: cfg([]), log }
    await job.run(ctx)
    await job.idle() // let go after 1 s
    for (let i = 0; i < 3; i++) {
      clock += 1000
      await job.run(ctx)
      await job.idle()
    }
    expect(runs).toBe(1)
    expect(lines.filter((l) => l.includes('still running'))).toHaveLength(1)
    finish() // the stray ends: the next tick may start it again
    await sleep(10)
    clock += 1000
    await job.run(ctx)
    expect(runs).toBe(2)
    finish()
    await job.stop!()
  }, 10_000)

  it('nit: stopping the worker is not logged as a collector failure', async () => {
    lines.length = 0
    const loaded = plugin(() => new Promise<void>(() => {}), '60s')
    const job = collectorsJob(
      () => loaded,
      () => 0,
    ) as Job & { idle(): Promise<void> }
    await job.run({ conn, config: cfg([]), log })
    await job.stop!({ graceMs: 10 } as never)
    expect(lines).toEqual([])
  })
})
