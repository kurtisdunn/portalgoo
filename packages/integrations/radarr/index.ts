/**
 * Radarr (v3 API). Wanted: monitored movies with no file that are already available (released, or out on disc or
 * digital). Missing: monitored movies with no file, released or not. The movie list is large on big libraries, so
 * those numbers are cached for five minutes.
 */
import { defineIntegration } from '@portalgoo/core/integration'
import { z } from 'zod'
import { arrFreeSpace, arrGet, arrOptions, arrQueued, arrTest } from '../src/arr'
import { LIBRARY_MAX_BYTES, LIBRARY_TTL_MS } from '../src/lib'
import { iconPath } from '../src/icons'

const APP = 'Radarr'

const movies = z.array(z.object({ monitored: z.boolean(), hasFile: z.boolean(), isAvailable: z.boolean().optional() }))

export default defineIntegration({
  type: 'radarr',
  name: 'Radarr',
  icon: iconPath('radarr'),
  category: 'downloads',
  docsUrl: 'https://radarr.video',
  options: arrOptions,
  secrets: ['apiKey'],
  fields: {
    wanted: { label: 'Wanted', format: 'integer', description: 'Monitored, available, no file yet' },
    missing: { label: 'Missing', format: 'integer', description: 'Monitored with no file, released or not' },
    queued: { label: 'Queued', format: 'integer', description: 'Items in the download queue' },
    movies: { label: 'Movies', format: 'integer', description: 'Movies with a file' },
    free_space: { label: 'Free', format: 'bytes', description: 'Free space on the fullest root folder' },
  },
  defaultFields: ['wanted', 'missing', 'queued', 'movies'],
  history: { queued: { aggregate: 'max' }, wanted: { aggregate: 'last' } },
  test: (ctx) => arrTest(ctx, APP, 'v3'),
  async fetchStats(ctx) {
    const library = ctx.cache.getOrSet('library', LIBRARY_TTL_MS, async () => {
      const list = await arrGet(ctx, APP, 'api/v3/movie', movies, undefined, { maxBytes: LIBRARY_MAX_BYTES })
      const noFile = list.filter((m) => m.monitored && !m.hasFile)
      return {
        wanted: noFile.filter((m) => m.isAvailable).length,
        missing: noFile.length,
        movies: list.filter((m) => m.hasFile).length,
      }
    })
    const [queued, free, lib] = await Promise.all([arrQueued(ctx, APP), arrFreeSpace(ctx, APP), library])
    return { status: 'up', fields: { ...lib, queued, free_space: free } }
  },
})
