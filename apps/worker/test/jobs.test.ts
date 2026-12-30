import type { ConfigStore } from '@portalgoo/core/config'
import { createLogger } from '@portalgoo/core/log'
import {
  connect,
  getHostSnapshot,
  ingestAgentRequest,
  migrateToLatest,
  queryEvents,
  querySeries,
  writeSamples,
  type Connection,
} from '@portalgoo/db'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { historyJobs } from '../src/jobs/history'
import { checkHosts, type PingResult } from '../src/jobs/hosts'

const T0 = 1_764_590_400 // 1 Dec 2025 12:00 UTC
let conn: Connection
const lines: string[] = []
const log = createLogger('test', 'info')
log.info = ((obj: unknown, msg?: string) => void lines.push(typeof obj === 'string' ? obj : (msg ?? ''))) as never

const hosts = [
  { id: 'srv', name: 'Server', agent: true, links: [] },
  { id: 'mac', name: 'Mac', agent: true, links: [], schedule: { sleepsOnIdle: true } },
  { id: 'router', name: 'Router', agent: false, ping: '192.168.1.1', links: [] },
]
const config = {
  current: {
    config: {
      hosts,
      settings: { history: { raw: '2d', medium: '90d', long: '365d', postgresUnloggedRaw: true } },
    },
  },
} as unknown as ConfigStore
let pingAnswer: PingResult | null = { ok: true, rttMs: 1.5 }
const pinger = async () => pingAnswer
const agentReq = (ts: number, events?: { kind: 'sleeping'; ts: number }[]) => ({
  agent: { version: '0.1.0', os: 'linux', arch: 'amd64' },
  batches: [{ ts, metrics: { 'cpu.percent': 5 } }],
  events,
})

beforeAll(async () => {
  conn = connect('file::memory:')
  await migrateToLatest(conn)
})
afterAll(() => conn.destroy())

describe('host liveness job', () => {
  it('pings agentless hosts, records changes of state once, and nothing while states hold', async () => {
    await ingestAgentRequest(conn, 'srv', agentReq(T0 - 60), { now: T0 - 10, rawRetentionSeconds: 172800 })
    await ingestAgentRequest(conn, 'mac', agentReq(T0 - 60), { now: T0 - 10, rawRetentionSeconds: 172800 })
    await checkHosts({ conn, config, log }, pinger, T0)
    expect((await getHostSnapshot(conn, 'router'))!.data.ping).toEqual({ ok: true, at: T0, rttMs: 1.5, lastOkAt: T0 })
    const rtt = await querySeries(conn, { kind: 'host', id: 'router' }, ['ping.rtt_ms'], '1h', T0)
    expect(rtt.series[0]!.points.at(-1)).toEqual([T0, 1.5, 1.5, 1.5])
    expect(lines).toEqual([]) // first sight is not a change

    // Five minutes of silence; the router stops answering.
    pingAnswer = { ok: false }
    await checkHosts({ conn, config, log }, pinger, T0 + 300)
    expect(lines).toEqual([
      expect.stringMatching(/^Server is not responding \(Silent since/),
      'Mac is asleep (Asleep, last seen 5 min ago)',
      'Router is not responding (No answer to ping)',
    ])
    await checkHosts({ conn, config, log }, pinger, T0 + 360)
    expect(lines).toHaveLength(3)

    // The server comes back.
    await ingestAgentRequest(conn, 'srv', agentReq(T0 + 600), { now: T0 + 661, rawRetentionSeconds: 172800 })
    await checkHosts({ conn, config, log }, pinger, T0 + 670)
    expect(lines[3]).toBe('Server is back after 6 min')
    const ev = await queryEvents(conn, { kind: 'host', id: 'srv' }, '1h', T0 + 700)
    expect(ev.events.map((e) => e.data)).toEqual([
      { from: 'not-responding', to: 'up', reason: 'Up' },
      { from: 'up', to: 'not-responding', reason: expect.stringMatching(/^Silent since/) },
    ])
  })
})

describe('history jobs', () => {
  it('roll up and prune', async () => {
    await writeSamples(conn, { kind: 'host', id: 'srv' }, { 'x.y': 1 }, T0 - 3 * 86400, T0)
    const [rollupJob, pruneJob] = historyJobs()
    await rollupJob!.run({ conn, config, log })
    lines.length = 0
    await pruneJob!.run({ conn, config, log })
    expect(lines[0]).toMatch(/^Rolled up \d+ rows, pruned \d+$/)
  })
})
