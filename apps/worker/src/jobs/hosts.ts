import type { Host } from '@portalgoo/core/config'
import { formatDuration } from '@portalgoo/core/format'
import type { HostState } from '@portalgoo/core/status'
import {
  getHostSnapshots,
  getState,
  hostLiveness,
  nowSeconds,
  putHostSnapshot,
  setState,
  writeEvents,
  writeSamples,
  type Connection,
} from '@portalgoo/db'
import { execFile } from 'node:child_process'
import type { Logger } from '@portalgoo/core/log'
import type { Job, JobContext } from '../worker'

/**
 * Every minute: ICMP ping for hosts with `agent: false`, then every host's state from its snapshot (SPEC.md
 * "Host states"). A change of state is logged once and stored as a `state` event; nothing is written while
 * states stay the same, apart from each ping's snapshot and its `ping.rtt_ms` sample.
 */

export interface PingResult {
  ok: boolean
  rttMs?: number
}
export type Pinger = (address: string, log: Logger) => Promise<PingResult | null>

const STATE_KEY = 'hosts.liveness'

interface Known {
  state: HostState
  since: number
}

export function hostsJob(pinger: Pinger = systemPing): Job {
  return {
    name: 'hosts',
    everySeconds: 60,
    runAtStart: true,
    run: (ctx) => checkHosts(ctx, pinger, nowSeconds()),
  }
}

export async function checkHosts(ctx: Pick<JobContext, 'conn' | 'config' | 'log'>, pinger: Pinger, now: number) {
  const { conn, log } = ctx
  const hosts = ctx.config.current.config?.hosts ?? []
  if (!hosts.length) return
  const snaps = await getHostSnapshots(
    conn,
    hosts.map((h) => h.id),
  )

  await Promise.all(
    hosts
      .filter((h) => !h.agent && h.ping)
      .map(async (h) => {
        const r = await pinger(h.ping!, log)
        if (!r) return // no ping binary or a refused address: logged once by the pinger
        const prev = snaps.get(h.id)
        const data = { ...(prev?.data ?? { metrics: {}, states: {} }) }
        data.ping = { ok: r.ok, at: now, rttMs: r.rttMs, lastOkAt: r.ok ? now : prev?.data.ping?.lastOkAt }
        const next = {
          hostId: h.id,
          ts: now - (now % 60),
          receivedAt: prev?.receivedAt ?? null,
          sleepingAt: null,
          data,
        }
        await putHostSnapshot(conn, next)
        snaps.set(h.id, next)
        if (r.ok && r.rttMs != null)
          await writeSamples(conn, { kind: 'host', id: h.id }, { 'ping.rtt_ms': r.rttMs }, now, now)
      }),
  )

  const known = await readKnown(conn)
  let changed = false
  for (const h of hosts) {
    const l = hostLiveness(h, snaps.get(h.id), now)
    const prev = known[h.id]
    if (prev?.state === l.state) continue
    known[h.id] = { state: l.state, since: now }
    changed = true
    if (!prev || prev.state === 'unknown') continue // first sight: nothing changed yet
    log.info({ host: h.id, from: prev.state, to: l.state }, describeChange(h, prev, l.state, l.reason, now))
    await writeEvents(conn, { kind: 'host', id: h.id }, [
      { ts: now, kind: 'state', data: { from: prev.state, to: l.state, reason: l.reason } },
    ])
  }
  for (const id of Object.keys(known))
    if (!hosts.some((h) => h.id === id)) {
      delete known[id]
      changed = true
    }
  if (changed) await setState(conn, STATE_KEY, JSON.stringify(known))
}

function describeChange(h: Host, prev: Known, to: HostState, reason: string, now: number): string {
  const away = formatDuration(now - prev.since)
  const wasAway = prev.state === 'not-responding' || prev.state === 'asleep'
  switch (to) {
    case 'not-responding':
      return `${h.name} is not responding (${reason})`
    case 'asleep':
      return `${h.name} is asleep (${reason})`
    case 'needs-a-look':
      return wasAway
        ? `${h.name} is back after ${away} and needs a look: ${reason}`
        : `${h.name} needs a look: ${reason}`
    case 'up':
      return wasAway ? `${h.name} is back after ${away}` : `${h.name} is fine again`
    default:
      return `${h.name}: ${reason}`
  }
}

async function readKnown(conn: Connection): Promise<Record<string, Known>> {
  try {
    return JSON.parse((await getState(conn, STATE_KEY)) ?? '{}') as Record<string, Known>
  } catch {
    return {}
  }
}

// ---------------------------------------------------------------------------------------------- ICMP

let pingMissingLogged = false

/**
 * One echo request through the system `ping`. Unprivileged on macOS, and on Linux through ICMP datagram sockets
 * when net.ipv4.ping_group_range allows the user: Docker 20.10+ sets it wide open in every container, so the image's
 * busybox ping works as UID 1000 (checked). Elsewhere (older Docker, some rootless runtimes) set the sysctl in
 * compose. Two-second wait. Returns null when ping can't run at all.
 */
export const systemPing: Pinger = (address, log) =>
  new Promise((resolve) => {
    if (!/^[A-Za-z0-9.:_%[\]-]+$/.test(address) || address.startsWith('-')) return resolve(null)
    const args = process.platform === 'darwin' ? ['-c', '1', '-t', '2', address] : ['-c', '1', '-W', '2', address]
    execFile('ping', args, { timeout: 5000 }, (err, stdout) => {
      if (err && (err as NodeJS.ErrnoException).code === 'ENOENT') {
        if (!pingMissingLogged) log.warn('ping is not installed; agentless hosts stay "No data yet"')
        pingMissingLogged = true
        return resolve(null)
      }
      const m = /time[=<]([\d.]+)\s*ms/.exec(stdout ?? '')
      resolve(err ? { ok: false } : { ok: true, rttMs: m ? Number(m[1]) : undefined })
    })
  })
