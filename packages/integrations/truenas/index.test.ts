import { panelOf } from '@portalgoo/core/panel'
import { createTestCtx } from '@portalgoo/core/testing'
import { describe, expect, it } from 'vitest'
import { json, routes, standardCases } from '../src/testing'
import truenas from './index'
import alerts from './fixtures/alert-list.json'
import apps from './fixtures/app.json'
import pools from './fixtures/pool.json'
import info from './fixtures/system-info.json'

const options = { url: 'https://nas.example.home', verifyTls: true }
const secrets = { apiKey: '1-abcdef' }

describe('truenas', () => {
  it('reads pools, open alerts and apps', async () => {
    const auth: string[] = []
    const fetch = routes({
      '/api/v2.0/pool': (req: Request) => (auth.push(req.headers.get('authorization')!), json(pools)),
      '/api/v2.0/alert/list': alerts,
      '/api/v2.0/app': apps,
    })
    const s = await truenas.fetchStats(createTestCtx(truenas, { options, secrets, fetch }))
    expect(s.status).toBe('degraded')
    expect(s.detail).toBe('pool fast is degraded; 1 critical alert')
    expect(s.fields).toEqual({
      pools: '1/2',
      alerts: 2, // a warning and a critical; the dismissed one and the info don't count
      apps: 2,
      storage: ((9596674926182 + 250051221504) / (15994458210304 + 1000204886016)) * 100,
      free: 6397783284122 + 750153664512,
      last_scrub: 1763859600,
    })
    expect(s.items).toEqual({ pool_used: { tank: 9596674926182, fast: 250051221504 } })
    expect(auth).toEqual(['Bearer 1-abcdef'])
    expect(panelOf(s.data)!.sections.map((x) => x.title)).toEqual(['Pools', 'Alerts', 'Space used'])
  })

  it('leaves apps empty on releases without them', async () => {
    const fetch = routes({ '/api/v2.0/pool': [pools[0]], '/api/v2.0/alert/list': [] })
    const s = await truenas.fetchStats(createTestCtx(truenas, { options, secrets, fetch }))
    expect(s).toMatchObject({ status: 'up', fields: { pools: '1/1', alerts: 0, apps: null } })
  })

  it('reports the version and host name', async () => {
    const fetch = routes({ '/api/v2.0/system/info': info })
    expect(await truenas.test(createTestCtx(truenas, { options, secrets, fetch }))).toEqual({
      ok: true,
      message: 'Connected to TrueNAS 25.10.1 on nas',
      version: '25.10.1',
    })
  })

  standardCases(truenas, { options, secrets, authWords: /TrueNAS refused the API key \(HTTP 401/ })
})
