/**
 * The status model (SPEC.md "Status from integrations", "Host states", "Colour means something").
 *
 * Two vocabularies:
 * - ServiceStatus, for tiles, checks and health cards: up, degraded, down, asleep, unknown.
 * - HostState, for the fleet row and the machine view: up, needs-a-look, asleep, not-responding, unknown.
 *
 * Both map onto the four reserved status tokens (--status-up, -warn, -down, -asleep). "unknown" (no data yet) uses
 * the asleep token: grey, never red.
 */
import { formatDuration, formatTime, formatRelativeTime, toMs, type Instant } from './format'

export const SERVICE_STATUSES = ['up', 'degraded', 'down', 'asleep', 'unknown'] as const
export type ServiceStatus = (typeof SERVICE_STATUSES)[number]

export const HOST_STATES = ['up', 'needs-a-look', 'asleep', 'not-responding', 'unknown'] as const
export type HostState = (typeof HOST_STATES)[number]

/** The reserved theme tokens. Never used for chart series. */
export type StatusToken = '--status-up' | '--status-warn' | '--status-down' | '--status-asleep'
export type StatusTone = 'up' | 'warn' | 'down' | 'asleep'

/** A host that sent nothing for this long is silent (SPEC.md: 3 minutes). */
export const SILENCE_SECONDS = 180

const SERVICE_TONE: Record<ServiceStatus, StatusTone> = {
  up: 'up',
  degraded: 'warn',
  down: 'down',
  asleep: 'asleep',
  unknown: 'asleep',
}
const HOST_TONE: Record<HostState, StatusTone> = {
  up: 'up',
  'needs-a-look': 'warn',
  'not-responding': 'down',
  asleep: 'asleep',
  unknown: 'asleep',
}

export const toneOf = (s: ServiceStatus | HostState): StatusTone =>
  (SERVICE_TONE as Record<string, StatusTone>)[s] ?? HOST_TONE[s as HostState]
export const tokenOf = (s: ServiceStatus | HostState): StatusToken => {
  const t = toneOf(s)
  return `--status-${t}` as StatusToken
}

/** The word for the dot's tooltip and screen readers. */
export const STATUS_LABELS: Record<ServiceStatus | HostState, string> = {
  up: 'Up',
  degraded: 'Degraded',
  down: 'Down',
  asleep: 'Asleep',
  unknown: 'No data yet',
  'needs-a-look': 'Needs a look',
  'not-responding': 'Not responding',
}
export const statusLabel = (s: ServiceStatus | HostState) => STATUS_LABELS[s]

/** Worst first, for rolling several statuses into one (a health card, a group). */
const SEVERITY: Record<ServiceStatus, number> = { down: 4, degraded: 3, unknown: 2, asleep: 1, up: 0 }

/** The worst of several statuses: down, degraded, unknown, asleep, up. An empty list is unknown. */
/** systemd's Result= values, in plain words: "br-backup failed on its last run". */
const UNIT_RESULT: Record<string, string> = {
  'exit-code': 'failed on its last run',
  signal: 'was killed on its last run',
  'core-dump': 'crashed on its last run',
  timeout: 'timed out on its last run',
  watchdog: 'stopped answering on its last run',
  'start-limit-hit': "couldn't start (it failed too often)",
  resources: "couldn't start (out of resources)",
}

export function worstStatus(statuses: Iterable<ServiceStatus>): ServiceStatus {
  let worst: ServiceStatus | undefined
  for (const s of statuses) if (!worst || SEVERITY[s] > SEVERITY[worst]) worst = s
  return worst ?? 'unknown'
}

/**
 * A tile's status given its integration's result and the state of the host it runs on (`host:` on the instance).
 * A service on a host that's asleep shows asleep, not down: off on purpose is never red.
 */
export function tileStatus(service: ServiceStatus, hostState?: HostState): ServiceStatus {
  if (hostState === 'asleep' && (service === 'down' || service === 'unknown')) return 'asleep'
  return service
}

// ---------------------------------------------------------------------------------------------- schedules

export interface Schedule {
  /** "HH:MM-HH:MM" windows when the host is off on purpose, in the server's time zone. May cross midnight. */
  asleep?: string[]
  /** Any silence means asleep. */
  sleepsOnIdle?: boolean
}

const WINDOW = /^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/

function minutesIn(t: Instant, timeZone?: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone,
  }).formatToParts(toMs(t))
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0)
  return get('hour') * 60 + get('minute')
}

/**
 * Whether `t` falls inside any window, and when the window ends ("12:00"). Start is inclusive, end exclusive.
 * "22:00-06:00" crosses midnight; "00:00-24:00" is all day.
 */
export function inScheduleWindow(
  windows: readonly string[] | undefined,
  t: Instant,
  timeZone?: string,
): { inside: false } | { inside: true; until: string } {
  if (!windows?.length) return { inside: false }
  const m = minutesIn(t, timeZone)
  for (const w of windows) {
    const x = WINDOW.exec(w)
    if (!x) continue
    const start = Number(x[1]) * 60 + Number(x[2])
    const end = Number(x[3]) * 60 + Number(x[4])
    const inside = start <= end ? m >= start && m < end : m >= start || m < end
    if (inside) return { inside: true, until: `${x[3]}:${x[4]}` === '24:00' ? '00:00' : `${x[3]}:${x[4]}` }
  }
  return { inside: false }
}

// ---------------------------------------------------------------------------------------------- host state

