import { parseDuration, type IntegrationInstance } from '@portalgoo/core/config'
import {
  createCtx,
  createMemoryCache,
  errorMessage,
  safeFetchStats,
  type AnyIntegration,
  type InstanceCache,
  type IntegrationRegistry,
  type Stats,
} from '@portalgoo/core/integration'
import type { Logger } from '@portalgoo/core/log'
import { writeSamplesMany, type Source } from '@portalgoo/db'
import type { Job, JobContext } from '../worker'

/**
 * Integration history (SPEC.md "Metrics history", M4): every `polling.integrationHistory`, fetch stats for each
 * instance that keeps history and store the kept keys under source kind `instance`. Fields are one series each;
 * `perItem` keys become one series per item (`database_sizes.app`). One multi-row insert per cycle. Only changes
 * are logged: history pausing for an instance (down, bad config, missing secret) and resuming.
 *
 * Stats come through the same contract the tile service uses (registry.parseInstance, createCtx, safeFetchStats),
 * so no integration code is repeated here.
 */
export interface HistoryDeps {
  registry: (ctx: JobContext) => IntegrationRegistry
  secret: (name: string) => Promise<string | null>
  /** Underlying fetch for integrations (tests). */
  fetch?: typeof fetch
  /** Per instance, from the start of its poll (default 20 s). */
  timeoutMs?: number
  /** Instances polled at once (default 6). */
  concurrency?: number
}

/** How often the job looks at the clock; the real interval is `polling.integrationHistory`. */
export const HISTORY_TICK = 15

export function integrationHistoryJob(deps: HistoryDeps): Job {
  const poller = createHistoryPoller(deps)
  const stopper = new AbortController()
  let current: Promise<unknown> | null = null
  let last = 0
  return {
    name: 'integration-history',
    everySeconds: HISTORY_TICK,
    runAtStart: true,
    async run(ctx) {
      if (stopper.signal.aborted) return
      const every = parseDuration(ctx.config.current.config?.settings.polling.integrationHistory ?? '60s')
      const now = Math.floor(Date.now() / 1000)
      if (now - last < every - HISTORY_TICK / 2) return
      last = now
      current = poller.cycle(ctx, now, stopper.signal)
      try {
        await current
      } finally {
        current = null
      }
    },
    /**
     * Cuts the cycle in progress short: polls still running are cancelled, the ones that finished are written
     * (so the minute isn't lost), and the job waits for that write before the connection closes.
     */
    async stop() {
      stopper.abort()
      await current?.catch(() => {})
    },
  }
}

const CONCURRENCY = 6
const TIMEOUT_MS = 20_000

