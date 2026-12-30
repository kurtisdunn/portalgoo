import { safeFetchStats } from '@portalgoo/core/integration'
import { createTestCtx } from '@portalgoo/core/testing'
import { describe, expect, it } from 'vitest'
import { routes, standardCases } from '../src/testing'
import sonarr from './index'
import queueStatus from './fixtures/queue-status.json'
import rootfolder from './fixtures/rootfolder.json'
import series from './fixtures/series.json'
import systemStatus from './fixtures/system-status.json'
import wantedMissing from './fixtures/wanted-missing.json'

const options = { url: 'http://sonarr.example.home:8989' }
const ok = () =>
  routes({
    '/api/v3/system/status': systemStatus,
    '/api/v3/queue/status': queueStatus,
    '/api/v3/wanted/missing': wantedMissing,
    '/api/v3/series': series,
    '/api/v3/rootfolder': rootfolder,
  })

describe('sonarr', () => {
  it('reads the numbers from the fixtures', async () => {
    const fetch = ok()
    const s = await sonarr.fetchStats(createTestCtx(sonarr, { options, fetch }))
    expect(s).toEqual({
      status: 'up',
      fields: { wanted: 12, queued: 3, series: 3, episodes: 90, missing: 12, free_space: 212e9 },
    })
  })

  it('sends the API key and keeps the series list for five minutes', async () => {
    let key: string | null = null
    const fetch = routes({
      '/api/v3/queue/status': (req: Request) => ((key = req.headers.get('x-api-key')), Response.json(queueStatus)),
      '/api/v3/wanted/missing': wantedMissing,
      '/api/v3/series': series,
      '/api/v3/rootfolder': rootfolder,
    })
    const ctx = createTestCtx(sonarr, { options, fetch, secrets: { apiKey: 'abc' } })
    await sonarr.fetchStats(ctx)
    await sonarr.fetchStats(ctx)
    expect(key).toBe('abc')
    expect(fetch.calls.filter((c) => c.endsWith('/api/v3/series'))).toHaveLength(1)
    expect(fetch.calls.filter((c) => c.endsWith('/queue/status'))).toHaveLength(2)
  })

  it('keeps a base path in the URL', async () => {
    const fetch = routes({ '/sonarr/api/v3/system/status': systemStatus })
    const t = await sonarr.test(createTestCtx(sonarr, { options: { url: 'http://example.home/sonarr' }, fetch }))
    expect(t).toEqual({ ok: true, message: 'Connected to Sonarr 4.0.12.2823', version: '4.0.12.2823' })
  })

  it('says when the address is wrong', async () => {
    const s = await safeFetchStats(sonarr, createTestCtx(sonarr, { options, fetch: routes({}) }))
    expect(s.detail).toMatch(/isn't there \(HTTP 404\)\. Is this the Sonarr address\?/)
  })

  standardCases(sonarr, { options, authWords: /Sonarr refused the API key \(HTTP 401/ })
})
