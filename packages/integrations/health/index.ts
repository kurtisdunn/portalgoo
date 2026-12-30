/**
 * The `health` widget's server side (SPEC.md "Health row"): up to four cards, each saying in plain words what's
 * happening and turning yellow or red by its rules.
 *
 * - services: every integration instance and every check tile, through the tile service's cache.
 * - backups: systemd units reported by host agents (`unit.<name>.result`, `.last_run`) or any metric holding the
 *   epoch seconds of the last good backup (a custom collector reading restic, for example).
 * - power: hosts with a battery (`battery.on_ac`, `battery.percent`) and UPS metrics from custom collectors.
 * - mounts: disks a host agent should report (`disk.<path>.total`), and how full they are; plus any disk failing its
 *   SMART check or wearing out, and any degraded software RAID array (smart.*, raid.*), on the same hosts.
 * - check: a plain HTTP, TCP or ping check. metric: a threshold on any host metric.
 *
 * Hosts that are asleep on purpose are never counted against a card: their items show grey and the words say so.
 */
import { mountKey } from '@portalgoo/core/agent-protocol'
import { diskHealth, raidHealth } from '@portalgoo/core/hardware'
import { parseDuration, type PortalgooConfig, type Host } from '@portalgoo/core/config'
import { formatPercent, formatRelativeTime, formatTime } from '@portalgoo/core/format'
import { worstStatus, tileStatus, type HostState, type ServiceStatus } from '@portalgoo/core/status'
import { z } from 'zod'
import type { CheckSpec } from '../src/checks'
import type { Result, TileService } from '../src/tiles'

// ---------------------------------------------------------------------------------------------- config

const duration = z.string().regex(/^\d+(s|m|h|d|w)$/, 'Use a number and a unit, like 26h or 2d')
const check = z
  .object({ http: z.string().url().optional(), tcp: z.string().optional(), ping: z.string().optional() })
  .strict()
  .refine((c) => [c.http, c.tcp, c.ping].filter(Boolean).length === 1, 'Give exactly one of http, tcp or ping')

const servicesCard = z
  .object({
    type: z.literal('services'),
    name: z.string().default('Services'),
    include: z.array(z.string()).optional().describe('Only these integration ids (and check tile names)'),
    exclude: z.array(z.string()).default([]).describe('Leave these integration ids (or check tile names) out'),
    hosts: z
      .union([z.boolean(), z.array(z.string())])
      .optional()
      .describe(
        'Count machines too: true for every host in hosts.yaml, or a list of host ids. Asleep ones never count',
      ),
  })
  .strict()

const backupSource = z.union([
  z
    .object({
      host: z.string(),
      unit: z.string().describe('A systemd unit the host agent reports (units: in its config)'),
      name: z.string().optional().describe('Shown instead of the unit name: "Server to the NAS"'),
    })
    .strict(),
  z
    .object({
      host: z.string(),
      metric: z.string().describe('A metric holding the epoch seconds of the last good backup: custom.restic.last'),
      name: z.string().optional(),
    })
    .strict(),
])
const backupsCard = z
  .object({
    type: z.literal('backups'),
    name: z.string().default('Backups'),
    sources: z.array(backupSource).default([]).describe('Default: every unit.* the agents report'),
    maxAge: duration.default('26h').describe('Older than this is late (yellow); twice this is red'),
  })
  .strict()

const powerCard = z
  .object({
    type: z.literal('power'),
    name: z.string().default('Power'),
    hosts: z.array(z.string()).optional().describe('Hosts whose battery counts. Default: every host with one'),
    ups: z
      .array(
        z
          .object({
            host: z.string(),
            name: z.string().default('UPS'),
            onBattery: z.string().describe('Metric that is 1 on battery: custom.ups.on_battery'),
            charge: z.string().optional().describe('Metric with the charge in %: custom.ups.charge'),
          })
          .strict(),
      )
      .default([]),
    lowBattery: z.number().min(0).max(100).default(20).describe('Charge below this on battery is red'),
  })
  .strict()

