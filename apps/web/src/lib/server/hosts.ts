import 'server-only'
import type { Host } from '@portalgoo/core/config'
import { parseDuration } from '@portalgoo/core/config'
import { getHostSnapshots, hostLiveness, nowSeconds, type HostSnapshotData } from '@portalgoo/db'
import type { HostState } from '@portalgoo/core/status'
import { runtime, type Runtime } from './runtime'
import { currentViewer } from './session'

/**
 * Server code behind /api/hosts/* and /api/agent/* (data agent). Viewer-level routes answer anyone when
 * `auth.publicView` is on, and signed-in users otherwise.
 */
export async function apiGate(): Promise<{ rt: Runtime; denied: null } | { rt: Runtime; denied: Response }> {
  const rt = await runtime()
  if (rt.config.current.config?.settings.auth.publicView) return { rt, denied: null }
  const viewer = await currentViewer()
  if (viewer) return { rt, denied: null }
  return { rt, denied: Response.json({ error: 'Sign in to see this.' }, { status: 401 }) }
}

export const jsonError = (status: number, error: string, headers?: HeadersInit) =>
  Response.json({ error }, { status, headers })

export function configuredHosts(rt: Runtime): Host[] {
  return rt.config.current.config?.hosts ?? []
}

export function rawRetentionSeconds(rt: Runtime): number {
  return parseDuration(rt.config.current.config?.settings.history.raw ?? '2d')
}

/** One host in `GET /api/hosts`. */
export interface HostView {
  id: string
  name: string
  role: string | null
  icon: string | null
  agent: boolean
  links: { label: string; url: string }[]
  gauges: string[] | null
  schedule: Host['schedule'] | null
  /** wol: is set in hosts.yaml, so admins get a Wake button. */
  wake: boolean
  state: HostState
  /** Plain words for the tooltip: "Asleep until 07:00", "Silent since 03:31", "Disk / is 93% full". */
  reason: string
  asleepUntil: string | null
  /** The fleet card's words: "Up 3 days". */
  pill: string
  warnings: string[]
  /** Epoch seconds Portalgoo last heard from it, or null. */
  lastSeen: number | null
  snapshot: {
    /** Start of the minute of the newest batch. */
    ts: number
    metrics: Record<string, number>
    states: Record<string, string>
    inventory: HostSnapshotData['inventory'] | null
    agent: HostSnapshotData['agent'] | null
    ping: HostSnapshotData['ping'] | null
  } | null
}

export interface HostsResponse {
  now: number
  hosts: HostView[]
}

export async function hostViews(rt: Runtime, now = nowSeconds()): Promise<HostsResponse> {
  const hosts = configuredHosts(rt)
  const snaps = await getHostSnapshots(
    rt.conn,
    hosts.map((h) => h.id),
  )
  return {
    now,
    hosts: hosts.map((h) => {
      const s = snaps.get(h.id)
      const l = hostLiveness(h, s, now)
      return {
        id: h.id,
        name: h.name,
        role: h.role ?? null,
        icon: h.icon ?? null,
        agent: h.agent,
        links: h.links,
        gauges: h.gauges ?? null,
        schedule: h.schedule ?? null,
        wake: !!h.wol,
        state: l.state,
        reason: l.reason,
        asleepUntil: l.asleepUntil ?? null,
        pill: l.pill,
        warnings: l.warnings,
        lastSeen: l.lastSeen,
        snapshot: s
          ? {
              ts: s.ts,
              metrics: s.data.metrics,
              states: s.data.states,
              inventory: s.data.inventory ?? null,
              agent: s.data.agent ?? null,
              ping: s.data.ping ?? null,
            }
          : null,
      }
    }),
  }
}

export { agentConfigSnippet, installCommands, type InstallCommand } from './agent-install'
