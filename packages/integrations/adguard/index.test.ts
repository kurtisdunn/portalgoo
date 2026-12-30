import { createTestCtx } from '@portalgoo/core/testing'
import { describe, expect, it } from 'vitest'
import { json, routes, standardCases } from '../src/testing'
import adguard from './index'
import filtering from './fixtures/filtering-status.json'
import stats from './fixtures/stats.json'
import status from './fixtures/status.json'

const options = { url: 'http://adguard.example.home' }
const secrets = { username: 'admin', password: 'hunter2' }

describe('adguard', () => {
  it('adds every kind of block and converts the response time to ms', async () => {
    const auth: string[] = []
    const fetch = routes({
      '/control/status': (req: Request) => (auth.push(req.headers.get('authorization')!), json(status)),
      '/control/stats': stats,
      '/control/filtering/status': filtering,
    })
    const s = await adguard.fetchStats(createTestCtx(adguard, { options, secrets, fetch }))
    expect(s).toEqual({
      status: 'up',
      fields: {
        queries: 61240,
        blocked: 7330,
        blocked_percent: (7330 / 61240) * 100,
        response: 4.213,
        protection: 'on',
        rules: 61982, // the enabled list and two of your own rules
      },
    })
    expect(auth).toEqual([`Basic ${Buffer.from('admin:hunter2').toString('base64')}`])
  })

  it('is degraded with protection off', async () => {
    const fetch = routes({
      '/control/status': { ...status, protection_enabled: false },
      '/control/stats': { ...stats, num_dns_queries: 0 },
      '/control/filtering/status': { enabled: false, filters: null, user_rules: null },
    })
    const s = await adguard.fetchStats(createTestCtx(adguard, { options, secrets, fetch }))
    expect(s).toMatchObject({ status: 'degraded', detail: 'Protection is off', fields: { blocked_percent: 0, rules: 0 } })
  })

  it('reports the version', async () => {
    const fetch = routes({ '/control/status': status })
    expect(await adguard.test(createTestCtx(adguard, { options, secrets, fetch }))).toEqual({
      ok: true,
      message: 'Connected to AdGuard Home v0.107.68',
      version: 'v0.107.68',
    })
  })

  standardCases(adguard, { options, secrets, authWords: /AdGuard Home refused the username or password \(HTTP 401/ })
})
