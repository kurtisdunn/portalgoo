/**
 * Alerts (SPEC.md "Alerts"): rules in alerts.yaml turned into observations ("Server /srv is 92% full"), and a small
 * state machine that decides when to notify: once when a problem has lasted `for`, again every `repeat` while it
 * lasts, and once when it clears. Asleep subjects never fire. Non-urgent alerts that fire in quiet hours wait until
 * the quiet hours end, and are dropped if they clear before then. Pure code: the worker feeds it observations and
 * sends what it returns.
 */
import { parseDuration, type AlertRule, type AlertsConfig } from './config/schema'
import { formatValue, type Format } from './format'
import { diskHealth } from './hardware'
import { inScheduleWindow, type HostState, type ServiceStatus } from './status'

// ---------------------------------------------------------------------------------------------- observations

export interface Observation {
  /** Unique per rule and subject: "disk-full|server|/srv". */
  key: string
  ruleId: string
  /** The subject, in words: "Server /srv". */
  subject: string
  bad: boolean
  /** Asleep on purpose: never fires, and a firing alert stays as it is until the subject wakes. */
  asleep?: boolean
  /** Plain words for the message: "92% full (over 90%)". */
  words: string
}

export interface AlertHost {
  id: string
  name: string
  state: HostState
  metrics: Record<string, number>
  states: Record<string, string>
}

export interface AlertCard {
  kind: string
  title: string
  status: ServiceStatus
  summary: string
}

export interface AlertInstance {
  id: string
  name: string
  status: ServiceStatus
  detail?: string
}

export interface AlertInputs {
  hosts: AlertHost[]
  cards: AlertCard[]
  instances: AlertInstance[]
}

interface Reading {
  label: string
  value: number
  format: Format
}

const pct = (used: number | undefined, total: number | undefined) =>
  used != null && total != null && total > 0 ? (used / total) * 100 : undefined

/** Readings of a named metric or a metric key (with * for one part) from a host's snapshot. */
export function metricReadings(metric: string, m: Record<string, number>, states: Record<string, string> = {}): Reading[] {
  const one = (label: string, value: number | undefined, format: Format): Reading[] =>
    value == null || !Number.isFinite(value) ? [] : [{ label, value, format }]
  switch (metric) {
    case 'cpu':
      return one('CPU', m['cpu.percent'], 'percent')
    case 'ram': {
      const total = m['mem.total']
      const avail = m['mem.available']
      return one('RAM', total && avail != null ? ((total - avail) / total) * 100 : pct(m['mem.used'], total), 'percent')
    }
    case 'swap':
      return one('Swap', m['swap.used'], 'bytes')
    case 'load':
      return one('Load', m['cpu.load1'], 'number')
    case 'battery':
      return one('Battery', m['battery.percent'], 'percent')
    case 'temp': {
      const out = one('CPU', m['temp.cpu'], 'celsius')
      for (const d of diskHealth(m, states)) if (d.temp != null) out.push({ label: d.key, value: d.temp, format: 'celsius' })
      for (const k of Object.keys(m)) {
        const g = /^gpu\.(.+)\.temp$/.exec(k)?.[1]
        if (g) out.push({ label: states[`gpu.${g}.name`] ?? `GPU ${g}`, value: m[k]!, format: 'celsius' })
      }
      return out
    }
    case 'gpu':
      return Object.keys(m)
        .map((k) => /^gpu\.(.+)\.percent$/.exec(k)?.[1])
        .filter((g): g is string => !!g)
        .map((g) => ({ label: states[`gpu.${g}.name`] ?? `GPU ${g}`, value: m[`gpu.${g}.percent`]!, format: 'percent' as Format }))
    case 'disk':
      return Object.keys(m)
        .map((k) => /^disk\.(.+)\.total$/.exec(k)?.[1])
        .filter((d): d is string => !!d)
        .flatMap((d) => one(d, pct(m[`disk.${d}.used`], m[`disk.${d}.total`]), 'percent'))
    default: {
      const re = new RegExp(`^${metric.split('*').map((p) => p.replace(/[.+?^${}()|[\]\\/]/g, '\\$&')).join('[^.]+')}$`)
      return Object.keys(m)
        .filter((k) => re.test(k))
        .sort()
        .map((k) => ({ label: k, value: m[k]!, format: 'number' as Format }))
    }
  }
}

