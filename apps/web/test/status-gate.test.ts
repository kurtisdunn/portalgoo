import { afterEach, describe, expect, it, vi } from 'vitest'

let session: unknown = null
let publicView = false
vi.mock('next/headers', () => ({ headers: async () => new Headers() }))
vi.mock('@/lib/server/runtime', () => ({
  runtime: async () => ({
    auth: { api: { getSession: async () => session } },
    config: { current: { config: { settings: { auth: { publicView } } } } },
  }),
}))

describe('GET /api/status.json access', async () => {
  const { statusGate } = await import('@/lib/server/status')
  const req = (auth?: string) =>
    new Request('http://localhost/api/status.json', { headers: auth ? { authorization: auth } : {} })
  afterEach(() => {
    session = null
    publicView = false
    delete process.env.PORTALGOO_STATUS_TOKEN
  })

  it('refuses without a session, a token or publicView', async () => {
    expect((await statusGate(req())).denied?.status).toBe(401)
  })

  it('takes the status token as a bearer token, and only the right one', async () => {
    process.env.PORTALGOO_STATUS_TOKEN = 'a-long-random-status-token'
    expect((await statusGate(req('Bearer a-long-random-status-token'))).denied).toBeNull()
    expect((await statusGate(req('Bearer wrong'))).denied?.status).toBe(401)
    expect((await statusGate(req())).denied?.status).toBe(401)
  })

  it('ignores a bearer token when no status token is set', async () => {
    expect((await statusGate(req('Bearer anything'))).denied?.status).toBe(401)
  })

  it('lets viewers and publicView through', async () => {
    session = { user: { id: 'v', name: 'V', email: 'v@example.home', role: 'viewer' } }
    expect((await statusGate(req())).denied).toBeNull()
    session = null
    publicView = true
    expect((await statusGate(req())).denied).toBeNull()
  })
})
