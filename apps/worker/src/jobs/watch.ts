import { firingOnly, message, observe, step, type AlertInputs, type AlertStates } from '@portalgoo/core/alerts'
import type { PortalgooConfig } from '@portalgoo/core/config'
import type { IntegrationRegistry } from '@portalgoo/core/integration'
import type { Logger } from '@portalgoo/core/log'
import type { HostState, ServiceStatus } from '@portalgoo/core/status'
import { getHostSnapshots, getState, hostLiveness, setState, writeEventsMany, type Source } from '@portalgoo/db'
import { healthCards, parseHealthWidget } from '@portalgoo/integrations/health'
import { channelsFor, send, type NotifyDeps } from '@portalgoo/integrations/notify'
import { createTileService, type TileService } from '@portalgoo/integrations/tiles'
import type { Job, JobContext } from '../worker'

/**
 * Every minute (SPEC.md "Alerts", "Status page"):
 * - alert rules from alerts.yaml, evaluated from the snapshots, host states, health cards and instance statuses;
 *   only firing and clearing are written (an `alert` event each, and the firing set in jobs_state) and logged;
 * - the status of every instance and host on the status page, written as a `status` event when first seen and
 *   whenever it changes, so the page's uptime bars start where the record starts.
 * Apps are only called when a rule or the status page needs them, through a tile service of the worker's own (the
 * same 15 s cache rules as the web's).
 */
export interface WatchDeps {
  registry: (ctx: JobContext) => IntegrationRegistry
  secret: (name: string) => Promise<string | null>
  /** Channel senders (tests). */
  notify?: Pick<NotifyDeps, 'fetch' | 'mailer'>
  /** Integration fetch (tests). */
  fetch?: typeof fetch
  publicUrl?: string
  timeZone?: string
}

const ALERT_STATE = 'alerts.firing'
const STATUS_STATE = 'status.services'

export function watchJob(deps: WatchDeps): Job {
  const w = createWatcher(deps)
  return { name: 'watch', everySeconds: 60, runAtStart: true, run: (ctx) => w.run(ctx, Math.floor(Date.now() / 1000)) }
}

