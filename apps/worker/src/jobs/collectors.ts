import { parseDuration } from '@portalgoo/core/config'
import { errorMessage } from '@portalgoo/core/integration'
import type { Collector, CollectorCtx, LoadedPlugins } from '@portalgoo/core/plugin'
import { migratePlugins, writeEventsMany, writeSamplesMany, type NewEvent, type Source } from '@portalgoo/db'
import type { Job, JobContext } from '../worker'

/**
 * Plugin collectors (SPEC.md "Plugins"): each enabled plugin's collectors run on their own `every`, one run at a
 * time each. Whatever a run writes through its CollectorCtx is held and stored when the run ends, in one insert
 * for samples and one for events. A run gets an AbortSignal that fires when its time is up (its `every`, at most
 * 5 minutes) or the worker stops (after a 5 s grace). One that ignores the signal is let go
 * and can run again. Failures are logged when a collector starts failing and when it recovers.
 */
export const COLLECTOR_TICK = 5
const MAX_RUN_MS = 5 * 60_000
export const STOP_GRACE_MS = 5_000

type Running = Collector & { plugin: string }

export function collectorsJob(plugins: (ctx: JobContext) => LoadedPlugins, now: () => number = Date.now): Job {
  const next = new Map<string, number>()
  const busy = new Set<string>()
  let migrated = ''
  const inflight = new Set<Promise<void>>()
  /** Runs that were let go but haven't ended: no new run starts beside one, so hung runs can't pile up. */
  const strays = new Map<string, Promise<unknown>>()
  const strayLogged = new Set<string>()
  const failing = new Set<string>()
  const stopper = new AbortController()

  async function runOne(ctx: JobContext, c: Running) {
    const name = `${c.plugin}/${c.id}`
    const startedMs = now()
    const started = Math.floor(startedMs / 1000)
    const every = parseDuration(c.every) * 1000
    const ac = new AbortController()
    const timer = setTimeout(() => ac.abort(new Error(`${name} ran out of time`)), Math.min(every, MAX_RUN_MS))
    const onStop = () => ac.abort(new Error('Worker stopping'))
    stopper.signal.addEventListener('abort', onStop, { once: true })
    const samples: { source: Source; ts: number; metrics: Record<string, number> }[] = []
    const events: { source: Source; event: NewEvent }[] = []
    let open = true // writes after the run was let go are dropped: its results are already stored
    const cctx: CollectorCtx = {
      log: ctx.log.child({ collector: name }),
      signal: ac.signal,
      now: started,
      async writeSamples(source, metrics, ts) {
        if (open) samples.push({ source, ts: ts ?? started, metrics: { ...metrics } })
      },
      async writeEvent(source, kind, data, ts) {
        if (open) events.push({ source, event: { ts: ts ?? started, kind, data } })
      },
    }
    // The signal asks the collector to stop; the race lets go of one that ignores it, so it can run again.
    const cancelled = new Promise<never>((_, reject) => {
      if (ac.signal.aborted) reject(ac.signal.reason)
      ac.signal.addEventListener('abort', () => reject(ac.signal.reason), { once: true })
    })
    const running = Promise.resolve().then(() => c.run(cctx))
    let finished = false
    void running.then(
      () => (finished = true),
      () => (finished = true),
    )
    try {
      await Promise.race([running, cancelled])
      if (failing.has(name)) ctx.log.info({ collector: name }, `Collector ${name} is working again`)
      failing.delete(name)
    } catch (e) {
      // A shutdown isn't a failure. Otherwise logged when it starts failing, not again while it keeps failing.
      if (!stopper.signal.aborted) {
        if (!failing.has(name)) ctx.log.warn({ collector: name }, `Collector ${name} failed: ${errorMessage(e)}`)
        failing.add(name)
      }
    } finally {
      open = false
      if (!finished) {
        const stray = running
          .catch(() => {})
          .finally(() => {
            strays.delete(name)
            strayLogged.delete(name)
          })
        strays.set(name, stray)
      }
      clearTimeout(timer)
      stopper.signal.removeEventListener('abort', onStop)
    }
    // What a run wrote before failing is kept: it was true when written.
    await writeSamplesMany(ctx.conn, samples, started)
    await writeEventsMany(ctx.conn, events)
  }

  return {
    name: 'collectors',
    everySeconds: COLLECTOR_TICK,
    runAtStart: true,
    async run(ctx) {
      const loaded = plugins(ctx)
      // A plugin's collectors may need its tables: make sure they exist (the web process usually got there first).
      const keys = loaded.migrations.map((m) => m.key).join(',')
      if (keys !== migrated) {
        await migratePlugins(ctx.conn, loaded.migrations)
        migrated = keys
      }
      const t = now()
      const due: Running[] = []
      for (const c of loaded.collectors) {
        const name = `${c.plugin}/${c.id}`
        if (busy.has(name) || (next.get(name) ?? 0) > t) continue
        if (strays.has(name)) {
          if (!strayLogged.has(name))
            ctx.log.warn(
              { collector: name },
              `Collector ${name} is still running after it was let go; not starting another until it ends`,
            )
          strayLogged.add(name)
          continue
        }
        next.set(name, t + parseDuration(c.every) * 1000)
        due.push(c)
      }
      // Collectors run beside each other; this tick returns at once so a slow one never holds the others back.
      for (const c of due) {
        const name = `${c.plugin}/${c.id}`
        busy.add(name)
        const p: Promise<void> = runOne(ctx, c)
          .catch((e) => ctx.log.warn({ collector: name, err: errorMessage(e) }, 'Could not store collector results'))
          .finally(() => {
            busy.delete(name)
            inflight.delete(p)
          })
        inflight.add(p)
      }
    },
    /**
     * Gives running collectors up to `STOP_GRACE_MS` to finish, then cancels them, and waits until what they
     * wrote is stored.
     */
    async stop(opts?: { deadline?: number; graceMs?: number }) {
      // Half the time left (at most 5 s) to finish; the rest to store what they wrote once cancelled.
      const grace =
        opts?.graceMs ?? Math.min(STOP_GRACE_MS, opts?.deadline ? (opts.deadline - Date.now()) / 2 : STOP_GRACE_MS)
      let t: NodeJS.Timeout | undefined
      await Promise.race([Promise.all([...inflight]), new Promise((r) => (t = setTimeout(r, Math.max(0, grace))))])
      clearTimeout(t)
      stopper.abort()
      await Promise.all([...inflight])
    },
    /** For tests: resolves when no collector is running. */
    async idle() {
      while (busy.size) await new Promise((r) => setTimeout(r, 5))
    },
  } as Job & { idle(): Promise<void> }
}
