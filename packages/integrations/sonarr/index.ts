/**
 * Sonarr (v3 API, Sonarr 3 and 4). Wanted is Sonarr's own Wanted > Missing list: monitored episodes that have aired
 * with no file. The series list is large on big libraries, so its numbers are cached for five minutes.
 */
import { defineIntegration } from '@portalgoo/core/integration'
import { z } from 'zod'
import { arrFreeSpace, arrGet, arrOptions, arrQueued, arrTest } from '../src/arr'
import { LIBRARY_MAX_BYTES, LIBRARY_TTL_MS, sum } from '../src/lib'
import { iconPath } from '../src/icons'

const APP = 'Sonarr'

const paged = z.object({ totalRecords: z.number() })
const series = z.array(
  z.object({
    statistics: z
      .object({
        episodeFileCount: z.number().optional(),
        totalEpisodeCount: z.number().optional(),
      })
      .optional(),
  }),
)

export default defineIntegration({
  type: 'sonarr',
  name: 'Sonarr',
  icon: iconPath('sonarr'),
  category: 'downloads',
  docsUrl: 'https://sonarr.tv',
  options: arrOptions,
  secrets: ['apiKey'],
  fields: {
    wanted: { label: 'Wanted', format: 'integer', description: 'Monitored episodes that have aired with no file' },
    queued: { label: 'Queued', format: 'integer', description: 'Items in the download queue' },
    series: { label: 'Series', format: 'integer' },
    missing: {
      label: 'Missing',
      format: 'integer',
      description: 'Episodes with no file, aired or not, monitored or not',
    },
    episodes: { label: 'Episodes', format: 'integer', description: 'Episodes with a file' },
    free_space: { label: 'Free', format: 'bytes', description: 'Free space on the fullest root folder' },
  },
  defaultFields: ['wanted', 'queued', 'series'],
  history: { queued: { aggregate: 'max' }, wanted: { aggregate: 'last' } },
  test: (ctx) => arrTest(ctx, APP, 'v3'),
  async fetchStats(ctx) {
    const library = ctx.cache.getOrSet('library', LIBRARY_TTL_MS, async () => {
      const list = await arrGet(ctx, APP, 'api/v3/series', series, undefined, { maxBytes: LIBRARY_MAX_BYTES })
      const files = sum(list.map((s) => s.statistics?.episodeFileCount))
      return {
        series: list.length,
        episodes: files,
        missing: Math.max(0, sum(list.map((s) => s.statistics?.totalEpisodeCount)) - files),
      }
    })
    const [wanted, queued, free, lib] = await Promise.all([
      arrGet(ctx, APP, 'api/v3/wanted/missing', paged, { page: 1, pageSize: 1, monitored: true }),
      arrQueued(ctx, APP),
      arrFreeSpace(ctx, APP),
      library,
    ])
    return {
      status: 'up',
      fields: { wanted: wanted.totalRecords, queued, ...lib, free_space: free },
    }
  },
})
