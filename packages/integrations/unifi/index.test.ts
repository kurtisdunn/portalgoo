import { createTestCtx } from '@portalgoo/core/testing'
import { describe, expect, it } from 'vitest'
import { json, routes, standardCases, status } from '../src/testing'
import unifi from './index'
import health from './fixtures/health.json'
import sysinfo from './fixtures/sysinfo.json'
import device from './fixtures/device.json'
import sta from './fixtures/sta.json'
import { panelOf } from '@portalgoo/core/panel'

const options = { url: 'https://unifi.example.home', username: { secret: 'u' }, password: { secret: 'p' } }
const secrets = { username: 'portalgoo', password: 'pw' }

/** A fake UniFi OS console: TOKEN cookie on login, 401 without it. `legacy` serves a self-hosted controller. */
function server(opts: { legacy?: boolean; expireOnce?: boolean; devices?: unknown } = {}) {
  let token = 0
  let expired = false
  const prefix = opts.legacy ? '' : '/proxy/network'
  const cookieName = opts.legacy ? 'unifises' : 'TOKEN'
  const authed = (req: Request) => req.headers.get('cookie')?.includes(`${cookieName}=t${token}`)
  const fetch = routes({
    [`POST ${opts.legacy ? '/api/login' : '/api/auth/login'}`]: async (req: Request) => {
      const b = (await req.json()) as { username: string; password: string }
      if (b.username !== 'portalgoo' || b.password !== 'pw')
        return json({ code: 'AUTHENTICATION_FAILED_INVALID_CREDENTIALS' }, { status: 401 })
      token++
      return json(
        { username: 'portalgoo' },
        { headers: { 'set-cookie': `${cookieName}=t${token}; path=/; secure; httponly` } },
      )
    },
    [`${prefix}/api/s/default/stat/health`]: (req: Request) => {
      if (opts.expireOnce && !expired) {
        expired = true
        token++
        return status(401)
      }
      return authed(req) ? json(health) : status(401)
    },
    [`${prefix}/api/s/default/stat/sysinfo`]: (req: Request) => (authed(req) ? json(sysinfo) : status(401)),
    [`${prefix}/api/s/default/stat/device`]: (req: Request) => (authed(req) ? json(opts.devices ?? device) : status(401)),
    [`${prefix}/api/s/default/stat/sta`]: (req: Request) => (authed(req) ? json(sta) : status(401)),
  })
  return fetch
}