const mountsCard = z
  .object({
    type: z.literal('mounts'),
    name: z.string().default('Mounts'),
    mounts: z
      .array(
        z
          .object({
            host: z.string(),
            path: z.string(),
            name: z.string().optional(),
            servedBy: z
              .string()
              .optional()
              .describe('The host the share comes from: while it sleeps, the mount reads asleep, not missing'),
          })
          .strict(),
      )
      .default([])
      .describe('Default: every disk the agents report'),
    warnAt: z.number().min(1).max(100).default(90).describe('Percent full that turns the card yellow'),
    downAt: z.number().min(1).max(100).default(97).describe('Percent full that turns it red'),
    diskHealth: z
      .boolean()
      .default(true)
      .describe('Also list disks failing SMART or wearing out, and degraded RAID arrays, on the same hosts'),
  })
  .strict()

const checkCard = z.object({ type: z.literal('check'), name: z.string(), check }).strict()

const metricCard = z
  .object({
    type: z.literal('metric'),
    name: z.string(),
    host: z.string(),
    key: z.string().describe('A metric key: custom.raid.degraded, temp.cpu'),
    warnAbove: z.number().optional(),
    downAbove: z.number().optional(),
    warnBelow: z.number().optional(),
    downBelow: z.number().optional(),
    unit: z.string().optional().describe('Word after the number in the summary'),
  })
  .strict()

export const healthCard = z.discriminatedUnion('type', [
  servicesCard,
  backupsCard,
  powerCard,
  mountsCard,
  checkCard,
  metricCard,
])
export type HealthCardConfig = z.output<typeof healthCard>

const KINDS = ['services', 'backups', 'power', 'mounts'] as const

/**
 * The widget's options in dashboard.yaml: `cards: [services, backups]` or full card objects. The same `cards:` drive
 * the built-in `health` widget and plugin widgets that declare `data: 'health'`.
 */
export const healthWidget = z.looseObject({
  type: z.string(),
  cards: z
    .array(z.union([z.enum(KINDS), healthCard]))
    .max(4, 'The health row shows up to four cards')
    .default(['services']),
})

export function parseHealthWidget(
  w: unknown,
): { ok: true; cards: HealthCardConfig[] } | { ok: false; problems: string[] } {
  const r = healthWidget.safeParse(w)
  const type = typeof (w as { type?: unknown })?.type === 'string' ? (w as { type: string }).type : 'health'
  if (!r.success)
    return {
      ok: false,
      problems: r.error.issues.map(
        (i) =>
          `dashboard.yaml, ${type} widget, ${i.path.join('.') || 'cards'}: ${
            i.code === 'invalid_union'
              ? 'use services, backups, power or mounts, or a card with type services, backups, power, mounts, check or metric'
              : i.message
          }`,
      ),
    }
  return { ok: true, cards: r.data.cards.map((c) => (typeof c === 'string' ? healthCard.parse({ type: c }) : c)) }
}

// ---------------------------------------------------------------------------------------------- response

export interface HealthItem {
  name: string
  status: ServiceStatus
  /** Plain words for the item: "failed 6 hours ago", "on battery, 82%". */
  detail?: string
}

export interface HealthCard {
  kind: HealthCardConfig['type']
  title: string
  status: ServiceStatus
  /** The card's one line: "All 17 up", "2 down: Sonarr, Plex". */
  summary: string
  items: HealthItem[]
  /** When the card was worked out, epoch ms. */
  checkedAt: number
}

export interface HealthResponse {
  cards: HealthCard[]
  /** Config problems with the widget, for admins. */
  problems?: string[]
}

/** What the health cards need to know about a host. */
export interface HealthHost {
  host: Host
  state: HostState
  /** The host's state in words, "Asleep until 12:00"; used for asleep items. */
  reason?: string
  metrics: Record<string, number>
  states: Record<string, string>
}

export interface HealthDeps {
  config: PortalgooConfig
  tiles: Pick<TileService, 'instanceStats' | 'checkStatus'>
  hosts: () => Promise<HealthHost[]>
  /** Epoch ms. */
  now?: () => number
  timeZone?: string
  /** The display name of an integration type ("Home Assistant"), for instances without a `name`. */
  nameOf?: (type: string) => string | undefined
}

// ---------------------------------------------------------------------------------------------- cards

