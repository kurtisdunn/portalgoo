import { createTestCtx } from '@portalgoo/core/testing'
import { describe, expect, it } from 'vitest'
import { json, routes, standardCases } from '../src/testing'
import homeassistant from './index'
import config from './fixtures/config.json'
import states from './fixtures/states.json'

const options = { url: 'http://homeassistant.example.home:8123' }

describe('homeassistant', () => {
  it('counts people, lights, automations, updates and unavailable entities', async () => {
    let auth: string | null = null
    const fetch = routes({
      '/api/states': (req: Request) => ((auth = req.headers.get('authorization')), json(states)),
      '/api/config': config,
    })
    const s = await homeassistant.fetchStats(
      createTestCtx(homeassistant, { options, fetch, secrets: { token: 'llat' } }),
    )
    expect(s).toEqual({
      status: 'up',
      fields: {
        people_home: 2,
        lights_on: 1,
        automations_on: 2,
        updates: 1,
        entities_unavailable: 1,
        version: '2026.11.3',
      },
    })
    expect(auth).toBe('Bearer llat')
  })

  it('reads the version once an hour, the states every time', async () => {
    const fetch = routes({ '/api/states': states, '/api/config': config })
    const ctx = createTestCtx(homeassistant, { options, fetch })
    await homeassistant.fetchStats(ctx)
    await homeassistant.fetchStats(ctx)
    expect(fetch.calls).toEqual(['GET /api/states', 'GET /api/config', 'GET /api/states'])
  })

  it('tests and reports the version', async () => {
    const fetch = routes({ '/api/config': config })
    expect(await homeassistant.test(createTestCtx(homeassistant, { options, fetch }))).toEqual({
      ok: true,
      message: 'Connected to Home Assistant 2026.11.3',
      version: '2026.11.3',
    })
  })

  standardCases(homeassistant, { options, authWords: /Home Assistant refused the token \(HTTP 401/ })
})
