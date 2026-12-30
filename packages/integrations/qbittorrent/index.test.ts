import { createTestCtx } from '@portalgoo/core/testing'
import { describe, expect, it } from 'vitest'
import { json, routes, standardCases, status } from '../src/testing'
import qbittorrent from './index'
import maindata from './fixtures/maindata.json'

const options = { url: 'http://qbit.example.home:8080', username: { secret: 'u' }, password: { secret: 'p' } }
const secrets = { username: 'admin', password: 'pw' }
const noLogin = { username: undefined, password: undefined }

/** A fake qBittorrent: "Ok." and a SID cookie for the right login, "Fails." otherwise; 403 without the cookie. */
function server(opts: { expireAfter?: number } = {}) {
  let sid = 0
  let served = 0
  const logins: string[] = []
  const fetch = routes({
    'POST /api/v2/auth/login': async (req: Request) => {
      const form = new URLSearchParams(await req.text())
      logins.push(`${form.get('username')}:${form.get('password')}`)
      if (form.get('username') !== 'admin' || form.get('password') !== 'pw') return new Response('Fails.')
      sid++
      return new Response('Ok.', { headers: { 'set-cookie': `SID=s${sid}; HttpOnly; SameSite=Strict; path=/` } })
    },
    '/api/v2/sync/maindata': (req: Request) => {
      if (req.headers.get('cookie') !== `SID=s${sid}`) return status(403, 'Forbidden')
      if (opts.expireAfter !== undefined && ++served > opts.expireAfter) {
        served = 0
        sid++ // the session the client holds is no longer valid
        return status(403, 'Forbidden')
      }
      return json(maindata)
    },
    '/api/v2/app/version': (req: Request) =>
      req.headers.get('cookie') === `SID=s${sid}` ? new Response('v5.0.2') : status(403, 'Forbidden'),
  })
  return { fetch, logins }
}

describe('qbittorrent', () => {
  it('logs in and reads the torrents and speeds', async () => {
    const { fetch } = server()
    const s = await qbittorrent.fetchStats(createTestCtx(qbittorrent, { options, secrets, fetch }))
    expect(s).toEqual({
      status: 'up',
      fields: { leeching: 2, seeding: 2, download: 2_400_000, upload: 121_000, ratio: 1.23, free_space: 1.83e12 },
    })
  })

  it('keeps the session, and logs in again once when it expires', async () => {
    const { fetch, logins } = server({ expireAfter: 1 })
    const ctx = createTestCtx(qbittorrent, { options, secrets, fetch })
    await qbittorrent.fetchStats(ctx)
    expect(logins).toHaveLength(1)
    const s = await qbittorrent.fetchStats(ctx) // 403: logs in again and retries
    expect(s.status).toBe('up')
    expect(logins).toHaveLength(2)
  })

  it('says when the login is wrong', async () => {
    const { fetch } = server()
    const ctx = createTestCtx(qbittorrent, { options, secrets: { username: 'admin', password: 'nope' }, fetch })
    await expect(qbittorrent.fetchStats(ctx)).rejects.toThrow(/qBittorrent refused the username or password/)
  })

  it('needs no login when localhost bypass is on', async () => {
    const fetch = routes({ '/api/v2/sync/maindata': maindata })
    const ctx = createTestCtx(qbittorrent, { options: { url: options.url }, secrets: noLogin, fetch })
    expect((await qbittorrent.fetchStats(ctx)).fields.seeding).toBe(2)
    expect(fetch.calls).toEqual(['GET /api/v2/sync/maindata'])
  })

  it('says when it is banned', async () => {
    const fetch = routes({ 'POST /api/v2/auth/login': status(403, 'Your IP address has been banned') })
    await expect(qbittorrent.test(createTestCtx(qbittorrent, { options, secrets, fetch }))).rejects.toThrow(/banned/)
  })

  it('tests and reports the version', async () => {
    const { fetch } = server()
    expect(await qbittorrent.test(createTestCtx(qbittorrent, { options, secrets, fetch }))).toEqual({
      ok: true,
      message: 'Connected to qBittorrent v5.0.2',
      version: '5.0.2',
    })
  })

  it('is degraded when qBittorrent is offline', async () => {
    const offline = { ...maindata, server_state: { ...maindata.server_state, connection_status: 'disconnected' } }
    const fetch = routes({ '/api/v2/sync/maindata': offline })
    const s = await qbittorrent.fetchStats(
      createTestCtx(qbittorrent, { options: { url: options.url }, secrets: noLogin, fetch }),
    )
    expect(s).toMatchObject({ status: 'degraded', detail: 'qBittorrent has no network connection' })
  })

  standardCases(qbittorrent, { options, secrets, authWords: /qBittorrent refused the username or password/ })
})
