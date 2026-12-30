/**
 * "Ask the homelab" (SPEC.md "Search: ask the homelab"): one box that answers from what Portalgoo already knows. No AI
 * model: a small parser for names, states, comparisons and kinds, over the hosts' snapshots, the tiles' cached
 * results and the health cards. Pure code: the route gathers the data, the panel draws the answers.
 */
import { formatValue, type Format } from '@portalgoo/core/format'
import { diskHealth, gpus, raidHealth } from '@portalgoo/core/hardware'
import type { HostState, ServiceStatus } from '@portalgoo/core/status'
import { diskGauge, gaugeFor, mainDisk } from './host-gauges'

export type Tone = ServiceStatus | HostState

export interface SearchHost {
  id: string
  name: string
  role?: string | null
  state: HostState
  pill: string
  reason: string
  agent: boolean
  metrics: Record<string, number>
  states: Record<string, string>
}

export interface SearchTile {
  id: string
  name: string
  group: string
  href?: string
  status: ServiceStatus
  detail?: string
  fields: { key: string; label: string; display: string }[]
  /** Host id of the instance, when it runs on one. */
  host?: string
}

export interface SearchLink {
  name: string
  href: string
}

export interface SearchCard {
  kind: string
  title: string
  summary: string
  items: { name: string; status: ServiceStatus; detail?: string }[]
}

export interface SearchData {
  hosts: SearchHost[]
  tiles: SearchTile[]
  links: SearchLink[]
  /** Health cards that cost no app calls to work out (backups, power, mounts). */
  cards: SearchCard[]
}

export interface SearchAction {
  label: string
  href: string
  external?: boolean
}

export interface ListItem {
  key: string
  name: string
  status: Tone
  words: string
  value?: string
  href?: string
}

export type SearchAnswer =
  | {
      kind: 'thing'
      key: string
      title: string
      subtitle?: string
      status: Tone
      words: string
      stats: { label: string; value: string }[]
      actions: SearchAction[]
      /** A 24-hour sparkline the panel draws from the host's series. */
      spark?: { hostId: string; key: string; format: Format; label: string }
    }
  | { kind: 'list'; key: string; title: string; items: ListItem[]; empty: string }

export interface SearchResult {
  query: string
  /** How the box read the question, in words: "Disks over 80%". Empty for plain name matches. */
  understood: string
  answers: SearchAnswer[]
}

export const EXAMPLES = ['down', 'disk >80', 'backups'] as const

const MAX_MATCHES = 6

// ---------------------------------------------------------------------------------------------- matching

const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').trim()

/** 0 for no match; higher is better. Exact, prefix, word prefix, substring, then letters in order. */
export function matchScore(name: string, query: string): number {
  const n = norm(name)
  const q = norm(query)
  if (!q) return 0
  if (n === q) return 100
  if (n.startsWith(q)) return 80
  if (n.split(/[\s\-_./]+/).some((w) => w.startsWith(q))) return 60
  if (n.includes(q)) return 40
  let i = 0
  for (const ch of n) if (ch === q[i]) i++
  return i === q.length && q.length >= 3 ? 20 : 0
}

// ---------------------------------------------------------------------------------------------- words

const STATE_WORDS: Record<string, { want: 'down' | 'warn' | 'problems' | 'asleep' | 'silent' | 'ok'; title: string }> = {
  down: { want: 'down', title: 'Everything down' },
  broken: { want: 'down', title: 'Everything down' },
  failed: { want: 'down', title: 'Everything down' },
  warn: { want: 'warn', title: 'Everything that needs a look' },
  warning: { want: 'warn', title: 'Everything that needs a look' },
  warnings: { want: 'warn', title: 'Everything that needs a look' },
  degraded: { want: 'warn', title: 'Everything that needs a look' },
  'needs a look': { want: 'warn', title: 'Everything that needs a look' },
  problems: { want: 'problems', title: 'Everything wrong' },
  issues: { want: 'problems', title: 'Everything wrong' },
  wrong: { want: 'problems', title: 'Everything wrong' },
  "what's wrong": { want: 'problems', title: 'Everything wrong' },
  'whats wrong': { want: 'problems', title: 'Everything wrong' },
  'anything wrong': { want: 'problems', title: 'Everything wrong' },
  asleep: { want: 'asleep', title: 'Asleep' },
  sleeping: { want: 'asleep', title: 'Asleep' },
  silent: { want: 'silent', title: 'Not responding' },
  offline: { want: 'silent', title: 'Not responding' },
  'not responding': { want: 'silent', title: 'Not responding' },
  ok: { want: 'ok', title: 'Everything up' },
  up: { want: 'ok', title: 'Everything up' },
  healthy: { want: 'ok', title: 'Everything up' },
  fine: { want: 'ok', title: 'Everything up' },
}