const UNIT_WORDS: Partial<Record<string, string>> = { disk: 'full', ram: 'used', cpu: 'busy', gpu: 'busy' }

function show(value: number, format: Format) {
  return format === 'number' ? (Number.isInteger(value) ? String(value) : value.toFixed(1)) : formatValue(value, format)
}

/** Every rule's observations. Rules whose subjects aren't reported produce nothing (nothing to alert about). */
export function observe(rules: AlertRule[], inputs: AlertInputs): Observation[] {
  const out: Observation[] = []
  for (const r of rules) {
    if ('metric' in r) {
      const limit = r.above ?? r.below!
      const over = r.above !== undefined
      for (const h of inputs.hosts) {
        if (r.hosts && !r.hosts.includes(h.id)) continue
        for (const x of metricReadings(r.metric, h.metrics, h.states)) {
          const bad = over ? x.value > limit : x.value < limit
          out.push({
            key: `${r.id}|${h.id}|${x.label}`,
            ruleId: r.id,
            subject: `${h.name} ${x.label}`,
            bad,
            asleep: h.state === 'asleep',
            words: `${show(x.value, x.format)}${UNIT_WORDS[r.metric] ? ` ${UNIT_WORDS[r.metric]}` : ''} (${over ? 'over' : 'under'} ${show(limit, x.format)})`,
          })
        }
      }
    } else if ('host' in r) {
      for (const h of inputs.hosts) {
        if (r.hosts && !r.hosts.includes(h.id)) continue
        const bad =
          r.host === 'silent'
            ? h.state === 'not-responding'
            : r.host === 'needs-a-look'
              ? h.state === 'needs-a-look'
              : h.state === 'not-responding' || h.state === 'needs-a-look'
        out.push({
          key: `${r.id}|${h.id}`,
          ruleId: r.id,
          subject: h.name,
          bad,
          asleep: h.state === 'asleep',
          words: h.state === 'not-responding' ? 'not responding' : h.state === 'needs-a-look' ? 'needs a look' : h.state,
        })
      }
    } else if ('health' in r) {
      const want = r.health.toLowerCase()
      for (const c of inputs.cards) {
        if (c.kind !== want && c.title.toLowerCase() !== want) continue
        out.push({
          key: `${r.id}|${c.kind}|${c.title}`,
          ruleId: r.id,
          subject: c.title,
          bad: c.status === 'down' || (r.level === 'degraded' && c.status === 'degraded'),
          words: c.summary,
        })
      }
    } else {
      for (const i of inputs.instances) {
        if (r.instances && !r.instances.includes(i.id)) continue
        out.push({
          key: `${r.id}|${i.id}`,
          ruleId: r.id,
          subject: i.name,
          bad: i.status === 'down' || (r.service === 'degraded' && i.status === 'degraded'),
          asleep: i.status === 'asleep',
          words: i.status === 'down' ? `down${i.detail ? `: ${i.detail}` : ''}` : i.status === 'degraded' ? `needs a look${i.detail ? `: ${i.detail}` : ''}` : i.status,
        })
      }
    }
  }
  return out
}

// ---------------------------------------------------------------------------------------------- state machine

export interface AlertState {
  /** Epoch seconds the problem started (bad since). */
  since: number
  firing: boolean
  /** When a message about it last went out; null while it waits for quiet hours to end. */
  notifiedAt: number | null
  subject: string
  words: string
  ruleId: string
}

export type AlertStates = Record<string, AlertState>

export interface Notice {
  kind: 'firing' | 'reminder' | 'cleared'
  key: string
  ruleId: string
  ruleName: string
  subject: string
  words: string
  urgent: boolean
  /** Channel ids; empty means every channel. */
  notify: string[]
  /** How long it has lasted, seconds. */
  lasted: number
}

export interface StepResult {
  states: AlertStates
  notices: Notice[]
  /** Firing or clearing happened, so the firing set must be stored (and an event written per change). */
  changed: { key: string; state: 'firing' | 'cleared'; subject: string; words: string; ruleId: string }[]
}

const DEFAULT_FOR = (r: AlertRule) => ('metric' in r || 'host' in r ? 300 : 0)

export function ruleFor(r: AlertRule) {
  return r.for ? parseDuration(r.for) : DEFAULT_FOR(r)
}

