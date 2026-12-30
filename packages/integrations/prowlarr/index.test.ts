import { createTestCtx } from '@portalgoo/core/testing'
import { describe, expect, it } from 'vitest'
import { routes, standardCases } from '../src/testing'
import prowlarr from './index'
import indexer from './fixtures/indexer.json'
import indexerstats from './fixtures/indexerstats.json'
import indexerstatus from './fixtures/indexerstatus.json'
import systemStatus from './fixtures/system-status.json'

const options = { url: 'http://prowlarr.example.home:9696' }
const ok = (status: unknown = indexerstatus) =>
  routes({
    '/api/v1/system/status': systemStatus,
    '/api/v1/indexerstats': indexerstats,
    '/api/v1/indexer': indexer,
    '/api/v1/indexerstatus': status,
  })

describe('prowlarr', () => {
  it('sums the indexer statistics and names failing indexers', async () => {
    const s = await prowlarr.fetchStats(createTestCtx(prowlarr, { options, fetch: ok() }))
    expect(s).toEqual({
      status: 'degraded',
      fields: { grabs: 110, queries: 2130, failed_grabs: 3, failed_queries: 52, indexers: 2, indexers_failing: 1 },
      detail: '1 indexer failing: Second Indexer',
    })
  })

  it('is up when no turned-on indexer is failing', async () => {
    const s = await prowlarr.fetchStats(createTestCtx(prowlarr, { options, fetch: ok([]) }))
    expect(s.status).toBe('up')
    expect(s.detail).toBeUndefined()
  })

  it('tests on the v1 API', async () => {
    expect((await prowlarr.test(createTestCtx(prowlarr, { options, fetch: ok() }))).message).toBe(
      'Connected to Prowlarr 1.28.2.4885',
    )
  })

  standardCases(prowlarr, { options, authWords: /Prowlarr refused the API key \(HTTP 401/ })
})