type MetricName = 'cpu' | 'ram' | 'disk' | 'temp' | 'gpu' | 'load' | 'battery'

const METRIC_WORDS: Record<string, MetricName> = {
  cpu: 'cpu',
  processor: 'cpu',
  ram: 'ram',
  mem: 'ram',
  memory: 'ram',
  disk: 'disk',
  disks: 'disk',
  storage: 'disk',
  space: 'disk',
  temp: 'temp',
  temps: 'temp',
  temperature: 'temp',
  hot: 'temp',
  gpu: 'gpu',
  gpus: 'gpu',
  load: 'load',
  battery: 'battery',
}

const METRIC_TITLE: Record<MetricName, string> = {
  cpu: 'CPU',
  ram: 'RAM',
  disk: 'Disks',
  temp: 'Temperatures',
  gpu: 'GPUs',
  load: 'Load',
  battery: 'Batteries',
}

const OP_WORDS: Record<string, '>' | '<'> = {
  '>': '>',
  '>=': '>',
  over: '>',
  above: '>',
  'more than': '>',
  'greater than': '>',
  '<': '<',
  '<=': '<',
  under: '<',
  below: '<',
  'less than': '<',
}

const COMPARISON = new RegExp(
  `^(${Object.keys(METRIC_WORDS).join('|')})\\s*(>=|<=|>|<|over|above|more than|greater than|under|below|less than)\\s*(-?\\d+(?:\\.\\d+)?)\\s*(%|°c|°|c)?$`,
)

const KIND_WORDS: Record<string, 'backups' | 'power' | 'containers' | 'disks' | 'gpus' | 'hosts' | 'apps'> = {
  backup: 'backups',
  backups: 'backups',
  power: 'power',
  ups: 'power',
  batteries: 'power',
  container: 'containers',
  containers: 'containers',
  docker: 'containers',
  disks: 'disks',
  drives: 'disks',
  smart: 'disks',
  raid: 'disks',
  'disk health': 'disks',
  gpus: 'gpus',
  hosts: 'hosts',
  machines: 'hosts',
  servers: 'hosts',
  fleet: 'hosts',
  apps: 'apps',
  services: 'apps',
  tiles: 'apps',
}

// ---------------------------------------------------------------------------------------------- helpers

const problem = (s: Tone) => s === 'down' || s === 'not-responding' || s === 'degraded' || s === 'needs-a-look'
const isDown = (s: Tone) => s === 'down' || s === 'not-responding'
const isWarn = (s: Tone) => s === 'degraded' || s === 'needs-a-look'
const rank = (s: Tone) => (isDown(s) ? 0 : isWarn(s) ? 1 : s === 'unknown' ? 2 : s === 'asleep' ? 3 : 4)

const hostHref = (h: SearchHost, range?: string) => `/hosts/${encodeURIComponent(h.id)}${range ? `?range=${range}` : ''}`

const hostWords = (h: SearchHost) => (h.state === 'up' ? h.pill : h.reason || h.pill)

function hostStats(h: SearchHost) {
  const out: { label: string; value: string }[] = []
  for (const name of ['cpu', 'ram', 'disk', 'temp']) {
    const g = gaugeFor(name, h.metrics)
    if (g?.value != null) out.push({ label: g.label, value: formatValue(g.value, g.format) })
  }
  return out
}

type Thing = Extract<SearchAnswer, { kind: 'thing' }>

