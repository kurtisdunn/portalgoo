import { sql } from 'kysely'
import type { Connection } from './connect'

// Errors that mean "the database isn't there right now" (stopped, restarting, unreachable), as opposed to a wrong
// password or a broken migration, which waiting won't fix.
const NETWORK_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EHOSTDOWN',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EPIPE',
  // MySQL
  'PROTOCOL_CONNECTION_LOST',
  'ER_SERVER_SHUTDOWN',
  'ER_CON_COUNT_ERROR',
])
// Postgres SQLSTATEs: 57P01 admin shutdown, 57P02 crash shutdown, 57P03 cannot connect now (starting up or shutting
// down), and class 08, connection exceptions.
const PG_STATES = /^(57P0[123]|08...)$/

/** True when an error means the database is unreachable or restarting, so trying again later can succeed. */
export function isUnreachable(err: unknown): boolean {
  for (let e = err as { code?: unknown; message?: unknown; cause?: unknown; errors?: unknown } | undefined; e;) {
    const code = typeof e.code === 'string' ? e.code : ''
    if (NETWORK_CODES.has(code) || PG_STATES.test(code)) return true
    // pg throws these without a code: the server went away mid-connection, or connectionTimeoutMillis ran out.
    if (
      typeof e.message === 'string' &&
      /Connection terminated|server closed the connection|timeout exceeded when trying to connect/i.test(e.message)
    )
      return true
    // Node's AggregateError (one per address tried) when a host name resolves to several addresses.
    if (Array.isArray(e.errors) && e.errors.some(isUnreachable)) return true
    e = e.cause as typeof e
  }
  return false
}

export interface WaitLog {
  warn: (obj: object, msg: string) => void
  info: (msg: string) => void
}

export interface WaitOptions {
  log?: WaitLog
  /** The first wait between tries; it doubles up to `maxDelayMs`. */
  firstDelayMs?: number
  maxDelayMs?: number
  /** While still waiting, say so again at most this often. */
  remindEveryMs?: number
  signal?: AbortSignal
}

/**
 * Waits until the database answers, for as long as it takes, as long as the failures are ones waiting can fix
 * (see `isUnreachable`). Any other error is thrown at once. Logs the first failure, a reminder every
 * `remindEveryMs`, and the recovery, nothing in between.
 */
export async function waitForDatabase(
  conn: Connection,
  { log, firstDelayMs = 1000, maxDelayMs = 30_000, remindEveryMs = 5 * 60_000, signal }: WaitOptions = {},
): Promise<void> {
  let delay = firstDelayMs
  let since = 0
  let lastLog = 0
  for (;;) {
    signal?.throwIfAborted()
    try {
      await sql`select 1`.execute(conn.db)
      if (since) log?.info(`The database answers again after ${Math.round((Date.now() - since) / 1000)} s`)
      return
    } catch (e) {
      if (!isUnreachable(e)) throw e
      const now = Date.now()
      if (!since) since = now
      if (now - lastLog >= remindEveryMs) {
        log?.warn(
          { database: conn.describe, err: (e as Error).message || (e as { code?: string }).code },
          lastLog ? 'Still waiting for the database' : 'Waiting for the database to answer',
        )
        lastLog = now
      }
    }
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(resolve, delay)
      signal?.addEventListener(
        'abort',
        () => {
          clearTimeout(t)
          reject(signal.reason)
        },
        { once: true },
      )
    })
    delay = Math.min(delay * 2, maxDelayMs)
  }
}
