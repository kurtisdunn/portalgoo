/**
 * Shared by the postgres and mysql integrations: connection errors in words, and decoding of MySQL's file-name
 * encoding for schema names.
 */
import { z } from 'zod'

export const timeoutOption = z
  .number()
  .int()
  .min(1)
  .max(60)
  .default(8)
  .describe('Seconds to wait for the server before calling it down')

/** Turns a driver error into advice. `target` is "db.example.home:5432". */
export function dbError(e: unknown, app: string, target: string, user: string, timeoutS: number): Error {
  const err = e as { code?: string | number; errno?: number; message?: string }
  const code = String(err?.code ?? '')
  const msg = String(err?.message ?? e)
  if (code === '28P01' || code === '28000' || code === 'ER_ACCESS_DENIED_ERROR' || err?.errno === 1045)
    return new Error(`${app} refused the user or password for "${user}". Check them in Settings > Apps.`)
  if (code === 'ECONNREFUSED') return new Error(`${target} refused the connection. Is ${app} running on that port?`)
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN')
    return new Error(`Couldn't find ${target.replace(/:\d+$/, '')} (${code})`)
  if (code === 'ETIMEDOUT' || /timeout|timed out/i.test(msg))
    return new Error(`No answer from ${target} after ${timeoutS} s`)
  if (code === '42501' || code === 'ER_SPECIFIC_ACCESS_DENIED_ERROR' || code === 'ER_TABLEACCESS_DENIED_ERROR')
    return new Error(
      `"${user}" isn't allowed to read ${app}'s statistics (${msg}). See the integration's docs for the grants.`,
    )
  if (code === '3D000' || code === 'ER_BAD_DB_ERROR') return new Error(`${app} has no such database (${msg})`)
  return new Error(`${app} at ${target}: ${msg}${code && !msg.includes(code) ? ` (${code})` : ''}`)
}

/** MySQL writes some characters in schema names as @xxxx (hex) in tablespace names: "my@002ddb" is "my-db". */
export const decodeMysqlName = (s: string) =>
  s.replace(/@([0-9a-f]{4})/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16)))

/**
 * Runs `fn`, rejecting when `signal` aborts or `ms` passes, whichever comes first, and always runs `cleanup`.
 * `cleanup(finished)` is awaited only when `fn` finished; after a timeout it runs in the background, since closing a
 * connection politely can wait behind the very query that hung (mysql2's end() queues a Quit after it).
 */
export async function bounded<T>(
  fn: () => Promise<T>,
  ms: number,
  signal: AbortSignal,
  cleanup: (finished: boolean) => unknown,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  let finished = false
  const stop = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })), ms)
    if (signal.aborted) reject(new Error('cancelled'))
    signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true })
  })
  try {
    const run = fn().then((v) => {
      finished = true
      return v
    })
    run.catch(() => {}) // a late failure after a timeout is already reported as the timeout
    return await Promise.race([run, stop])
  } catch (e) {
    finished ||= (e as { code?: string })?.code !== 'ETIMEDOUT' && (e as Error)?.message !== 'cancelled'
    throw e
  } finally {
    clearTimeout(timer)
    const c = Promise.resolve()
      .then(() => cleanup(finished))
      .catch(() => {})
    if (finished) await c
  }
}