function hostAnswer(h: SearchHost, extra?: Partial<Thing>): SearchAnswer {
  return {
    kind: 'thing',
    key: `host:${h.id}`,
    title: h.name,
    subtitle: h.role ?? 'Host',
    status: h.state,
    words: hostWords(h),
    stats: hostStats(h),
    actions: [
      { label: 'Open machine view', href: hostHref(h) },
      ...(h.agent ? [{ label: 'CPU history, 7 days', href: hostHref(h, '7d') }] : []),
    ],
    ...extra,
  }
}

function tileAnswer(t: SearchTile, hosts: SearchHost[], extra?: Partial<Thing>): SearchAnswer {
  const host = t.host ? hosts.find((h) => h.id === t.host) : undefined
  return {
    kind: 'thing',
    key: `tile:${t.id}`,
    title: t.name,
    subtitle: [t.group, host ? `on ${host.name}` : null].filter(Boolean).join(', '),
    status: t.status,
    words: t.detail ?? statusWords(t.status),
    stats: t.fields.slice(0, 4).map((f) => ({ label: f.label, value: f.display })),
    actions: [
      ...(t.href ? [{ label: `Open ${t.name}`, href: t.href, external: true }] : []),
      ...(host ? [{ label: `Open ${host.name}`, href: hostHref(host) }] : []),
    ],
    ...extra,
  }
}

const statusWords = (s: Tone) =>
  ({
    up: 'Up',
    degraded: 'Needs a look',
    'needs-a-look': 'Needs a look',
    down: 'Down',
    'not-responding': 'Not responding',
    asleep: 'Asleep',
    unknown: 'Not checked yet',
  })[s]

/** Every thing with a status, as list items: hosts, tiles, and disks or arrays that aren't healthy. */
function everything(d: SearchData): ListItem[] {
  const items: ListItem[] = []
  for (const h of d.hosts) {
    items.push({ key: `host:${h.id}`, name: h.name, status: h.state, words: hostWords(h), href: hostHref(h) })
    for (const a of raidHealth(h.metrics, h.states))
      items.push({ key: `raid:${h.id}:${a.name}`, name: `${h.name} ${a.name}`, status: a.status, words: a.words, href: hostHref(h) })
    for (const k of diskHealth(h.metrics, h.states))
      if (k.status !== 'unknown')
        items.push({ key: `disk:${h.id}:${k.key}`, name: `${h.name} ${k.key}`, status: k.status, words: k.words, href: hostHref(h) })
  }
  for (const t of d.tiles)
    items.push({ key: `tile:${t.id}`, name: t.name, status: t.status, words: t.detail ?? statusWords(t.status), href: t.href })
  return items
}

const sortItems = (items: ListItem[]) => [...items].sort((a, b) => rank(a.status) - rank(b.status) || a.name.localeCompare(b.name))

// ---------------------------------------------------------------------------------------------- answers

function byState(d: SearchData, want: (typeof STATE_WORDS)[string]['want'], title: string): SearchAnswer {
  const all = everything(d)
  const keep = all.filter((i) => {
    switch (want) {
      case 'down':
        return isDown(i.status)
      case 'warn':
        return isWarn(i.status)
      case 'problems':
        return problem(i.status)
      case 'asleep':
        return i.status === 'asleep'
      case 'silent':
        return i.status === 'not-responding'
      case 'ok':
        return i.status === 'up' && !i.key.startsWith('disk:') && !i.key.startsWith('raid:')
    }
  })
  const empty = {
    down: 'Nothing is down.',
    warn: 'Nothing needs a look.',
    problems: 'Nothing is wrong.',
    asleep: 'Nothing is asleep.',
    silent: 'Every host is responding.',
    ok: 'Nothing is up yet.',
  }[want]
  return { kind: 'list', key: `state:${want}`, title, items: sortItems(keep), empty }
}

interface Reading {
  host: SearchHost
  label: string
  value: number
  format: Format
  key?: string
}

