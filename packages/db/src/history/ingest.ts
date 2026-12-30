import { capCardinality, type AgentEvent, type AgentRun, type IngestRequest } from '@portalgoo/core/agent-protocol'
import type { Connection } from '../connect'
import { insertIgnore } from '../helpers'
import { markLate } from './rollup'
import { seriesIds, writeEvents, type NewEvent } from './series'
import { getHostSnapshot, putHostSnapshot, type HostSnapshot } from './snapshots'

export interface IngestOptions {
  /** Server time, epoch seconds. */
  now: number
  /** Batches older than this (history.raw) can't be kept and are dropped. */
  rawRetentionSeconds: number
}

export interface IngestResult {
  samples: number
  /** Keys dropped by the cardinality cap (newest batch that hit it). */
  dropped: string[]
  /** Batches dropped for a timestamp too old or in the future. */
  rejectedBatches: number
  events: number
  /** True when this is the host's first data ever (Settings > Machines turns green). */
  first: boolean
}

/** A batch from further ahead than this is a wrong clock, not a buffered minute. */
const FUTURE_SLACK = 600

/** State keys whose changes are worth an event (SPEC.md "Protocol": container up/down, VM state, unit result, SMART verdict, RAID state). */
const EVENT_STATES: [RegExp, string][] = [
  [/^container\.(.+)\.state$/, 'container'],
  [/^vm\.(.+)\.state$/, 'vm'],
  [/^unit\.(.+)\.result$/, 'unit'],
  [/^smart\.(.+)\.status$/, 'disk'],
  [/^raid\.(.+)\.state$/, 'raid'],
]

/**
 * Stores one validated ingest request for a host (SPEC.md "Protocol", "Logging and write budget"):
 * - every batch's numbers in one multi-row insert into `samples_raw` (duplicates ignored, so a resend is safe);
 * - the snapshot replaced from the newest batch, once;
 * - events only for state changes that matter and for the agent's own events (sleeping, starting, stopping).
 */