describe('unifi', () => {
  it('reads uptime, WAN, clients and throughput, WAN and LAN', async () => {
    const s = await unifi.fetchStats(createTestCtx(unifi, { options, secrets, fetch: server() }))
    expect(s.status).toBe('up')
    expect(s.fields).toEqual({
      uptime: 1_209_600,
      wan: 'Up',
      wired_clients: 23,
      wifi_clients: 31,
      wan_down: 36_000_000,
      wan_up: 1_200_000,
      lan_down: 36_000_000,
      lan_up: 3_200_000,
      latency: 12,
      devices_online: 54,
      gateway_cpu: 11.2,
      gateway_mem: 48,
      gateway_temp: 51.5,
      devices_offline: 0,
      updates: 1,
    })
    expect(s.data).toMatchObject({
      throughputPanel: false,
      throughput: { wanDown: 36e6, wanUp: 1.2e6, lanDown: 36e6, lanUp: 3.2e6, latency: 12, devicesOnline: 54 },
    })
  })

  it('works with a self-hosted Network application', async () => {
    const fetch = server({ legacy: true })
    const s = await unifi.fetchStats(createTestCtx(unifi, { options, secrets, fetch }))
    expect(s.fields.wired_clients).toBe(23)
    expect(fetch.calls.slice(0, 3)).toEqual(['POST /api/auth/login', 'POST /api/login', 'GET /api/s/default/stat/health'])
    expect(fetch.calls).toContain('GET /api/s/default/stat/device')
  })

  it('keeps the session and logs in again once when it expires', async () => {
    const fetch = server({ expireOnce: true })
    const ctx = createTestCtx(unifi, { options, secrets, fetch })
    expect((await unifi.fetchStats(ctx)).status).toBe('up')
    await unifi.fetchStats(ctx)
    expect(fetch.calls.filter((c) => c.includes('login'))).toHaveLength(2)
  })

  it('is degraded when the WAN is down', async () => {
    const down = { ...health, data: health.data.map((d) => (d.subsystem === 'wan' ? { ...d, status: 'error' } : d)) }
    const fetch = server()
    const f = routes({
      'POST /api/auth/login': (r: Request) => fetch(r),
      '/proxy/network/api/s/default/stat/health': down,
    })
    const s = await unifi.fetchStats(createTestCtx(unifi, { options, secrets, fetch: f }))
    expect(s).toMatchObject({
      status: 'degraded',
      detail: 'The internet connection (WAN) is down',
      fields: { wan: 'Down' },
    })
  })

  it('builds a detail panel: gateway, internet, checks, devices, clients by network, charts', async () => {
    const s = await unifi.fetchStats(createTestCtx(unifi, { options, secrets, fetch: server() }))
    const panel = panelOf(s.data)!
    expect(panel.sections.map((x) => `${x.kind}:${x.title}`)).toEqual([
      'stats:Gateway',
      'chart:Gateway load',
      'stats:Internet',
      'table:Internet checks',
      'chart:Internet throughput',
      'chart:Ping',
      'table:Devices',
      'table:Clients by network',
    ])
    const [gateway, , internet, checks, , , devices, byNetwork] = panel.sections
    expect(gateway).toMatchObject({ summary: 'Gateway, model UDMPRO' })
    expect(gateway!.kind === 'stats' && gateway!.stats.find((x) => x.label === 'Network app')).toMatchObject({
      value: '9.0.114',
    })
    expect(internet!.kind === 'stats' && internet!.stats.find((x) => x.label === 'Speed test down')).toMatchObject({
      value: 512.4e6,
      format: 'bitsPerSecond',
    })
    expect(checks!.kind === 'table' && checks!.rows).toEqual([
      { cells: ['1.1.1.1', 'DNS', 14, 98.5], tone: 'warn' },
      { cells: ['ping.example.com', 'ICMP', 9, 100] },
    ])
    // Gateway first, then by kind and name; an update waiting makes the row amber.
    expect(devices!.kind === 'table' && devices!.rows.map((r) => [r.cells[0], r.cells[2], r.tone])).toEqual([
      ['Gateway', 'Online', 'ok'],
      ['Garden AP', 'Online', 'ok'],
      ['Office AP', 'Online', 'warn'],
      ['Desk switch', 'Online', 'ok'],
    ])
    expect(devices).toMatchObject({ summary: '4 devices, all online', wide: true })
    expect(byNetwork!.kind === 'table' && byNetwork!.rows.map((r) => r.cells)).toEqual([
      ['IoT', 0, 3, 3],
      ['LAN', 2, 1, 3],
      ['Guest', 0, 1, 1],
    ])
  })

  it('is degraded and names the device when a UniFi device is offline', async () => {
    const offline = { ...device, data: device.data.map((d) => (d.name === 'Garden AP' ? { ...d, state: 0 } : d)) }
    const s = await unifi.fetchStats(createTestCtx(unifi, { options, secrets, fetch: server({ devices: offline }) }))
    expect(s).toMatchObject({
      status: 'degraded',
      detail: 'A UniFi device is not online: Garden AP',
      fields: { devices_offline: 1 },
    })
  })

  it('still answers from stat/health when the device and client lists fail', async () => {
    const base = server()
    const f = routes({
      'POST /api/auth/login': (r: Request) => base(r),
      '/proxy/network/api/s/default/stat/health': (r: Request) => base(r),
    })
    const s = await unifi.fetchStats(createTestCtx(unifi, { options, secrets, fetch: f }))
    expect(s.status).toBe('up')
    expect(s.fields).toMatchObject({ wired_clients: 23, devices_offline: null, gateway_cpu: 11.2 })
    expect(panelOf(s.data)!.sections.map((x) => x.title)).toEqual([
      'Gateway',
      'Gateway load',
      'Internet',
      'Internet checks',
      'Internet throughput',
      'Ping',
    ])
  })

  it('says when the site is wrong', async () => {
    const ctx = createTestCtx(unifi, { options: { ...options, site: 'nope' }, secrets, fetch: server() })
    await expect(unifi.fetchStats(ctx)).rejects.toThrow(/UniFi has no site "nope"/)
  })

  it('tests and reports the Network version, with certificate checks off', async () => {
    const ctx = createTestCtx(unifi, { options: { ...options, verifyTls: false }, secrets, fetch: server() })
    expect(await unifi.test(ctx)).toEqual({
      ok: true,
      message: 'Connected to UniFi Network 9.0.114',
      version: '9.0.114',
    })
  })

  standardCases(unifi, { options, secrets, authWords: /UniFi refused the username or password/ })
})
