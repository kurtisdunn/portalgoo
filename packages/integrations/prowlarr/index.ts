/**
 * Prowlarr (v1 API). Grabs and queries are Prowlarr's all-time indexer statistics (Settings > Stats), summed over
 * indexers. Indexers failing are the ones Prowlarr has disabled for now after errors; any makes the tile degraded.
 */
import { defineIntegration } from '@portalgoo/core/integration'
import { z } from 'zod'
import { arrGet, arrOptions, arrTest } from '../src/arr'
import { sum } from '../src/lib'
import { iconPath } from '../src/icons'

const APP = 'Prowlarr'

const stats = z.object({
  indexers: z.array(
    z.object({
      indexerName: z.string().optional(),
      numberOfGrabs: z.number().optional(),
      numberOfQueries: z.number().optional(),
      numberOfFailedGrabs: z.number().optional(),
      numberOfFailedQueries: z.number().optional(),
    }),
  ),
})
const indexers = z.array(z.object({ id: z.number(), name: z.string().optional(), enable: z.boolean().optional() }))
const statuses = z.array(z.object({ indexerId: z.number(), disabledTill: z.string().nullish() }))

export default defineIntegration({
  type: 'prowlarr',
  name: 'Prowlarr',
  icon: iconPath('prowlarr'),
  category: 'downloads',
  docsUrl: 'https://prowlarr.com',
  options: arrOptions,
  secrets: ['apiKey'],
  fields: {
    grabs: { label: 'Grabs', format: 'integer', description: 'Releases sent to a download client' },
    queries: { label: 'Queries', format: 'integer', description: 'Searches sent to indexers' },
    failed_grabs: { label: 'Failed grabs', format: 'integer' },
    failed_queries: { label: 'Failed queries', format: 'integer' },
    indexers: { label: 'Indexers', format: 'integer', description: 'Indexers turned on' },
    indexers_failing: { label: 'Failing', format: 'integer', description: 'Indexers disabled for now after errors' },
  },
  defaultFields: ['grabs', 'queries', 'failed_grabs', 'failed_queries'],
  history: { grabs: { aggregate: 'last' }, queries: { aggregate: 'last' } },
  test: (ctx) => arrTest(ctx, APP, 'v1'),
  async fetchStats(ctx) {
    const [s, list, status] = await Promise.all([
      arrGet(ctx, APP, 'api/v1/indexerstats', stats),
      arrGet(ctx, APP, 'api/v1/indexer', indexers),
      arrGet(ctx, APP, 'api/v1/indexerstatus', statuses),
    ])
    const enabled = list.filter((i) => i.enable !== false)
    const enabledIds = new Set(enabled.map((i) => i.id))
    const failing = status.filter((x) => enabledIds.has(x.indexerId))
    const names = failing.map((f) => list.find((i) => i.id === f.indexerId)?.name ?? `#${f.indexerId}`)
    return {
      status: failing.length ? 'degraded' : 'up',
      fields: {
        grabs: sum(s.indexers.map((i) => i.numberOfGrabs)),
        queries: sum(s.indexers.map((i) => i.numberOfQueries)),
        failed_grabs: sum(s.indexers.map((i) => i.numberOfFailedGrabs)),
        failed_queries: sum(s.indexers.map((i) => i.numberOfFailedQueries)),
        indexers: enabled.length,
        indexers_failing: failing.length,
      },
      ...(failing.length
        ? { detail: `${failing.length} indexer${failing.length > 1 ? 's' : ''} failing: ${names.join(', ')}` }
        : {}),
    }
  },
})