export async function ingestAgentRequest(
  conn: Connection,
  hostId: string,
  req: IngestRequest,
  opts: IngestOptions,
): Promise<IngestResult> {
  const { now } = opts
  const source = { kind: 'host' as const, id: hostId }
  const oldest = now - opts.rawRetentionSeconds
  let rejectedBatches = 0
  let dropped: string[] = []
  const batches = [...req.batches]
    .sort((a, b) => a.ts - b.ts)
    .filter((b) => {
      const ok = b.ts >= oldest && b.ts <= now + FUTURE_SLACK
      if (!ok) rejectedBatches++
      return ok
    })
    .map((b) => {
      const c = capCardinality(b)
      if (c.dropped.length) dropped = c.dropped
      return c.batch
    })

  // Series rows are idempotent, so they're resolved outside the transaction (and the id cache never holds ids
  // from a rolled-back insert).
  const keys = new Set<string>()
  for (const b of batches) for (const k of Object.keys(b.metrics)) keys.add(k)
  const ids = await seriesIds.resolve(conn, source, [...keys], now)
  const rows: { series_id: number; ts: number; value: number }[] = []
  for (const b of batches)
    for (const [k, v] of Object.entries(b.metrics)) {
      const id = ids.get(k)
      if (id !== undefined) rows.push({ series_id: id, ts: b.ts, value: v })
    }

  const prev = await getHostSnapshot(conn, hostId)
  const events: NewEvent[] = []
  const restarted = req.events?.some((e) => e.kind === 'starting') ?? false

  // State changes, batch by batch, starting from the stored snapshot. A state seen for the first time isn't a change.
  let states: Record<string, string> = prev?.data.states ?? {}
  const last = batches.at(-1)
  const newest = last && (!prev || last.ts >= prev.ts) ? last : undefined
  for (const b of batches) {
    if (prev && b.ts < prev.ts) continue // a late resend: history only
    const next = b.states ?? states // a batch without states says nothing new about them
    for (const [key, to] of Object.entries(next)) {
      const from = states[key]
      if (from === undefined || from === to) continue
      for (const [re, kind] of EVENT_STATES) {
        const m = re.exec(key)
        if (m) events.push({ ts: b.ts, kind, data: { name: m[1], from, to } })
      }
    }
    states = next
  }
  const agentEvents = await newAgentEvents(conn, source, req.events ?? [])
  for (const e of agentEvents) {
    if (e.kind === 'run') {
      if (e.run) events.push({ ts: e.ts, kind: 'run', data: runData(e.run) })
      continue
    }
    events.push({ ts: e.ts, kind: e.kind, ...(e.action ? { data: e.action } : {}) })
  }

  // A sleep notice counts when it's at least as new as the newest batch in the same request (both on the agent's
  // clock). It's then stamped with the server's clock, so hostState() compares server times only. A notice queued
  // before a sleep and sent after waking, behind newer batches, is history only.
  const newestInRequest = batches.length ? batches[batches.length - 1]!.ts : null
  const sleepsNow = (req.events ?? []).some(
    (e) => e.kind === 'sleeping' && (newestInRequest == null || e.ts >= newestInRequest),
  )
  const sleepingAt = sleepsNow ? now : (prev?.sleepingAt ?? null)
  const data = { ...(prev?.data ?? { metrics: {}, states: {} }) }
  if (newest) {
    // Custom collectors run on their own schedule, so most batches don't carry them: their last numbers and words
    // stand until the next run (or an agent restart).
    const custom = <T>(o: Record<string, T>) =>
      restarted ? {} : Object.fromEntries(Object.entries(o).filter(([k]) => k.startsWith('custom.')))
    data.metrics = { ...custom(data.metrics), ...newest.metrics }
    data.states = newest.states ? { ...custom(data.states), ...newest.states } : data.states
  }
  data.agent = req.agent
  if (req.inventory && JSON.stringify(req.inventory) !== JSON.stringify(data.inventory)) {
    data.inventory = req.inventory
    data.inventoryAt = now
  }
  if (dropped.length || rejectedBatches) {
    data.warnings = { ...data.warnings }
    if (dropped.length) Object.assign(data.warnings, { droppedKeys: dropped.slice(0, 50), droppedAt: now })
    if (rejectedBatches) Object.assign(data.warnings, { rejectedBatches, rejectedAt: now })
  }
  const snapshot: HostSnapshot = {
    hostId,
    ts: newest?.ts ?? prev?.ts ?? 0,
    // Only a request that carries data counts as "heard from" for liveness; a bare sleep notice doesn't.
    receivedAt: batches.length ? now : (prev?.receivedAt ?? null),
    sleepingAt,
    data,
  }

  await conn.db.transaction().execute(async (trx) => {
    const t: Connection = { ...conn, db: trx }
    await insertIgnore(t, 'samples_raw', rows, ['series_id', 'ts'])
    await putHostSnapshot(t, snapshot)
    await writeEvents(t, source, events)
    if (batches.length) await markLate(t, batches[0]!.ts, now)
  })
  return {
    samples: rows.length,
    dropped,
    rejectedBatches,
    events: events.length,
    first: batches.length > 0 && prev?.receivedAt == null,
  }
}

/**
 * The agent's events that aren't stored yet: a request resent after a lost answer carries the same events, which
 * are told apart by kind and agent timestamp.
 */
/** A run event's stored data: the unit as `name` (like unit events), its duration, and the rest as sent. */
function runData(r: AgentRun) {
  const { unit, ...rest } = r
  return { name: unit, ...rest, durationSeconds: r.start > 0 ? Math.max(0, r.end - r.start) : null }
}

async function newAgentEvents(conn: Connection, source: { kind: 'host'; id: string }, list: AgentEvent[]) {
  // Two units can finish in the same second, so a run is known by its unit as well as its kind and time.
  const key = (kind: string, ts: number, unit?: string) => `${kind}:${ts}:${unit ?? ''}`
  const unique = [...new Map(list.map((e) => [`${key(e.kind, e.ts, e.run?.unit)}:${e.action?.id ?? ''}`, e])).values()]
  if (!unique.length) return []
  const stored = await conn.db
    .selectFrom('events')
    .select(['kind', 'ts', 'data'])
    .where('source_kind', '=', source.kind)
    .where('source_id', '=', source.id)
    .where('kind', 'in', [...new Set(unique.map((e) => e.kind))])
    .where('ts', 'in', [...new Set(unique.map((e) => e.ts))])
    .execute()
  const have = new Set(
    stored.map((r) => {
      let unit: string | undefined
      if (r.kind === 'run' && r.data) {
        try {
          unit = (JSON.parse(r.data) as { name?: string }).name
        } catch {
          unit = undefined
        }
      }
      return key(r.kind, Number(r.ts), unit)
    }),
  )
  return unique.filter((e) => !have.has(key(e.kind, e.ts, e.run?.unit)))
}
