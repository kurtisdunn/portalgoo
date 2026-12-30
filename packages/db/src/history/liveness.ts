import type { Host } from '@portalgoo/core/config'
import { hostPill, hostState, hostWarnings, type HostStateResult } from '@portalgoo/core/status'
import type { HostSnapshot } from './snapshots'

export interface HostLiveness extends HostStateResult {
  /** The fleet card's words: "Up 3 days", "Asleep until 12:00". */
  pill: string
  /** Why the host needs a look, if it does (also in `reason`). */
  warnings: string[]
  /** When Portalgoo last heard from it: the newest batch (agent) or answered ping (agentless). Epoch seconds. */
  lastSeen: number | null
}

/**
 * A host's state from hosts.yaml and its snapshot (SPEC.md "Host states"), shared by `GET /api/hosts` and the
 * worker's liveness job so both always agree. `extraWarnings` are reasons from elsewhere (RAID degraded).
 */
export function hostLiveness(
  host: Pick<Host, 'agent' | 'schedule'>,
  snapshot: HostSnapshot | null | undefined,
  now: number,
  opts: { timeZone?: string; extraWarnings?: string[] } = {},
): HostLiveness {
  const data = snapshot?.data
  const warnings = data ? [...hostWarnings(data), ...(opts.extraWarnings ?? [])] : [...(opts.extraWarnings ?? [])]
  const r = hostState({
    now,
    agent: host.agent,
    schedule: host.schedule,
    lastSeen: snapshot?.receivedAt ?? null,
    sleepingAt: snapshot?.sleepingAt ?? null,
    ping: data?.ping ? { ok: data.ping.ok, at: data.ping.at } : null,
    warnings,
    timeZone: opts.timeZone,
  })
  const lastSeen = host.agent ? (snapshot?.receivedAt ?? null) : (data?.ping?.lastOkAt ?? null)
  return { ...r, pill: hostPill(r, data?.metrics['uptime.seconds']), warnings, lastSeen }
}
