import 'server-only'
import { timingSafeEqual, createHash } from 'node:crypto'
import { healthCards, parseHealthWidget, type HealthCard, type HealthHost } from '@portalgoo/integrations/health'
import type { Widget } from '@portalgoo/core/config'
import { effectiveConfig } from '@/lib/server/discovery'
import { apiGate, configuredHosts, hostViews } from '@/lib/server/hosts'
import { integrationRegistry, loadedPlugins } from '@/lib/server/integrations'
import type { Runtime } from '@/lib/server/runtime'
import { tileService } from '@/lib/server/tile-service'
import { buildInfo } from '@/lib/server/version'

/** A health widget's cards (SPEC.md "Health row"), for `GET /api/widgets/:index` and `GET /api/status.json`. */
export async function healthWidgetData(
  rt: Runtime,
  widget: Widget,
): Promise<{ cards: HealthCard[]; problems?: string[] }> {
  const config = await effectiveConfig(rt)
  const parsed = parseHealthWidget(widget)
  if (!config || !parsed.ok) return { cards: [], problems: parsed.ok ? [] : parsed.problems }
  const tiles = await tileService()
  const cards = await healthCards(parsed.cards, {
    config,
    tiles,
    nameOf: (type) => integrationRegistry().get(type)?.name,
    hosts: () => healthHosts(rt),
  })
  return { cards }
}

/** What the health cards know about each host, from the snapshots. */
export async function healthHosts(rt: Runtime): Promise<HealthHost[]> {
  const byId = new Map(configuredHosts(rt).map((h) => [h.id, h]))
  return (await hostViews(rt)).hosts.map((v) => ({
    host: byId.get(v.id)!,
    state: v.state,
    reason: v.reason,
    metrics: v.snapshot?.metrics ?? {},
    states: v.snapshot?.states ?? {},
  }))
}

/**
 * Who may read `GET /api/status.json`: viewers (or anyone with publicView), and tools holding PORTALGOO_STATUS_TOKEN as
 * `Authorization: Bearer <token>`, so a script like Hermes can read it without a session.
 */
export async function statusGate(req: Request): Promise<{ rt: Runtime; denied: Response | null }> {
  const token = process.env.PORTALGOO_STATUS_TOKEN
  const given = /^Bearer\s+(.+)$/i.exec(req.headers.get('authorization') ?? '')?.[1]?.trim()
  if (token && given) {
    const h = (s: string) => createHash('sha256').update(s).digest()
    const gate = await apiGate()
    if (timingSafeEqual(h(token), h(given))) return { rt: gate.rt, denied: null }
    return { rt: gate.rt, denied: Response.json({ error: 'That token is wrong.' }, { status: 401 }) }
  }
  return apiGate()
}

export interface StatusSummary {
  version: 1
  generatedAt: string
  portalgoo: { version: string; commit: string }
  hosts: Array<{
    id: string
    name: string
    state: string
    reason: string
    lastSeen: number | null
    metrics: Record<string, number>
    states: Record<string, string>
  }>
  integrations: Array<{
    id: string
    type: string
    name: string
    host: string | null
    status: string
    detail: string | null
    fields: Record<string, number | string | null>
    fetchedAt: number | null
  }>
  health: HealthCard[]
}

/**
 * A summary of everything Portalgoo watches, for other tools (SPEC.md "API"). Integration numbers come through the tile
 * cache, so a tool polling this costs the apps no more than an open dashboard does.
 */
export async function statusSummary(rt: Runtime): Promise<StatusSummary> {
  const config = await effectiveConfig(rt)
  const [views, tiles] = await Promise.all([hostViews(rt), tileService()])
  const integrations = await Promise.all(
    (config?.integrations ?? []).map(async (i) => {
      const r = await tiles.instanceStats(i.id).catch(() => null)
      return {
        id: i.id,
        type: i.type,
        name: i.name ?? integrationRegistry().get(i.type)?.name ?? i.id,
        host: i.host ?? null,
        status: r?.status ?? 'unknown',
        detail: r?.detail ?? null,
        fields: r?.fields ?? {},
        fetchedAt: r?.fetchedAt ?? null,
      }
    }),
  )
  const health: HealthCard[] = []
  // The built-in health widget's cards and those of plugin widgets that carry health cards.
  for (const w of config?.dashboard.widgets ?? [])
    if (w.type === 'health' || loadedPlugins().widgets.get(w.type)?.data === 'health')
      health.push(...(await healthWidgetData(rt, w)).cards)
  return {
    version: 1,
    generatedAt: new Date().toISOString(),
    portalgoo: buildInfo(),
    hosts: views.hosts.map((h) => ({
      id: h.id,
      name: h.name,
      state: h.state,
      reason: h.reason,
      lastSeen: h.lastSeen,
      metrics: h.snapshot?.metrics ?? {},
      states: h.snapshot?.states ?? {},
    })),
    integrations,
    health,
  }
}