export function createHistoryPoller(deps: HistoryDeps) {
  const caches = new Map<string, { sig: string; cache: InstanceCache }>()
  const paused = new Map<string, string>() // instance id -> reason, while history isn't being written

  function cacheFor(id: string, sig: string) {
    const e = caches.get(id)
    if (e?.sig === sig) return e.cache
    const cache = createMemoryCache()
    caches.set(id, { sig, cache })
    return cache
  }

  /** Forgets an instance that isn't polled any more (no history kept, removed), without a log line. */
  const forget = (id: string) => paused.delete(id)

  function noteState(log: Logger, inst: IntegrationInstance, reason: string | null) {
    const prev = paused.get(inst.id)
    const name = inst.name ?? inst.id
    if (reason == null) {
      if (prev !== undefined) log.info({ instance: inst.id }, `History for ${name} resumed`)
      paused.delete(inst.id)
    } else if (prev !== reason) {
      if (prev === undefined) log.warn({ instance: inst.id }, `History for ${name} paused: ${reason}`)
      paused.set(inst.id, reason)
    }
  }

  async function poll(
    ctx: JobContext,
    registry: IntegrationRegistry,
    inst: IntegrationInstance,
    signal: AbortSignal,
  ): Promise<Record<string, number> | null> {
    // Once the poll was given up (its deadline, or the worker stopping), its outcome no longer counts: the
    // caller has already recorded the timeout, and a late answer mustn't flip the instance back.
    const note = (log: Logger, i: IntegrationInstance, reason: string | null) => {
      if (!signal.aborted) noteState(log, i, reason)
    }
    const def = registry.get(inst.type)
    if (!def?.history || !Object.keys(def.history).length) {
      forget(inst.id)
      return null
    }
    const parsed = registry.parseInstance(inst)
    if (!parsed.ok) {
      note(ctx.log, inst, `integrations.yaml: ${parsed.problems.join('; ')}`)
      return null
    }
    if (!parsed.history.length) {
      forget(inst.id)
      return null
    }
    const secrets: Record<string, string> = {}
    for (const [opt, name] of Object.entries(parsed.secretNames)) {
      let v: string | null
      try {
        v = await deps.secret(name)
      } catch (e) {
        note(ctx.log, inst, `couldn't read the secret "${name}" (${errorMessage(e)})`)
        return null
      }
      if (v == null) {
        note(ctx.log, inst, `the secret "${name}" isn't set`)
        return null
      }
      secrets[opt] = v
    }
    const c = createCtx({
      instanceId: parsed.id,
      definition: def,
      options: parsed.options,
      secrets,
      log: ctx.log,
      cache: cacheFor(parsed.id, JSON.stringify(inst)),
      signal,
      fetch: deps.fetch,
    })
    const stats = await safeFetchStats(def, c)
    if (stats.status === 'down') {
      note(ctx.log, inst, stats.detail ?? 'down')
      return null
    }
    note(ctx.log, inst, null)
    return historyMetrics(def, parsed.history, stats)
  }

  return {
    /** One cycle: poll every instance that keeps history, then one insert. Returns rows offered. */
    async cycle(ctx: JobContext, now: number, stop?: AbortSignal): Promise<number> {
      const config = ctx.config.current.config
      if (!config) return 0
      const registry = deps.registry(ctx)
      const instances = config.integrations
      const timeoutMs = deps.timeoutMs ?? TIMEOUT_MS
      const entries: { source: Source; ts: number; metrics: Record<string, number> }[] = []
      let next = 0
      await Promise.all(
        Array.from({ length: Math.min(deps.concurrency ?? CONCURRENCY, instances.length) }, async () => {
          while (next < instances.length && !stop?.aborted) {
            const inst = instances[next++]!
            // Each poll has its own deadline. The signal tells the integration to stop; the race makes sure an
            // integration that ignores it can't hold the cycle.
            const ac = new AbortController()
            let timer: NodeJS.Timeout | undefined
            const onStop = () => ac.abort(new Error('worker stopping'))
            stop?.addEventListener('abort', onStop, { once: true })
            const deadline = new Promise<never>((_, reject) => {
              timer = setTimeout(
                () => ac.abort(new Error(`no answer after ${Math.round(timeoutMs / 1000)} s`)),
                timeoutMs,
              )
              ac.signal.addEventListener('abort', () => reject(ac.signal.reason), { once: true })
            })
            const m = await Promise.race([poll(ctx, registry, inst, ac.signal), deadline])
              .catch((e) => {
                if (!stop?.aborted) noteState(ctx.log, inst, errorMessage(e)) // a shutdown isn't a pause
                return null
              })
              .finally(() => {
                clearTimeout(timer)
                stop?.removeEventListener('abort', onStop)
              })
            if (m && Object.keys(m).length)
              entries.push({ source: { kind: 'instance', id: inst.id }, ts: now, metrics: m })
          }
        }),
      )
      for (const id of [...paused.keys()]) if (!instances.some((i) => i.id === id)) paused.delete(id)
      return entries.length ? writeSamplesMany(ctx.conn, entries, now) : 0
    },
    /** Instances whose history is paused, for tests and a future settings view. */
    paused: () => [...paused.keys()].sort(),
  }
}

/** Item names become key segments: anything outside the key alphabet turns into "_". */
export const itemKey = (s: string) => s.replace(/[^A-Za-z0-9_.:@/-]+/g, '_').slice(0, 120) || '_'

/** The numbers to keep from one fetch: kept fields as they are, perItem keys one per item. */
export function historyMetrics(def: AnyIntegration, keep: string[], stats: Stats): Record<string, number> {
  const out: Record<string, number> = {}
  for (const key of keep) {
    const h = def.history?.[key]
    if (!h) continue
    if (h.perItem) {
      for (const [item, v] of Object.entries(stats.items?.[key] ?? {}))
        if (typeof v === 'number' && Number.isFinite(v)) out[`${key}.${itemKey(item)}`] = v
    } else {
      const v = stats.fields[key]
      if (typeof v === 'number' && Number.isFinite(v)) out[key] = v
    }
  }
  return out
}