function readings(h: SearchHost, metric: MetricName): Reading[] {
  const m = h.metrics
  const one = (name: string, key?: string): Reading[] => {
    const g = gaugeFor(name, m)
    return g?.value != null ? [{ host: h, label: h.name, value: g.value, format: g.format, key }] : []
  }
  switch (metric) {
    case 'cpu':
      return one('cpu', 'cpu.percent')
    case 'ram':
      return one('ram', 'mem.used')
    case 'load':
      return one('load', 'cpu.load1')
    case 'battery':
      return one('battery', 'battery.percent')
    case 'temp': {
      const out = one('temp', 'temp.cpu').map((r) => ({ ...r, label: `${h.name} CPU` }))
      for (const g of gpus(m, h.states))
        if (g.temp != null) out.push({ host: h, label: `${h.name} ${g.name ?? `GPU ${g.id}`}`, value: g.temp, format: 'celsius' })
      for (const k of diskHealth(m, h.states))
        if (k.temp != null) out.push({ host: h, label: `${h.name} ${k.key}`, value: k.temp, format: 'celsius' })
      return out
    }
    case 'gpu':
      return gpus(m, h.states)
        .filter((g) => g.percent != null)
        .map((g) => ({ host: h, label: `${h.name} ${g.name ?? `GPU ${g.id}`}`, value: g.percent!, format: 'percent' as Format }))
    case 'disk':
      return Object.keys(m)
        .map((k) => /^disk\.(.+)\.total$/.exec(k)?.[1])
        .filter((x): x is string => !!x)
        .flatMap((mount) => {
          const g = diskGauge(m, mount, mount)
          return g.value != null ? [{ host: h, label: `${h.name} ${mount}`, value: g.value, format: 'percent' as Format }] : []
        })
  }
}

function toneFor(metric: MetricName, value: number): Tone {
  if (metric === 'temp') return value >= 85 ? 'down' : value >= 75 ? 'degraded' : 'up'
  // Same limits as the health row's disks card.
  if (metric === 'disk') return value >= 97 ? 'down' : value >= 90 ? 'degraded' : 'up'
  if (metric === 'ram' || metric === 'cpu' || metric === 'gpu')
    return value >= 90 ? 'down' : value >= 80 ? 'degraded' : 'up'
  if (metric === 'battery') return value < 20 ? 'down' : value < 40 ? 'degraded' : 'up'
  return 'up'
}

function comparison(d: SearchData, metric: MetricName, op: '>' | '<', n: number): SearchAnswer {
  const hit = d.hosts
    .filter((h) => h.state !== 'asleep' || metric === 'disk')
    .flatMap((h) => readings(h, metric))
    .filter((r) => (op === '>' ? r.value > n : r.value < n))
    .sort((a, b) => (op === '>' ? b.value - a.value : a.value - b.value))
  const unit = metric === 'temp' ? ' °C' : metric === 'load' ? '' : '%'
  const title = `${METRIC_TITLE[metric]} ${op === '>' ? 'over' : 'under'} ${n}${unit}`
  return {
    kind: 'list',
    key: `cmp:${metric}`,
    title,
    items: hit.map((r) => ({
      key: `${r.host.id}:${r.label}`,
      name: r.label,
      status: toneFor(metric, r.value),
      words: '',
      value: formatValue(r.value, r.format),
      href: hostHref(r.host),
    })),
    empty: `Nothing ${op === '>' ? 'over' : 'under'} ${n}${unit}.`,
  }
}