const list = (names: string[], max = 3) =>
  names.length <= max ? names.join(', ') : `${names.slice(0, max).join(', ')} and ${names.length - max} more`

/**
 * The summary for a card from its items: "All 4 up", "2 down: Sonarr, Plex", "1 needs a look: NZBGet", and with both
 * kinds of problem just the counts, "2 down, 1 needs a look" (the card's list names them). Asleep items
 * are mentioned, never counted as problems.
 */
export function summarise(items: HealthItem[], words: { ok: string; empty: string }): string {
  if (!items.length) return words.empty
  const by = (s: ServiceStatus) => items.filter((i) => i.status === s).map((i) => i.name)
  const down = by('down')
  const degraded = by('degraded')
  const asleep = by('asleep')
  const unknown = by('unknown')
  const parts: string[] = []
  // Names only when one kind of problem: with both, the headline would run on, and the list under it names them.
  const named = !(down.length && degraded.length)
  if (down.length) parts.push(`${down.length} down${named ? `: ${list(down)}` : ''}`)
  if (degraded.length)
    parts.push(`${degraded.length} need${degraded.length === 1 ? 's' : ''} a look${named ? `: ${list(degraded)}` : ''}`)
  if (!parts.length) {
    const ok = items.length - asleep.length - unknown.length
    if (ok === 1 && items.length === 1) parts.push(words.ok[0]!.toUpperCase() + words.ok.slice(1))
    else parts.push(ok === items.length ? `All ${ok} ${words.ok}` : `${ok} of ${items.length} ${words.ok}`)
  }
  if (asleep.length) parts.push(`${asleep.length} asleep`)
  if (unknown.length && (down.length || degraded.length || items.length > unknown.length))
    parts.push(`${unknown.length} not checked yet`)
  else if (unknown.length === items.length) return 'Not checked yet'
  return parts.join(', ')
}

function card(
  kind: HealthCardConfig['type'],
  title: string,
  items: HealthItem[],
  summary: string,
  at: number,
): HealthCard {
  return {
    kind,
    title,
    status: items.length ? worstStatus(items.map((i) => i.status)) : 'unknown',
    summary,
    items,
    checkedAt: at,
  }
}

const hostFor = (hosts: HealthHost[], id: string) => hosts.find((h) => h.host.id === id)

/** A host that's off on purpose makes its items asleep; one never heard from makes them unknown. */
function hostGate(h: HealthHost | undefined, id: string): { status: ServiceStatus; detail: string } | null {
  if (!h) return { status: 'unknown', detail: `No host "${id}" in hosts.yaml` }
  if (h.state === 'asleep')
    return {
      status: 'asleep',
      detail: h.reason && h.reason !== 'Asleep' ? `${h.host.name}: ${h.reason}` : `${h.host.name} is asleep`,
    }
  if (h.state === 'unknown') return { status: 'unknown', detail: `No data from ${h.host.name} yet` }
  if (h.state === 'not-responding') return { status: 'down', detail: `${h.host.name} isn't responding` }
  return null
}

async function servicesCardOf(c: z.output<typeof servicesCard>, d: HealthDeps, hosts: HealthHost[], at: number) {
  const keep = (id: string) => (!c.include || c.include.includes(id)) && !c.exclude.includes(id)
  const items: HealthItem[] = []
  const results = await Promise.all(
    d.config.integrations.filter((i) => keep(i.id)).map(async (i) => ({ i, r: await d.tiles.instanceStats(i.id) })),
  )
  for (const { i, r } of results) {
    if (!r) continue
    const host = i.host ? hostFor(hosts, i.host) : undefined
    const status = tileStatus(r.status, host?.state)
    items.push({
      name: i.name ?? d.nameOf?.(i.type) ?? i.id,
      status,
      ...(r.detail && status !== 'up' ? { detail: r.detail } : {}),
    })
  }
  const checks = d.config.dashboard.groups.flatMap((g) => g.tiles).filter((t) => !t.integration && t.check)
  const checked = await Promise.all(
    checks
      .filter((t) => keep(t.name ?? ''))
      .map(async (t) => ({ t, r: (await d.tiles.checkStatus(t.check as CheckSpec, t.name)) as Result })),
  )
  for (const { t, r } of checked)
    items.push({
      name: t.name ?? 'Check',
      status: r.status,
      ...(r.detail && r.status !== 'up' ? { detail: r.detail } : {}),
    })
  if (c.hosts)
    for (const h of hosts) {
      if (Array.isArray(c.hosts) && !c.hosts.includes(h.host.id)) continue
      const gate = hostGate(h, h.host.id)
      if (gate?.status === 'asleep') continue // asleep on purpose: not counted as up or down
      items.push(
        gate
          ? { name: h.host.name, ...gate }
          : { name: h.host.name, status: h.state === 'needs-a-look' ? 'degraded' : 'up' },
      )
    }
  return card('services', c.name, items, summarise(items, { ok: 'up', empty: 'No services set up' }), at)
}

