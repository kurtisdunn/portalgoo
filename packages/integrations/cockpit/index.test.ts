import { createTestCtx } from '@portalgoo/core/testing'
import { describe, expect, it } from 'vitest'
import { routes, standardCases } from '../src/testing'
import cockpit from './index'
import ping from './fixtures/ping.json'

const options = { url: 'https://server.example.home:9090' }

describe('cockpit', () => {
  it('is up when /ping answers as Cockpit', async () => {
    const fetch = routes({ '/ping': ping })
    expect(await cockpit.fetchStats(createTestCtx(cockpit, { options, fetch }))).toEqual({ status: 'up', fields: {} })
    expect(await cockpit.test(createTestCtx(cockpit, { options: { ...options, verifyTls: false }, fetch }))).toEqual({
      ok: true,
      message: 'Connected to Cockpit',
    })
  })

  it('refuses another service on that port', async () => {
    const fetch = routes({ '/ping': { service: 'something-else' } })
    await expect(cockpit.fetchStats(createTestCtx(cockpit, { options, fetch }))).rejects.toThrow(/shape/)
  })

  standardCases(cockpit, { options, authWords: /HTTP 401 from https:\/\/server.example.home:9090\/ping/ })
})
