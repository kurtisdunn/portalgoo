import { createTestCtx } from '@portalgoo/core/testing'
import { describe, expect, it } from 'vitest'
import { routes, standardCases } from '../src/testing'
import radarr from './index'
import movie from './fixtures/movie.json'
import queueStatus from './fixtures/queue-status.json'
import rootfolder from './fixtures/rootfolder.json'
import systemStatus from './fixtures/system-status.json'

const options = { url: 'http://radarr.example.home:7878' }
const ok = () =>
  routes({
    '/api/v3/system/status': systemStatus,
    '/api/v3/queue/status': queueStatus,
    '/api/v3/movie': movie,
    '/api/v3/rootfolder': rootfolder,
  })

describe('radarr', () => {
  it('reads wanted, missing, queued and movies from the fixtures', async () => {
    const s = await radarr.fetchStats(createTestCtx(radarr, { options, fetch: ok() }))
    expect(s).toEqual({ status: 'up', fields: { wanted: 1, missing: 2, queued: 3, movies: 2, free_space: 212e9 } })
  })

  it('keeps the movie list for five minutes', async () => {
    const fetch = ok()
    const ctx = createTestCtx(radarr, { options, fetch })
    await radarr.fetchStats(ctx)
    await radarr.fetchStats(ctx)
    expect(fetch.calls.filter((c) => c.endsWith('/api/v3/movie'))).toHaveLength(1)
  })

  it('tests the connection', async () => {
    expect(await radarr.test(createTestCtx(radarr, { options, fetch: ok() }))).toEqual({
      ok: true,
      message: 'Connected to Radarr 5.16.3.9541',
      version: '5.16.3.9541',
    })
  })

  it('shows no free space without root folders', async () => {
    const fetch = routes({ '/api/v3/queue/status': queueStatus, '/api/v3/movie': [], '/api/v3/rootfolder': [] })
    const s = await radarr.fetchStats(createTestCtx(radarr, { options, fetch }))
    expect(s.fields).toEqual({ wanted: 0, missing: 0, queued: 3, movies: 0, free_space: null })
  })

  standardCases(radarr, { options, authWords: /Radarr refused the API key \(HTTP 401/ })
})