function backupsCardOf(c: z.output<typeof backupsCard>, d: HealthDeps, hosts: HealthHost[], at: number) {
  const nowS = Math.floor(at / 1000)
  const maxAge = parseDuration(c.maxAge)
  const sources = c.sources.length
    ? c.sources
    : hosts.flatMap((h) =>
        [
          ...new Set(
            [...Object.keys(h.states), ...Object.keys(h.metrics)]
              .filter((k) => k.startsWith('unit.'))
              // The unit name is everything between "unit." and the last part: names keep their dots.
              .map((k) => k.slice('unit.'.length).replace(/\.(result|last_run|next_run)$/, ''))
              .filter((u) => u.length > 0),
          ),
        ].map((unit) => ({ host: h.host.id, unit, name: undefined as string | undefined })),
      )
  const fmt = { timeZone: d.timeZone }
  const items: HealthItem[] = sources.map((s) => {
    const h = hostFor(hosts, s.host)
    const name = s.name ?? ('unit' in s ? s.unit : s.metric.replace(/^custom\./, ''))
    const gate = hostGate(h, s.host)
    const metrics = h?.metrics ?? {}
    const key = 'unit' in s ? `unit.${unitKey(s.unit)}` : null
    const last = 'unit' in s ? metrics[`${key}.last_run`] : metrics[s.metric]
    const result = key ? h?.states[`${key}.result`] : undefined
    const when = typeof last === 'number' && last > 0 ? last : null
    const ago = when ? formatRelativeTime(when, nowS, fmt) : null
    // A host that's asleep on purpose is never red: its backup shows grey, with the words still saying how it went.
    const asleep = gate !== null && gate.status === 'asleep'
    const item = (status: ServiceStatus, detail: string): HealthItem => ({
      name,
      status: asleep && status !== 'up' ? 'asleep' : status,
      detail,
    })
    if (!when && gate) return { name, ...gate }
    if (result && result !== 'success')
      return item('down', `${result === 'exit-code' ? 'failed' : result}${ago ? ` ${ago}` : ''}`)
    if (!when) return item('unknown', 'No run reported yet')
    const age = nowS - when
    const words = `last ran ${ago} (${formatTime(when, fmt)})`
    if (age > 2 * maxAge) return item('down', `late: ${words}`)
    if (age > maxAge) return item('degraded', `late: ${words}`)
    return item('up', words)
  })
  const fine = items.filter((i) => i.status === 'up')
  let summary = summarise(items, { ok: 'fine', empty: 'No backups reported' })
  if (fine.length === items.length && items.length) {
    const newest = Math.min(
      ...sources.map((s) => {
        const h = hostFor(hosts, s.host)
        const v = 'unit' in s ? h?.metrics[`unit.${unitKey(s.unit)}.last_run`] : h?.metrics[s.metric]
        return typeof v === 'number' ? nowS - v : Infinity
      }),
    )
    summary = `${items.length === 1 ? 'Fine' : `All ${items.length} fine`}, last ${formatRelativeTime(nowS - newest, nowS, fmt)}`
  }
  return card('backups', c.name, items, summary, at)
}