export interface HostStateInput {
  now: Instant
  /** Hosts with `agent: false` are judged by ping alone. */
  agent: boolean
  schedule?: Schedule
  /** Epoch seconds of the last batch received (agent hosts). */
  lastSeen?: number | null
  /** Epoch seconds of the last `sleeping` event from the agent. */
  sleepingAt?: number | null
  /** Latest ping result (agentless hosts). */
  ping?: { ok: boolean; at: number } | null
  /** Reasons the host needs a look while up: from `hostWarnings()` plus anything else (RAID degraded). */
  warnings?: string[]
  timeZone?: string
}

export interface HostStateResult {
  state: HostState
  /** Why, in plain words, for the tooltip: "Asleep until 12:00", "Silent since 03:31", "Disk / is 93% full". */
  reason: string
  /** Set when asleep inside a schedule window. */
  asleepUntil?: string
}

/**
 * The rules from SPEC.md "Host states":
 * - Up: a batch in the last 3 minutes (and the agent hasn't said it went to sleep since).
 * - Asleep: silent and inside `schedule.asleep`, or `sleepsOnIdle`, or the agent sent `sleeping` after its last batch.
 * - Not responding: silent for 3 minutes and none of the above.
 * - Needs a look: up, with warnings.
 * - Unknown: never heard from (agent) or never pinged (agentless).
 */
export function hostState(input: HostStateInput): HostStateResult {
  const nowS = Math.floor(toMs(input.now) / 1000)
  const window = inScheduleWindow(input.schedule?.asleep, input.now, input.timeZone)
  const asleep = (lastHeard?: number | null): HostStateResult | undefined => {
    if (window.inside) return { state: 'asleep', reason: `Asleep until ${window.until}`, asleepUntil: window.until }
    if (input.schedule?.sleepsOnIdle)
      return {
        state: 'asleep',
        reason: lastHeard ? `Asleep, last seen ${formatRelativeTime(lastHeard, input.now)}` : 'Asleep',
      }
    return undefined
  }
  const up = (): HostStateResult =>
    input.warnings?.length
      ? { state: 'needs-a-look', reason: input.warnings.join('; ') }
      : { state: 'up', reason: 'Up' }

  if (!input.agent) {
    if (!input.ping) return { state: 'unknown', reason: 'Not pinged yet' }
    if (input.ping.ok) return up()
    return asleep() ?? { state: 'not-responding', reason: 'No answer to ping' }
  }

  const last = input.lastSeen ?? null
  if (input.sleepingAt != null && (last == null || input.sleepingAt >= last))
    return (
      (window.inside ? asleep(last) : undefined) ?? {
        state: 'asleep',
        reason: `Went to sleep ${formatRelativeTime(input.sleepingAt, input.now)}`,
      }
    )
  if (last == null) return asleep() ?? { state: 'unknown', reason: 'No data from the agent yet' }
  if (nowS - last < SILENCE_SECONDS) return up()
  return (
    asleep(last) ?? {
      state: 'not-responding',
      reason: `Silent since ${formatTime(last, { timeZone: input.timeZone })}`,
    }
  )
}

/**
 * The pill on a fleet card: "Up 3 days", "Asleep until 12:00", "Not responding", "Needs a look".
 * Pass the host's `uptime.seconds` for the up wording.
 */
export function hostPill(result: HostStateResult, uptimeSeconds?: number | null): string {
  switch (result.state) {
    case 'up':
      return uptimeSeconds != null && uptimeSeconds > 0 ? `Up ${formatDuration(uptimeSeconds)}` : 'Up'
    case 'asleep':
      return result.asleepUntil ? `Asleep until ${result.asleepUntil}` : 'Asleep'
    default:
      return STATUS_LABELS[result.state]
  }
}

// ---------------------------------------------------------------------------------------------- thresholds

/** Gauge colour bands from SPEC.md "Fleet row": yellow at 80%, red at 90%; temperature at 75 and 85 °C. */
export const THRESHOLDS = {
  percent: { warn: 80, down: 90 },
  celsius: { warn: 75, down: 85 },
} as const

export function gaugeTone(kind: 'percent' | 'celsius', value: number | null | undefined): StatusTone | 'none' {
  if (value == null || !Number.isFinite(value)) return 'none'
  const t = THRESHOLDS[kind]
  return value >= t.down ? 'down' : value >= t.warn ? 'warn' : 'up'
}

/**
 * Why an up host needs a look, from its latest snapshot (agent metric keys, SPEC.md "What it collects"):
 * a disk over 90% full, CPU temperature over 85 °C, a systemd unit whose last result failed.
 */
export function hostWarnings(snapshot: {
  metrics?: Record<string, number>
  states?: Record<string, string>
}): string[] {
  const out: string[] = []
  const m = snapshot.metrics ?? {}
  for (const [key, used] of Object.entries(m)) {
    const d = /^disk\.(.+)\.used$/.exec(key)
    if (!d) continue
    const total = m[`disk.${d[1]}.total`]
    if (total && total > 0) {
      const pct = (used / total) * 100
      if (pct > THRESHOLDS.percent.down) out.push(`Disk ${d[1]} is ${Math.round(pct)}% full`)
    }
  }
  const temp = m['temp.cpu']
  if (temp != null && temp > THRESHOLDS.celsius.down) out.push(`CPU at ${Math.round(temp)} °C`)
  for (const [key, value] of Object.entries(snapshot.states ?? {})) {
    const u = /^unit\.(.+)\.result$/.exec(key)
    if (u && value !== 'success' && value !== '') out.push(`${u[1]} ${UNIT_RESULT[value] ?? `ended with "${value}"`}`)
  }
  return out
}
