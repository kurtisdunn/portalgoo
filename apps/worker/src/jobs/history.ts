import { parseDuration } from '@portalgoo/core/config'
import { nowSeconds, prune, rollup, syncRawTableLogging } from '@portalgoo/db'
import type { Job } from '../worker'

/**
 * History upkeep (SPEC.md "Rollup and retention"): the rollup every 5 minutes, the prune every hour. The only
 * routine log line is the hourly summary.
 */
export function historyJobs(): Job[] {
  let rolled = 0
  return [
    {
      name: 'rollup',
      everySeconds: 300,
      runAtStart: true,
      async run({ conn }) {
        const r = await rollup(conn, nowSeconds())
        rolled += r.rows15m + r.rows1h
      },
    },
    {
      name: 'prune',
      everySeconds: 3600,
      runAtStart: true,
      async run({ conn, config, log }) {
        const h = config.current.config?.settings.history
        if (h && (await syncRawTableLogging(conn, h.postgresUnloggedRaw)))
          log.info(`samples_raw is now ${h.postgresUnloggedRaw ? 'unlogged' : 'logged'} (history.postgresUnloggedRaw)`)
        const r = await prune(conn, nowSeconds(), {
          raw: parseDuration(h?.raw ?? '2d'),
          medium: parseDuration(h?.medium ?? '90d'),
          long: parseDuration(h?.long ?? '365d'),
        })
        const pruned = r.raw + r.medium + r.long + r.events
        if (rolled || pruned) log.info({ rolledUp: rolled, pruned, ...r }, `Rolled up ${rolled} rows, pruned ${pruned}`)
        rolled = 0
      },
    },
  ]
}