function kind(d: SearchData, k: (typeof KIND_WORDS)[string]): SearchAnswer {
  const card = (kinds: string[], title: string, empty: string): SearchAnswer => {
    const items = d.cards
      .filter((c) => kinds.includes(c.kind))
      .flatMap((c) => c.items.map((i, n) => ({ key: `${c.kind}:${n}:${i.name}`, name: i.name, status: i.status, words: i.detail ?? '' })))
    return { kind: 'list', key: `kind:${k}`, title, items: sortItems(items), empty }
  }
  switch (k) {
    case 'backups':
      return card(['backups'], 'Backups', 'No backups are reported. Add a backups card to the health widget.')
    case 'power':
      return card(['power'], 'Power', 'No batteries or UPSes are reported.')
    case 'containers': {
      const items: ListItem[] = d.hosts.flatMap((h) =>
        Object.entries(h.states)
          .map(([key, state]) => ({ name: /^container\.(.+)\.state$/.exec(key)?.[1], state }))
          .filter((c): c is { name: string; state: string } => !!c.name)
          .map((c) => {
            const cpu = h.metrics[`container.${c.name}.cpu_percent`]
            return {
              key: `ctr:${h.id}:${c.name}`,
              name: c.name,
              status: (c.state === 'running' ? 'up' : c.state === 'exited' || c.state === 'dead' ? 'down' : 'degraded') as Tone,
              words: `${c.state} on ${h.name}`,
              value: cpu != null ? `${formatValue(cpu, 'percent')} CPU` : undefined,
              href: hostHref(h),
            }
          }),
      )
      return { kind: 'list', key: 'kind:containers', title: 'Containers', items: sortItems(items), empty: 'No containers are reported.' }
    }
    case 'disks': {
      const items: ListItem[] = d.hosts.flatMap((h) => [
        ...raidHealth(h.metrics, h.states).map((a) => ({
          key: `raid:${h.id}:${a.name}`,
          name: `${h.name} ${a.name}`,
          status: a.status as Tone,
          words: a.words,
          href: hostHref(h),
        })),
        ...diskHealth(h.metrics, h.states).map((k) => ({
          key: `disk:${h.id}:${k.key}`,
          name: `${h.name} ${k.key}`,
          status: k.status as Tone,
          words: [k.words, k.model].filter(Boolean).join(', '),
          value: k.temp != null ? formatValue(k.temp, 'celsius') : undefined,
          href: hostHref(h),
        })),
      ])
      return {
        kind: 'list',
        key: 'kind:disks',
        title: 'Disk health',
        items: sortItems(items),
        empty: 'No disk health is reported. The agent reads it with smartctl (smartmontools).',
      }
    }
    case 'gpus': {
      const items: ListItem[] = d.hosts.flatMap((h) =>
        gpus(h.metrics, h.states).map((g) => ({
          key: `gpu:${h.id}:${g.id}`,
          name: `${h.name} ${g.name ?? `GPU ${g.id}`}`,
          status: (g.percent != null ? toneFor('gpu', g.percent) : 'unknown') as Tone,
          words: [g.powerWatts != null ? `${formatValue(g.powerWatts, 'number')} W` : null, g.temp != null ? formatValue(g.temp, 'celsius') : null]
            .filter(Boolean)
            .join(', '),
          value: g.percent != null ? formatValue(g.percent, 'percent') : undefined,
          href: hostHref(h),
        })),
      )
      return { kind: 'list', key: 'kind:gpus', title: 'GPUs', items, empty: 'No GPUs are reported.' }
    }
    case 'hosts':
      return {
        kind: 'list',
        key: 'kind:hosts',
        title: 'Hosts',
        items: sortItems(d.hosts.map((h) => ({ key: `host:${h.id}`, name: h.name, status: h.state, words: hostWords(h), href: hostHref(h) }))),
        empty: 'No hosts in hosts.yaml.',
      }
    case 'apps':
      return {
        kind: 'list',
        key: 'kind:apps',
        title: 'Apps',
        items: sortItems(d.tiles.map((t) => ({ key: `tile:${t.id}`, name: t.name, status: t.status, words: t.detail ?? statusWords(t.status), href: t.href }))),
        empty: 'No tiles on the dashboard.',
      }
  }
}