/** One evaluation. `now` in epoch seconds; `timeZone` for quiet hours. */
export function step(
  config: AlertsConfig,
  prev: AlertStates,
  observations: Observation[],
  now: number,
  timeZone?: string,
): StepResult {
  const rules = new Map(config.rules.map((r) => [r.id, r]))
  const states: AlertStates = {}
  const notices: Notice[] = []
  const changed: StepResult['changed'] = []
  const quiet = config.quietHours ? inScheduleWindow([config.quietHours], now, timeZone).inside : false
  const seen = new Set<string>()

  const notice = (kind: Notice['kind'], key: string, s: AlertState, r: AlertRule) =>
    notices.push({
      kind,
      key,
      ruleId: r.id,
      ruleName: r.name,
      subject: s.subject,
      words: s.words,
      urgent: r.urgent,
      notify: r.notify ?? [],
      lasted: now - s.since,
    })

  for (const o of observations) {
    const r = rules.get(o.ruleId)
    if (!r) continue
    seen.add(o.key)
    const old = prev[o.key]
    const held = (r2: AlertRule) => quiet && !r2.urgent
    if (o.asleep) {
      // Asleep on purpose: a firing alert stays as it is; a pending one starts over when it wakes.
      if (old?.firing) states[o.key] = old
      continue
    }
    if (!o.bad) {
      if (old?.firing) {
        changed.push({ key: o.key, state: 'cleared', subject: o.subject, words: o.words, ruleId: r.id })
        // Only say it cleared if anyone was told it fired.
        if (old.notifiedAt != null) notice('cleared', o.key, { ...old, words: o.words }, r)
      }
      continue
    }
    const s: AlertState = old
      ? { ...old, subject: o.subject, words: o.words }
      : { since: now, firing: false, notifiedAt: null, subject: o.subject, words: o.words, ruleId: r.id }
    if (!s.firing && now - s.since >= ruleFor(r)) {
      s.firing = true
      changed.push({ key: o.key, state: 'firing', subject: o.subject, words: o.words, ruleId: r.id })
      if (!held(r)) {
        s.notifiedAt = now
        notice('firing', o.key, s, r)
      }
    } else if (s.firing && s.notifiedAt == null && !held(r)) {
      // Fired during quiet hours and still going now they're over.
      s.notifiedAt = now
      notice('firing', o.key, s, r)
    } else if (s.firing && s.notifiedAt != null && !held(r)) {
      const repeat = r.repeat ?? config.repeat
      if (repeat && now - s.notifiedAt >= parseDuration(repeat)) {
        s.notifiedAt = now
        notice('reminder', o.key, s, r)
      }
    }
    states[o.key] = s
  }
  // Subjects that went away (a rule removed, a disk unmounted): cleared quietly.
  for (const [key, old] of Object.entries(prev))
    if (!seen.has(key) && old.firing)
      changed.push({ key, state: 'cleared', subject: old.subject, words: 'no longer reported', ruleId: old.ruleId })
  return { states, notices, changed }
}

/** Only the firing alerts, for storing between worker restarts (pending ones simply start over). */
export const firingOnly = (s: AlertStates): AlertStates =>
  Object.fromEntries(Object.entries(s).filter(([, v]) => v.firing))

// ---------------------------------------------------------------------------------------------- messages

export interface Message {
  title: string
  body: string
  urgent: boolean
  /** For webhooks: the notice as data. */
  notice: Notice
}

const lastedWords = (s: number) =>
  s < 90 ? 'just now' : s < 5400 ? `${Math.round(s / 60)} min` : s < 129600 ? `${Math.round(s / 3600)} h` : `${Math.round(s / 86400)} days`

export function message(n: Notice, site: { title: string; url?: string }): Message {
  const head =
    n.kind === 'cleared'
      ? `Resolved: ${n.subject}`
      : n.kind === 'reminder'
        ? `Still: ${n.subject}`
        : `${n.subject}`
  const title = `${head}: ${n.ruleName}`
  const lines = [
    n.kind === 'cleared' ? `${n.subject} is fine again (${n.words}) after ${lastedWords(n.lasted)}.` : `${n.subject}: ${n.words}.`,
    n.kind === 'reminder' ? `It has lasted ${lastedWords(n.lasted)}.` : null,
    site.url ? `${site.title}: ${site.url}` : site.title,
  ].filter(Boolean)
  return { title, body: lines.join('\n'), urgent: n.urgent, notice: n }
}
