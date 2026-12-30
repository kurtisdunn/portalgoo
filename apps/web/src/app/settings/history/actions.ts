'use server'

import { ConfigWriteError, DURATION_PATTERN, parseDuration, updateConfigFile } from '@portalgoo/core/config'
import { nowSeconds, prune } from '@portalgoo/db'
import { revalidatePath } from 'next/cache'
import { runtime } from '@/lib/server/runtime'
import { requireAdmin } from '@/lib/server/session'

export type ActionResult = { ok: true; message: string } | { ok: false; error: string }

export interface RetentionInput {
  raw: string
  medium: string
  long: string
  postgresUnloggedRaw?: boolean
}

/** Checks a retention choice: durations, each table keeping at least as long as the one before, and sane bounds. */
export async function checkRetention(r: RetentionInput): Promise<string | null> {
  for (const [k, v] of Object.entries({ raw: r.raw, medium: r.medium, long: r.long }))
    if (!DURATION_PATTERN.test(v)) return `${LABEL[k as keyof typeof LABEL]}: use a number and a unit, like 2d or 52w.`
  const raw = parseDuration(r.raw)
  const medium = parseDuration(r.medium)
  const long = parseDuration(r.long)
  // The rollup reads back 75 minutes, so raw samples must outlive that.
  if (raw < 2 * 3600) return 'Keep minute-by-minute history for at least 2 hours, so the rollups can read it.'
  if (medium < raw) return '15-minute history has to be kept at least as long as minute-by-minute history.'
  if (long < medium) return 'Hourly history has to be kept at least as long as 15-minute history.'
  if (long > 10 * 365 * 86400) return 'Hourly history can be kept for up to 10 years.'
  return null
}

const LABEL = { raw: 'Minute by minute', medium: 'Every 15 minutes', long: 'Hourly' } as const

/** Saves `history:` in portalgoo.yaml (comments and order kept). The next hourly prune applies it; "Prune now" at once. */
export async function saveRetention(r: RetentionInput): Promise<ActionResult> {
  await requireAdmin()
  const problem = await checkRetention(r)
  if (problem) return { ok: false, error: problem }
  const rt = await runtime()
  try {
    await updateConfigFile(
      rt.env.configDir,
      'portalgoo',
      (doc) => {
        doc.setIn(['history', 'raw'], r.raw)
        doc.setIn(['history', 'medium'], r.medium)
        doc.setIn(['history', 'long'], r.long)
        if (r.postgresUnloggedRaw !== undefined) doc.setIn(['history', 'postgresUnloggedRaw'], r.postgresUnloggedRaw)
      },
      { expectedHash: rt.config.current.files?.portalgoo.hash },
    )
    await rt.config.reload()
    revalidatePath('/settings/history')
    return { ok: true, message: 'Saved to portalgoo.yaml. Older history goes at the next prune, within the hour.' }
  } catch (e) {
    return { ok: false, error: e instanceof ConfigWriteError ? e.message : `Couldn't save: ${(e as Error).message}` }
  }
}

/** Deletes history older than the current retention now, in the same small chunks as the hourly prune. */
export async function pruneNow(): Promise<ActionResult> {
  await requireAdmin()
  const rt = await runtime()
  const h = rt.config.current.config?.settings.history
  try {
    const r = await prune(rt.conn, nowSeconds(), {
      raw: parseDuration(h?.raw ?? '2d'),
      medium: parseDuration(h?.medium ?? '90d'),
      long: parseDuration(h?.long ?? '365d'),
    })
    const total = r.raw + r.medium + r.long + r.events
    rt.log.info({ ...r, by: 'settings' }, `Pruned ${total} history rows`)
    revalidatePath('/settings/history')
    return {
      ok: true,
      message: total
        ? `Removed ${total.toLocaleString('en-GB')} rows older than the retention.`
        : 'Nothing was older than the retention.',
    }
  } catch (e) {
    return { ok: false, error: `The prune stopped: ${(e as Error).message}` }
  }
}
