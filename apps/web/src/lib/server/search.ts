import 'server-only'
import { healthCards, parseHealthWidget, type HealthCardConfig } from '@portalgoo/integrations/health'
import type { SearchCard, SearchData } from '@/lib/search'
import { currentLayout } from './dashboard'
import { effectiveConfig } from './discovery'
import { hostViews } from './hosts'
import { integrationRegistry } from './integrations'
import type { Runtime } from './runtime'
import { healthHosts } from './status'
import { tileService } from './tile-service'

/** Cards worked out from the snapshots alone; services and check cards call apps, so search leaves them out. */
const QUIET_CARDS = new Set<HealthCardConfig['type']>(['backups', 'power', 'mounts', 'metric'])
const TTL_MS = 3_000

const g = globalThis as unknown as { __portalgooSearch?: { at: number; data: Promise<SearchData> } }

/**
 * Everything search answers from (SPEC.md "Search: ask the homelab"): the hosts' snapshots, each tile's cached result
 * (never a fresh call to the app), and the quiet health cards. Shared for 3 s, so typing costs one gather.
 */
export function searchData(rt: Runtime): Promise<SearchData> {
  const s = g.__portalgooSearch
  if (s && Date.now() - s.at < TTL_MS) return s.data
  const data = gather(rt).catch((e) => {
    g.__portalgooSearch = undefined
    throw e
  })
  g.__portalgooSearch = { at: Date.now(), data }
  return data
}

async function gather(rt: Runtime): Promise<SearchData> {
  const [views, layout, config, tiles] = await Promise.all([hostViews(rt), currentLayout(), effectiveConfig(rt), tileService()])
  const hostOf = new Map((config?.integrations ?? []).map((i) => [i.id, i.host]))
  const resolved = (layout?.layout ?? []).flatMap((grp) => grp.tiles.map((t) => ({ t, group: grp.name })))
  const cached = await Promise.all(resolved.map(({ t }) => tiles.cachedTile(t.id).catch(() => null)))

  const cards: SearchCard[] = []
  const quiet = (config?.dashboard.widgets ?? [])
    .filter((w) => w.type === 'health')
    .flatMap((w) => {
      const p = parseHealthWidget(w)
      return p.ok ? p.cards.filter((c) => QUIET_CARDS.has(c.type)) : []
    })
  if (config && quiet.length)
    for (const c of await healthCards(quiet, {
      config,
      tiles,
      hosts: () => healthHosts(rt),
      nameOf: (type) => integrationRegistry().get(type)?.name,
    }))
      cards.push({ kind: c.kind, title: c.title, summary: c.summary, items: c.items })

  return {
    hosts: views.hosts.map((h) => ({
      id: h.id,
      name: h.name,
      role: h.role,
      state: h.state,
      pill: h.pill,
      reason: h.reason,
      agent: h.agent,
      metrics: h.snapshot?.metrics ?? {},
      states: h.snapshot?.states ?? {},
    })),
    tiles: resolved.map(({ t, group }, i) => {
      const r = cached[i]
      return {
        id: t.id,
        name: t.name,
        group,
        href: t.href,
        status: r?.status ?? 'unknown',
        detail: r?.detail,
        fields: (r?.fields ?? []).map((f) => ({ key: f.key, label: f.label, display: f.display })),
        host: t.integration ? hostOf.get(t.integration) : undefined,
      }
    }),
    links: [
      ...(config?.dashboard.footer ?? []).map((l) => ({ name: l.label, href: l.url })),
      ...views.hosts.flatMap((h) => h.links.map((l) => ({ name: `${h.name} ${l.label}`, href: l.url }))),
    ],
    cards,
  }
}
