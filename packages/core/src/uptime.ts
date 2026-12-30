/**
 * Uptime history for the status page (SPEC.md "Status page"): per-day bars from state changes. A host's changes are
 * its `state` events; a service's are `status` events the worker writes while it's listed. Time before the first
 * known state is "no data", and time asleep on purpose counts neither for nor against.
 */
export type UptimeTone = 'up' | 'degraded' | 'down' | 'asleep' | 'unknown'

export interface Change {
  /** Epoch seconds. */
  ts: number
  to: UptimeTone
}

export interface UptimeDay {
  /** Start of the day, epoch seconds (UTC midnight). */
  from: number
  /** The worst state seen that day. */
  tone: UptimeTone
  /** Share of the known, awake time that was up (degraded counts as up), 0 to 1; null without any. */
  up: number | null
  /** Seconds down that day. */
  downSeconds: number
}

const DAY = 86400
const RANK: Record<UptimeTone, number> = { down: 4, degraded: 3, up: 2, asleep: 1, unknown: 0 }

/** Maps host states and service statuses to the status page's five tones. */
export function toneOf(state: string): UptimeTone {
  switch (state) {
    case 'up':
      return 'up'
    case 'degraded':
    case 'needs-a-look':
      return 'degraded'
    case 'down':
    case 'not-responding':
      return 'down'
    case 'asleep':
      return 'asleep'
    default:
      return 'unknown'
  }
}

/**
 * Days ending today. `before` is the state at the start of the window (the last change before it), `changes` the
 * changes inside it, oldest first, and `now` closes the last segment.
 */
export function uptimeDays(before: UptimeTone, changes: Change[], now: number, days: number): UptimeDay[] {
  const end = Math.floor(now / DAY) * DAY + DAY
  const start = end - days * DAY
  const segs: { from: number; to: number; tone: UptimeTone }[] = []
  let cur = before
  let at = start
  for (const c of [...changes].sort((a, b) => a.ts - b.ts)) {
    if (c.ts <= start) {
      cur = c.to
      continue
    }
    if (c.ts > now) break
    segs.push({ from: at, to: c.ts, tone: cur })
    cur = c.to
    at = c.ts
  }
  segs.push({ from: at, to: Math.min(now, end), tone: cur })

  const out: UptimeDay[] = []
  for (let d = start; d < end; d += DAY) {
    let up = 0
    let known = 0
    let down = 0
    let tone: UptimeTone = 'unknown'
    for (const s of segs) {
      const a = Math.max(s.from, d)
      const b = Math.min(s.to, d + DAY, now)
      if (b <= a) continue
      if (RANK[s.tone] > RANK[tone]) tone = s.tone
      if (s.tone === 'up' || s.tone === 'degraded') (up += b - a), (known += b - a)
      if (s.tone === 'down') (down += b - a), (known += b - a)
    }
    out.push({ from: d, tone, up: known ? up / known : null, downSeconds: down })
  }
  return out
}

/** Overall uptime over the days with data, 0 to 1, or null. */
export function uptimeShare(days: UptimeDay[]): number | null {
  let up = 0
  let known = 0
  for (const d of days) {
    if (d.up == null) continue
    known += 1
    up += d.up
  }
  return known ? up / known : null
}
