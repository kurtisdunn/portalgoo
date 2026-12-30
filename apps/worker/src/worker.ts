import { ConfigStore } from '@portalgoo/core/config'
import type { Logger } from '@portalgoo/core/log'
import { acquireLease, releaseLease, waitForDatabase, waitForMigrations, type Connection } from '@portalgoo/db'
import { hostname } from 'node:os'

/**
 * The worker process (SPEC.md, Architecture). One per database, enforced by the "worker" lease. Jobs: rollup and
 * prune (`jobs/history.ts`), ping and host liveness (`jobs/hosts.ts`), integration history (`jobs/integration-history.ts`), plugin
 * collectors (`jobs/collectors.ts`), and alerts with status-page history (`jobs/watch.ts`).
 */
export interface JobContext {
  conn: Connection
  config: ConfigStore
  log: Logger
}

export interface Job {
  name: string
  everySeconds: number
  /** Also run once as soon as this worker holds the lease at start. */
  runAtStart?: boolean
  run: (ctx: JobContext) => Promise<void>
  /**
   * Called when the worker stops: abort long runs and finish storing what they wrote, by `deadline` (epoch ms).
   * The worker stops waiting at the deadline either way.
   */
  stop?: (opts?: { deadline: number }) => void | Promise<void>
}

export const LEASE = 'worker'
export const LEASE_TTL = 90
export const RENEW_EVERY = 30
/** Docker gives a container 10 s after SIGTERM; the worker is done in 8. */
export const STOP_DEADLINE_MS = 8_000
/** Kept back from the deadline for releasing the lease, the last step. */
const LEASE_RESERVE_MS = 500

export interface WorkerOptions {
  stopDeadlineMs?: number
}

/** Resolves when `p` settles or after `ms`, whichever is first; never rejects. */
function within(p: unknown, ms: number): Promise<void> {
  let t: NodeJS.Timeout | undefined
  return Promise.race([
    Promise.resolve(p).then(
      () => {},
      () => {},
    ),
    new Promise<void>((r) => (t = setTimeout(r, Math.max(0, ms)))),
  ]).finally(() => clearTimeout(t))
}

export class Worker {
  readonly holder = `${hostname()}:${process.pid}:${Math.random().toString(36).slice(2, 8)}`
  private leader = false
  private timers: NodeJS.Timeout[] = []
  private stopped = false
  private readonly running = new Set<string>()

  constructor(
    private readonly conn: Connection,
    private readonly config: ConfigStore,
    private readonly log: Logger,
    private readonly jobs: Job[] = [],
    private readonly opts: WorkerOptions = {},
  ) {}

  get isLeader() {
    return this.leader
  }

  async start(): Promise<void> {
    await waitForDatabase(this.conn, { log: this.log })
    await waitForMigrations(this.conn)
    await this.config.reload()
    this.config.watch()
    await this.tick()
    this.timers.push(setInterval(() => void this.tick(), RENEW_EVERY * 1000))
    for (const job of this.jobs) this.timers.push(setInterval(() => void this.runJob(job), job.everySeconds * 1000))
    for (const job of this.jobs) if (job.runAtStart) void this.runJob(job)
  }

  /** Takes or renews the lease. Logs only when leadership changes. */
  async tick(): Promise<void> {
    if (this.stopped) return
    let got = false
    try {
      got = await acquireLease(this.conn, LEASE, this.holder, LEASE_TTL)
    } catch (e) {
      this.log.warn({ err: (e as Error).message }, 'Could not reach the database to renew the worker lease')
    }
    if (got !== this.leader) {
      this.leader = got
      this.log.info(got ? 'This worker is running the background jobs' : 'Another worker holds the lease; standing by')
    }
  }

  /** Runs a job if this worker leads. A run still going when the next is due is not started twice. */
  async runJob(job: Job) {
    if (!this.leader || this.stopped || this.running.has(job.name)) return
    this.running.add(job.name)
    try {
      await job.run({ conn: this.conn, config: this.config, log: this.log })
    } catch (e) {
      this.log.warn({ job: job.name, err: (e as Error).message }, 'Job failed')
    } finally {
      this.running.delete(job.name)
    }
  }

  /**
   * Stops within `stopDeadlineMs` (8 s): jobs cancel and store what they hold, runs in progress get the rest of
   * the time, and the lease is released last, whatever is still hanging, so the next worker can take over at once.
   */
  async stop(): Promise<void> {
    this.stopped = true
    for (const t of this.timers) clearInterval(t)
    const until = Date.now() + (this.opts.stopDeadlineMs ?? STOP_DEADLINE_MS) - LEASE_RESERVE_MS
    const left = () => until - Date.now()
    await within(Promise.all(this.jobs.map((job) => job.stop?.({ deadline: until }))), left())
    while (this.running.size && left() > 0) await new Promise((r) => setTimeout(r, 20))
    await within(this.config.close(), left())
    if (this.leader) await within(releaseLease(this.conn, LEASE, this.holder), LEASE_RESERVE_MS)
    this.leader = false
  }
}
