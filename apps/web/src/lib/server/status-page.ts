import 'server-only'
import { getState } from '@portalgoo/db'
import { toneOf, uptimeDays, uptimeShare, type UptimeDay, type UptimeTone } from '@portalgoo/core/uptime'
import { integrationRegistry } from './integrations'
import type { Runtime } from './runtime'

export interface StatusSubject {
  key: string
  name: string
  kind: 'service' | 'host'
  now: UptimeTone
  days: UptimeDay[]
  /** 0 to 1 over the days with data, or null. */
  uptime: number | null
}

export interface StatusPageData {
  title: string
  description?: string
  subjects: StatusSubject[]
  days: number
  /** Epoch seconds. */
  generatedAt: number
}

/**
 * The status page (SPEC.md "Status page"): names and states only, never numbers, addresses or detail text, since it
 * can be public. Current states and history both come from the `status` events the worker writes for each listed
 * instance and host, so the bars and the "now" always agree.
 */
export async function statusPageData(rt: Runtime): Promise<StatusPageData | null> {
  const config = rt.config.current.config
  const sp = config?.settings.statusPage
  if (!config || !sp?.enabled) return null
  const now = Math.floor(Date.now() / 1000)
  const start = (Math.floor(now / 86400) + 1 - sp.days) * 86400
  const current = JSON.parse((await getState(rt.conn, 'status.services')) ?? '{}') as Record<string, string>

  const subjects: StatusSubject[] = []
  const wanted = [
    ...sp.services.map((id) => ({ kind: 'instance' as const, id })),
    ...sp.hosts.map((id) => ({ kind: 'host' as const, id })),
  ]
  for (const s of wanted) {
    const rows = await rt.conn.db
      .selectFrom('events')
      .select(['ts', 'data'])
      .where('source_kind', '=', s.kind)
      .where('source_id', '=', s.id)
      .where('kind', '=', 'status')
      .where('ts', '>=', start)
      .orderBy('ts', 'asc')
      .execute()
    const before = await rt.conn.db
      .selectFrom('events')
      .select(['data'])
      .where('source_kind', '=', s.kind)
      .where('source_id', '=', s.id)
      .where('kind', '=', 'status')
      .where('ts', '<', start)
      .orderBy('ts', 'desc')
      .limit(1)
      .executeTakeFirst()
    const to = (d: string | null) => toneOf((JSON.parse(d ?? '{}') as { to?: string }).to ?? 'unknown')
    const days = uptimeDays(
      before ? to(before.data) : 'unknown',
      rows.map((r) => ({ ts: Number(r.ts), to: to(r.data) })),
      now,
      sp.days,
    )
    const name =
      s.kind === 'instance'
        ? (() => {
            const i = config.integrations.find((x) => x.id === s.id)
            return i?.name ?? (i ? integrationRegistry().get(i.type)?.name : undefined) ?? s.id
          })()
        : (config.hosts.find((h) => h.id === s.id)?.name ?? s.id)
    subjects.push({
      key: `${s.kind}:${s.id}`,
      name,
      kind: s.kind === 'instance' ? 'service' : 'host',
      now: toneOf(current[`${s.kind}:${s.id}`] ?? 'unknown'),
      days,
      uptime: uptimeShare(days),
    })
  }
  return {
    title: sp.title ?? `${config.settings.title} status`,
    description: sp.description,
    subjects,
    days: sp.days,
    generatedAt: now,
  }
}