function powerCardOf(c: z.output<typeof powerCard>, hosts: HealthHost[], at: number) {
  const items: HealthItem[] = []
  const battery = hosts.filter((h) => 'battery.on_ac' in h.metrics && (!c.hosts || c.hosts.includes(h.host.id)))
  for (const h of battery) {
    const gate = hostGate(h, h.host.id)
    if (gate) {
      items.push({ name: h.host.name, ...gate })
      continue
    }
    const pct = h.metrics['battery.percent']
    const charge = typeof pct === 'number' ? `, ${formatPercent(pct)}` : ''
    const onBattery = h.metrics['battery.on_ac'] === 0
    items.push(
      onBattery
        ? {
            name: h.host.name,
            status: typeof pct === 'number' && pct < c.lowBattery ? 'down' : 'degraded',
            detail: `on battery${charge}`,
          }
        : { name: h.host.name, status: 'up', detail: `on mains${charge}` },
    )
  }
  for (const u of c.ups) {
    const h = hostFor(hosts, u.host)
    const gate = hostGate(h, u.host)
    if (gate) {
      items.push({ name: u.name, ...gate })
      continue
    }
    const ob = h!.metrics[u.onBattery]
    const pct = u.charge ? h!.metrics[u.charge] : undefined
    const charge = typeof pct === 'number' ? `, ${formatPercent(pct)}` : ''
    if (typeof ob !== 'number') items.push({ name: u.name, status: 'unknown', detail: `${u.onBattery} not reported` })
    else if (ob)
      items.push({
        name: u.name,
        status: typeof pct === 'number' && pct < c.lowBattery ? 'down' : 'degraded',
        detail: `on battery${charge}`,
      })
    else items.push({ name: u.name, status: 'up', detail: `on mains${charge}` })
  }
  const onBattery = items.filter((i) => i.detail?.startsWith('on battery'))
  const awake = items.filter((i) => i.status !== 'asleep' && i.status !== 'unknown')
  let summary = summarise(items, { ok: 'on mains', empty: 'No batteries reported' })
  // Every awake machine on battery at once is a power cut, not a laptop off its charger.
  if (onBattery.length >= 2 && onBattery.length === awake.length) {
    summary = `Power cut? All ${onBattery.length} on battery`
    for (const i of onBattery) i.status = 'down'
  } else if (onBattery.length && !items.some((i) => i.status === 'down'))
    summary = `${list(onBattery.map((i) => i.name))} on battery`
  return card('power', c.name, items, summary, at)
}

const diskKeys = (metrics: Record<string, number>) =>
  Object.keys(metrics)
    .filter((k) => k.startsWith('disk.') && k.endsWith('.total'))
    .map((k) => k.slice(5, -6))

function mountsCardOf(c: z.output<typeof mountsCard>, hosts: HealthHost[], at: number) {
  const wanted = c.mounts.length
    ? c.mounts
    : hosts.flatMap((h) =>
        diskKeys(h.metrics).map((path) => ({
          host: h.host.id,
          path,
          name: undefined,
          servedBy: undefined as string | undefined,
        })),
      )
  const items: HealthItem[] = wanted.map((m) => {
    const h = hostFor(hosts, m.host)
    const name =
      m.name ?? (h && wanted.filter((w) => w.path === m.path).length > 1 ? `${h.host.name} ${m.path}` : m.path)
    const gate = hostGate(h, m.host)
    if (gate) return { name, ...gate }
    const source = m.servedBy ? hostFor(hosts, m.servedBy) : undefined
    const sourceGate = m.servedBy ? hostGate(source, m.servedBy) : null
    const key = `disk.${mountKey(m.path)}`
    const total = h!.metrics[`${key}.total`]
    const used = h!.metrics[`${key}.used`]
    if (typeof total !== 'number' || total <= 0)
      return sourceGate?.status === 'asleep'
        ? { name, ...sourceGate }
        : { name, status: 'down', detail: `not mounted on ${h!.host.name}` }
    const pct = typeof used === 'number' ? (used / total) * 100 : null
    if (pct === null) return { name, status: 'up', detail: 'mounted' }
    const words = `${formatPercent(pct, { decimals: 0 })} full`
    return { name, status: pct >= c.downAt ? 'down' : pct >= c.warnAt ? 'degraded' : 'up', detail: words }
  })
  // Disk health: only problems are listed, so a healthy fleet still reads "All 6 mounted".
  if (c.diskHealth !== false)
    for (const id of [...new Set(wanted.map((w) => w.host))]) {
      const h = hostFor(hosts, id)
      if (!h || hostGate(h, id)) continue
      for (const a of raidHealth(h.metrics, h.states))
        if (a.status !== 'up') items.push({ name: `${h.host.name} ${a.name}`, status: a.status, detail: a.words })
      for (const d of diskHealth(h.metrics, h.states))
        if (d.status === 'down' || d.status === 'degraded')
          items.push({ name: `${h.host.name} ${d.key}`, status: d.status, detail: d.words })
    }
  const missing = items.filter((i) => i.detail?.startsWith('not mounted'))
  let summary = summarise(items, { ok: 'mounted', empty: 'No disks reported' })
  if (missing.length) summary = `${missing.length} missing: ${list(missing.map((i) => i.name))}`
  return card('mounts', c.name, items, summary, at)
}