export function createWatcher(deps: WatchDeps) {
  let tiles: TileService | null = null
  let tileConfig: () => PortalgooConfig | null = () => null
  let hostStates = new Map<string, HostState>()
  let alertStates: AlertStates | null = null
  let statuses: Record<string, string> | null = null
  /** Channel id -> last send error, so a failing channel is logged when it starts and stops failing. */
  const failing = new Map<string, string>()

  function tileService(ctx: JobContext): TileService {
    tileConfig = () => ctx.config.current.config
    tiles ??= createTileService({
      registry: deps.registry(ctx),
      config: () => tileConfig(),
      secret: deps.secret,
      log: ctx.log,
      hostState: (id) => hostStates.get(id),
      fetch: deps.fetch,
    })
    return tiles
  }

  async function run(ctx: JobContext, now: number): Promise<void> {
    const config = ctx.config.current.config
    if (!config) return
    const alerts = config.alerts
    const rules = alerts?.rules ?? []
    const statusIds = config.settings.statusPage?.enabled ? config.settings.statusPage.services : []
    const statusHosts = config.settings.statusPage?.enabled ? config.settings.statusPage.hosts : []
    if (!rules.length && !statusIds.length && !statusHosts.length && !alertStates) {
      alertStates ??= loadJson<AlertStates>(await getState(ctx.conn, ALERT_STATE)) ?? {}
      if (!Object.keys(alertStates).length) return
    }

    // Hosts: the same states the dashboard shows.
    const snaps = await getHostSnapshots(ctx.conn)
    const hosts = config.hosts.map((h) => {
      const s = snaps.get(h.id)
      const l = hostLiveness(h, s, now, { timeZone: deps.timeZone })
      return { id: h.id, name: h.name, state: l.state, metrics: s?.data.metrics ?? {}, states: s?.data.states ?? {} }
    })
    hostStates = new Map(hosts.map((h) => [h.id, h.state]))
    const t = tileService(ctx)
    const nameOf = (id: string) => {
      const i = config.integrations.find((x) => x.id === id)
      return i?.name ?? (i ? (deps.registry(ctx).get(i.type)?.name ?? id) : id)
    }

    // Instances: those a service rule or the status page needs, polled once each.
    const wanted = new Set<string>(statusIds)
    for (const r of rules)
      if ('service' in r) for (const i of r.instances ?? config.integrations.map((x) => x.id)) wanted.add(i)
    const results = new Map<string, { status: ServiceStatus; detail?: string }>()
    await Promise.all(
      [...wanted].map(async (id) => {
        const r = await t.instanceStats(id).catch(() => null)
        if (r) results.set(id, { status: r.status, detail: r.detail })
      }),
    )

    // Health cards, only when a rule asks about one.
    const cards: AlertInputs['cards'] = []
    if (rules.some((r) => 'health' in r))
      for (const w of config.dashboard.widgets.filter((x) => x.type === 'health')) {
        const p = parseHealthWidget(w)
        if (!p.ok) continue
        for (const c of await healthCards(p.cards, {
          config,
          tiles: t,
          now: () => now * 1000,
          timeZone: deps.timeZone,
          nameOf: (type) => deps.registry(ctx).get(type)?.name,
          hosts: async () =>
            hosts.map((h) => ({ host: config.hosts.find((x) => x.id === h.id)!, state: h.state, metrics: h.metrics, states: h.states })),
        }))
          cards.push({ kind: c.kind, title: c.title, status: c.status, summary: c.summary })
      }

    const events: { source: Source; event: { ts: number; kind: string; data?: unknown } }[] = []

    // Status page: each listed instance's and host's status, when first seen and when it changes.
    if (statusIds.length || statusHosts.length) {
      statuses ??= loadJson<Record<string, string>>(await getState(ctx.conn, STATUS_STATE)) ?? {}
      let changed = false
      const note = (source: Source, s: string | undefined) => {
        const key = `${source.kind}:${source.id}`
        if (!s || s === 'unknown' || statuses![key] === s) return
        events.push({ source, event: { ts: now, kind: 'status', data: { from: statuses![key] ?? null, to: s } } })
        statuses![key] = s
        changed = true
      }
      for (const id of statusIds) note({ kind: 'instance', id }, results.get(id)?.status)
      for (const id of statusHosts) note({ kind: 'host', id }, hostStates.get(id))
      if (changed) await setState(ctx.conn, STATUS_STATE, JSON.stringify(statuses))
    }

    // Alerts.
    alertStates ??= loadJson<AlertStates>(await getState(ctx.conn, ALERT_STATE)) ?? {}
    const inputs: AlertInputs = {
      hosts,
      cards,
      instances: [...results].map(([id, r]) => ({ id, name: nameOf(id), status: r.status, detail: r.detail })),
    }
    const conf = alerts ?? { channels: [], rules: [] }
    const result = step(conf, alertStates, observe(conf.rules, inputs), now, deps.timeZone)
    alertStates = result.states
    for (const c of result.changed) {
      events.push({
        source: { kind: 'alert', id: c.ruleId },
        event: { ts: now, kind: 'alert', data: { key: c.key, state: c.state, subject: c.subject, words: c.words } },
      })
      const rule = conf.rules.find((r) => r.id === c.ruleId)
      if (c.state === 'firing') ctx.log.warn({ alert: c.ruleId }, `Alert: ${rule?.name ?? c.ruleId}: ${c.subject}, ${c.words}`)
      else ctx.log.info({ alert: c.ruleId }, `Alert cleared: ${rule?.name ?? c.ruleId}: ${c.subject}`)
    }
    if (result.changed.length) await setState(ctx.conn, ALERT_STATE, JSON.stringify(firingOnly(alertStates)))
    if (events.length) await writeEventsMany(ctx.conn, events)

    const site = { title: config.settings.title, url: deps.publicUrl }
    for (const n of result.notices) {
      const m = message(n, site)
      for (const ch of channelsFor(conf.channels, n.notify)) {
        const r = await send(ch, m, { secret: deps.secret, ...deps.notify })
        noteChannel(ctx.log, ch.id, r.ok ? '' : r.error)
      }
    }
  }

  function noteChannel(log: Logger, id: string, error: string) {
    const prev = failing.get(id) ?? ''
    if (prev === error) return
    if (error) log.warn({ channel: id }, `Alert channel "${id}" failed: ${error}`)
    else log.info({ channel: id }, `Alert channel "${id}" is working again`)
    if (error) failing.set(id, error)
    else failing.delete(id)
  }

  return { run }
}

function loadJson<T>(text: string | null): T | null {
  if (!text) return null
  try {
    return JSON.parse(text) as T
  } catch {
    return null
  }
}
