import { createTestCtx } from '@portalgoo/core/testing'
import { describe, expect, it } from 'vitest'
import { json, routes, standardCases, status } from '../src/testing'
import pihole from './index'
import auth from './fixtures/auth.json'
import blocking from './fixtures/dns-blocking.json'
import summary from './fixtures/stats-summary.json'
import version from './fixtures/info-version.json'

const options = { url: 'http://pihole.example.home' }
const secrets = { password: 'app-password' }

describe('pihole', () => {
  it('logs in once and reuses the session', async () => {
    const sids: string[] = []
    let logins = 0
    const fetch = routes({
      'POST /api/auth': async (req: Request) => {
        logins++
        expect(await req.json()).toEqual({ password: 'app-password' })
        return json(auth)
      },
      '/api/stats/summary': (req: Request) => {
        sids.push(req.headers.get('x-ftl-sid') ?? '')
        return json(summary)
      },
      '/api/dns/blocking': blocking,
    })
    const ctx = createTestCtx(pihole, { options, secrets, fetch })
    const s = await pihole.fetchStats(ctx)
    await pihole.fetchStats(ctx)
    expect(s).toEqual({
      status: 'up',
      fields: {
        queries: 48213,
        blocked: 9120,
        blocked_percent: 18.915645,
        clients: 23,
        domains: 412876,
        blocking: 'enabled',
      },
    })
    expect(logins).toBe(1)
    expect(sids).toEqual(['vFA+EP4MQ5JJvJg+3Q2Jnw=', 'vFA+EP4MQ5JJvJg+3Q2Jnw='])
  })

  it('logs in again when the session has expired', async () => {
    let logins = 0
    let expired = true
    const fetch = routes({
      'POST /api/auth': () => (logins++, json(auth)),
      '/api/stats/summary': () => (expired ? ((expired = false), status(401)) : json(summary)),
      '/api/dns/blocking': blocking,
    })
    const ctx = createTestCtx(pihole, { options, secrets, fetch })
    ctx.cache.set('sid', 'stale', 60_000)
    expect((await pihole.fetchStats(ctx)).status).toBe('up')
    expect(logins).toBe(1)
  })

  it('is degraded while blocking is off, and needs no login on an open API', async () => {
    const fetch = routes({
      '/api/stats/summary': summary,
      '/api/dns/blocking': { blocking: 'disabled', timer: 300 },
    })
    const s = await pihole.fetchStats(createTestCtx(pihole, { options, secrets: { password: undefined }, fetch }))
    expect(s).toMatchObject({ status: 'degraded', detail: 'Blocking is disabled' })
    expect(fetch.calls).not.toContain('POST /api/auth')
  })

  it('asks for a password when the API wants one', async () => {
    const fetch = routes({ '/api/stats/summary': status(401) })
    await expect(pihole.fetchStats(createTestCtx(pihole, { options, secrets: { password: undefined }, fetch }))).rejects.toThrow(/wants a password/)
  })

  it('reports the version', async () => {
    const fetch = routes({ 'POST /api/auth': auth, '/api/info/version': version })
    expect(await pihole.test(createTestCtx(pihole, { options, secrets, fetch }))).toEqual({
      ok: true,
      message: 'Connected to Pi-hole v6.2.1',
      version: 'v6.2.1',
    })
  })

  standardCases(pihole, { options, secrets, authWords: /Pi-hole refused the password \(HTTP 401/ })
})