async function checkCardOf(c: z.output<typeof checkCard>, d: HealthDeps, at: number) {
  const r = await d.tiles.checkStatus(c.check as CheckSpec, c.name)
  const item: HealthItem = { name: c.name, status: r.status, ...(r.detail ? { detail: r.detail } : {}) }
  const summary =
    r.status === 'up' ? 'Up' : r.status === 'unknown' ? (r.detail ?? 'Not checked yet') : (r.detail ?? 'Down')
  return card('check', c.name, [item], summary, at)
}

function metricCardOf(c: z.output<typeof metricCard>, hosts: HealthHost[], at: number) {
  const h = hostFor(hosts, c.host)
  const gate = hostGate(h, c.host)
  if (gate) return card('metric', c.name, [{ name: c.name, ...gate }], gate.detail, at)
  const v = h!.metrics[c.key]
  if (typeof v !== 'number')
    return card(
      'metric',
      c.name,
      [{ name: c.name, status: 'unknown', detail: `${c.key} not reported` }],
      `${c.key} not reported`,
      at,
    )
  const shown = `${Number.isInteger(v) ? v : v.toFixed(1)}${c.unit ? ` ${c.unit}` : ''}`
  const status: ServiceStatus =
    (c.downAbove !== undefined && v > c.downAbove) || (c.downBelow !== undefined && v < c.downBelow)
      ? 'down'
      : (c.warnAbove !== undefined && v > c.warnAbove) || (c.warnBelow !== undefined && v < c.warnBelow)
        ? 'degraded'
        : 'up'
  return card('metric', c.name, [{ name: c.name, status, detail: shown }], shown, at)
}

/** Works out every card of one health widget. Never throws: a card that fails says so. */
export async function healthCards(cards: HealthCardConfig[], d: HealthDeps): Promise<HealthCard[]> {
  const at = (d.now ?? Date.now)()
  const needHosts = cards.some((c) => c.type !== 'check')
  const hosts = needHosts ? await d.hosts().catch(() => [] as HealthHost[]) : []
  return Promise.all(
    cards.map(async (c): Promise<HealthCard> => {
      try {
        switch (c.type) {
          case 'services':
            return await servicesCardOf(c, d, hosts, at)
          case 'backups':
            return backupsCardOf(c, d, hosts, at)
          case 'power':
            return powerCardOf(c, hosts, at)
          case 'mounts':
            return mountsCardOf(c, hosts, at)
          case 'check':
            return await checkCardOf(c, d, at)
          case 'metric':
            return metricCardOf(c, hosts, at)
        }
      } catch (e) {
        return card(c.type, c.name, [], `Couldn't work this out: ${(e as Error).message}`, at)
      }
    }),
  )
}

// The agent's key rules (agent/internal/collect MountKey, protocol SanitizeName), so configured names find the keys
// the agent reports: each run of other characters becomes one "_", then a length cap.
/** "/Volumes/Backup (Old)" to "/Volumes/Backup_Old_". */
export { mountKey }
/** "br-backup.service" to "br-backup"; "foo bar" to "foo_bar". */
export const unitKey = (unit: string) =>
  unit
    .replace(/\.(service|timer)$/, '')
    .replace(/[^A-Za-z0-9_.:@-]+/g, '_')
    .slice(0, 100)
