import pino, { type Logger } from 'pino'

/**
 * One logger per process. Secrets are redacted by path; see SPEC.md "Logging and write budget" for what gets logged
 * (state changes, never per-request lines).
 */
export function createLogger(name: string, level = process.env.PORTALGOO_LOG_LEVEL || 'info'): Logger {
  return pino({
    name,
    level,
    base: undefined,
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: {
      paths: [
        '*.apiKey',
        '*.password',
        '*.token',
        '*.secret',
        '*.authorization',
        'headers.authorization',
        'headers.cookie',
      ],
      censor: '[redacted]',
    },
  })
}

/** Logs a repeated warning at most once per window per key, with how many were suppressed. */
export function rateLimited(log: Logger, windowMs = 10 * 60_000) {
  const seen = new Map<string, { at: number; suppressed: number }>()
  return (key: string, msg: string, extra?: Record<string, unknown>) => {
    const now = Date.now()
    const s = seen.get(key)
    if (s && now - s.at < windowMs) {
      s.suppressed++
      return
    }
    log.warn({ ...extra, ...(s?.suppressed ? { suppressed: s.suppressed } : {}) }, msg)
    seen.set(key, { at: now, suppressed: 0 })
  }
}

export type { Logger }