/** A host or tile name followed by a metric or field: "nas cpu", "plex streams". */
function nameAndMetric(d: SearchData, q: string): SearchAnswer[] {
  const words = q.split(/\s+/)
  if (words.length < 2) return []
  const out: SearchAnswer[] = []
  for (let cut = words.length - 1; cut >= 1 && !out.length; cut--) {
    const name = words.slice(0, cut).join(' ')
    const what = words.slice(cut).join(' ')
    const metric = METRIC_WORDS[what]
    const host = bestOf(d.hosts, (h) => matchScore(h.name, name) || matchScore(h.id, name), 60)
    if (host && metric) {
      const disk = metric === 'disk' ? mainDisk(host.metrics) : null
      const r = readings(host, metric)[0]
      const key =
        metric === 'disk' && disk ? `disk.${disk}.used` : metric === 'gpu' ? Object.keys(host.metrics).find((k) => /^gpu\..+\.percent$/.test(k)) : r?.key
      out.push(
        hostAnswer(host, {
          key: `host:${host.id}:${metric}`,
          title: `${host.name} ${METRIC_TITLE[metric].replace(/s$/, '')}`,
          words: r ? formatValue(r.value, r.format) : `${host.name} doesn't report ${METRIC_TITLE[metric].toLowerCase()}`,
          status: r ? toneFor(metric, r.value) : 'unknown',
          stats: [],
          ...(key && host.agent
            ? { spark: { hostId: host.id, key, format: metric === 'ram' || metric === 'disk' ? 'bytes' : (r?.format ?? 'number'), label: `${host.name} ${what}` } }
            : {}),
          actions: [{ label: 'Open machine view', href: hostHref(host) }],
        }),
      )
      continue
    }
    const tile = bestOf(d.tiles, (t) => matchScore(t.name, name), 60)
    const field = tile?.fields.find((f) => matchScore(f.label, what) >= 60 || matchScore(f.key, what) >= 60)
    if (tile && field)
      out.push(
        tileAnswer(tile, d.hosts, {
          key: `tile:${tile.id}:${field.key}`,
          title: `${tile.name} ${field.label.toLowerCase()}`,
          words: field.display,
          stats: [],
        }),
      )
  }
  return out
}

function bestOf<T>(list: T[], score: (x: T) => number, min: number): T | undefined {
  let best: T | undefined
  let top = 0
  for (const x of list) {
    const s = score(x)
    if (s > top) [best, top] = [x, s]
  }
  return top >= min ? best : undefined
}

function names(d: SearchData, q: string): SearchAnswer[] {
  const scored: { score: number; answer: SearchAnswer }[] = []
  for (const h of d.hosts) {
    const s = Math.max(matchScore(h.name, q), matchScore(h.id, q), h.role ? matchScore(h.role, q) / 2 : 0)
    if (s) scored.push({ score: s + 1, answer: hostAnswer(h) })
  }
  for (const t of d.tiles) {
    const s = Math.max(matchScore(t.name, q), matchScore(t.group, q) / 2)
    if (s) scored.push({ score: s, answer: tileAnswer(t, d.hosts) })
  }
  for (const l of d.links) {
    const s = matchScore(l.name, q)
    if (s)
      scored.push({
        score: s - 1,
        answer: {
          kind: 'thing',
          key: `link:${l.href}`,
          title: l.name,
          subtitle: 'Link',
          status: 'unknown',
          words: l.href.replace(/^https?:\/\//, ''),
          stats: [],
          actions: [{ label: `Open ${l.name}`, href: l.href, external: true }],
        },
      })
  }
  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_MATCHES)
    .map((x) => x.answer)
}

/** Answers a question. An empty one gives what needs attention now. */
export function answer(query: string, d: SearchData): SearchResult {
  const q = norm(query).replace(/\s+/g, ' ').replace(/\?$/, '')
  if (!q) {
    const a = byState(d, 'problems', 'Needs attention now')
    return { query, understood: '', answers: [{ ...a, empty: 'Nothing needs attention. Everything is up or asleep on purpose.' } as SearchAnswer] }
  }
  const state = STATE_WORDS[q]
  if (state) return { query, understood: state.title, answers: [byState(d, state.want, state.title)] }
  const cmp = COMPARISON.exec(q)
  if (cmp) {
    const a = comparison(d, METRIC_WORDS[cmp[1]!]!, OP_WORDS[cmp[2]!]!, Number(cmp[3]))
    return { query, understood: a.title, answers: [a] }
  }
  const k = KIND_WORDS[q]
  if (k) {
    const a = kind(d, k)
    return { query, understood: a.title, answers: [a] }
  }
  const metricOnly = METRIC_WORDS[q]
  if (metricOnly) {
    // "cpu" alone: every host's reading, highest first.
    const a = comparison(d, metricOnly, '>', -Infinity)
    const title = METRIC_TITLE[metricOnly]
    return { query, understood: title, answers: [{ ...(a as Extract<SearchAnswer, { kind: 'list' }>), title, empty: `No host reports ${title.toLowerCase()}.` }] }
  }
  const combined = nameAndMetric(d, q)
  if (combined.length) return { query, understood: combined[0]!.title, answers: combined }
  return { query, understood: '', answers: names(d, q) }
}
