import { dashboardFile, portalgooFile, type PortalgooConfig } from '@portalgoo/core/config'
import { createRegistry } from '@portalgoo/core/integration'
import { fakeIntegration } from '@portalgoo/core/testing'
import pino from 'pino'
import { describe, expect, it } from 'vitest'
import httpJson from '../http-json/index'
import sonarr from '../sonarr/index'
import queueStatus from '../sonarr/fixtures/queue-status.json'
import rootfolder from '../sonarr/fixtures/rootfolder.json'
import series from '../sonarr/fixtures/series.json'
import wantedMissing from '../sonarr/fixtures/wanted-missing.json'
import { routes, status } from './testing'
import { createTileService, parseTileId, tileIds, type TileServiceDeps } from './tiles'

function config(over: { integrations?: PortalgooConfig['integrations']; groups?: unknown[] } = {}): PortalgooConfig {
  return {
    settings: portalgooFile.parse({}),
    hosts: [],
    integrations: over.integrations ?? [
      {
        id: 'sonarr',
        type: 'sonarr',
        host: 'server',
        url: 'http://sonarr.example.home:8989',
        apiKey: { secret: 'sonarr_api_key' },
      },
      { id: 'fake', type: 'fake', apiKey: { secret: 'fake_key' } },
      { id: 'broken', type: 'fake', mode: 'nope', apiKey: { secret: 'fake_key' } },
      { id: 'mystery', type: 'not-a-type' },
      { id: 'nosecret', type: 'fake', apiKey: { secret: 'missing_one' } },
      {
        id: 'json',
        type: 'http-json',
        url: 'http://json.example.home/s.json',
        fields: { jobs: { path: '$.jobs', label: 'Jobs' } },
      },
    ],
    dashboard: dashboardFile.parse({
      groups: over.groups ?? [
        {
          name: 'Media',
          tiles: [
            { integration: 'sonarr' },
            { integration: 'fake', fields: ['freeSpace', 'download', 'nonsense'] },
            { integration: 'broken' },
            { integration: 'mystery' },
            { integration: 'nosecret' },
            { integration: 'gone' },
            { integration: 'json' },
          ],
        },
        {
          name: 'Tools',
          tiles: [
            { name: 'Router', check: { ping: '192.168.1.1' } },
            { name: 'Just a link', href: 'https://example.home' },
          ],
        },
      ],
    }),
  }
}

const sonarrRoutes = (extra: Record<string, unknown> = {}) =>
  routes({
    '/api/v3/queue/status': queueStatus,
    '/api/v3/wanted/missing': wantedMissing,
    '/api/v3/series': series,
    '/api/v3/rootfolder': rootfolder,
    '/s.json': { jobs: 7 },
    ...extra,
  })

function setup(over: Partial<TileServiceDeps> = {}, cfg = config()) {
  let t = 1_000_000
  const lines: { level: number; msg: string }[] = []
  const log = pino({ level: 'info' }, { write: (s: string) => void lines.push(JSON.parse(s)) })
  const fetch = (over.fetch as ReturnType<typeof routes>) ?? sonarrRoutes()
  let current = cfg
  const svc = createTileService({
    registry: createRegistry([sonarr, fakeIntegration, httpJson]),
    config: () => current,
    secret: async (n) => (n === 'missing_one' ? null : `value-of-${n}`),
    log,
    now: () => t,
    check: async () => ({ status: 'up' }),
    ...over,
    fetch,
  })
  return {
    svc,
    fetch,
    lines,
    advance: (ms: number) => (t += ms),
    setConfig: (c: PortalgooConfig) => (current = c),
  }
}

describe('tile ids', () => {
  it('parses group.tile and lists every tile', () => {
    expect(parseTileId('2.10')).toEqual([2, 10])
    expect(parseTileId('2')).toBeNull()
    expect(parseTileId('a.b')).toBeNull()
    expect(tileIds(config())).toEqual(['0.0', '0.1', '0.2', '0.3', '0.4', '0.5', '0.6', '1.0', '1.1'])
  })
})

describe('tile service', () => {
  it('returns the default fields, formatted', async () => {
    const { svc } = setup()
    const r = await svc.getTile('0.0')
    expect(r).toEqual({
      id: '0.0',
      status: 'up',
      fields: [
        { key: 'wanted', label: 'Wanted', value: 12, display: '12' },
        { key: 'queued', label: 'Queued', value: 3, display: '3' },
        { key: 'series', label: 'Series', value: 3, display: '3' },
      ],
      fetchedAt: 1_000_000,
    })
  })

  it("uses the tile's fields, and shows an unknown one as a dash", async () => {
    const { svc } = setup()
    const r = await svc.getTile('0.1')
    expect(r?.fields).toEqual([
      { key: 'freeSpace', label: 'Free', value: 212e9, display: '212 GB' },
      { key: 'download', label: 'Download', value: 1_250_000, display: '1.3 MB/s' },
      { key: 'nonsense', label: 'nonsense', value: null, display: '–' },
    ])
    expect(r?.data).toEqual({ note: 'detail panel data' })
  })

  it("uses an instance's own fields (http-json)", async () => {
    const { svc } = setup()
    expect((await svc.getTile('0.6'))?.fields).toEqual([{ key: 'jobs', label: 'Jobs', value: 7, display: '7' }])
  })

  it('serves cached tiles for first paint without calling the app', async () => {
    const { svc, fetch, advance } = setup()
    expect(await svc.cachedTile('0.0')).toBeNull()
    expect(fetch.calls).toHaveLength(0)
    const live = await svc.getTile('0.0')
    const calls = fetch.calls.length
    expect(await svc.cachedTile('0.0')).toEqual(live)
    expect(fetch.calls).toHaveLength(calls)
    advance(16_000)
    expect(await svc.cachedTile('0.0')).toBeNull()
  })

  it('is null for an unknown tile', async () => {
    const { svc } = setup()
    expect(await svc.getTile('0.99')).toBeNull()
    expect(await svc.getTile('9.0')).toBeNull()
    expect(await svc.getTile('x')).toBeNull()
  })

  it('makes one upstream call per instance per TTL, however many ask', async () => {
    const { svc, fetch, advance } = setup()
    await Promise.all(Array.from({ length: 6 }, () => svc.getTile('0.0')))
    expect(fetch.calls.filter((c) => c.endsWith('/queue/status'))).toHaveLength(1)
    advance(10_000)
    await svc.getTile('0.0')
    expect(fetch.calls.filter((c) => c.endsWith('/queue/status'))).toHaveLength(1)
    advance(6_000)
    const r = await svc.getTile('0.0')
    expect(fetch.calls.filter((c) => c.endsWith('/queue/status'))).toHaveLength(2)
    expect(r?.fetchedAt).toBe(1_016_000)
  })

  it('fetches again at once when the instance config changes', async () => {
    const { svc, fetch, setConfig } = setup()
    await svc.getTile('0.0')
    const c = config()
    c.integrations[0] = { ...c.integrations[0]!, url: 'http://sonarr2.example.home:8989' }
    setConfig(c)
    await svc.getTile('0.0')
    expect(fetch.calls.filter((x) => x.endsWith('/queue/status'))).toHaveLength(2)
  })

  it('shows config problems as unknown, with the reason', async () => {
    const { svc } = setup()
    expect(await svc.getTile('0.2')).toMatchObject({
      status: 'unknown',
      detail: expect.stringMatching(/integrations.yaml, "broken": mode/),
    })
    expect(await svc.getTile('0.3')).toMatchObject({
      status: 'unknown',
      detail: expect.stringMatching(/Unknown integration type "not-a-type"/),
    })
    expect(await svc.getTile('0.4')).toMatchObject({
      status: 'unknown',
      detail: 'Needs its key. Set "missing_one" in Settings > Keys and passwords.',
    })
    expect(await svc.getTile('0.5')).toMatchObject({
      status: 'unknown',
      detail: 'dashboard.yaml: no integration "gone" in integrations.yaml',
    })
  })

  it('logs going down once and coming back once', async () => {
    let down = true
    const fetch = sonarrRoutes({ '/api/v3/queue/status': () => (down ? status(500) : Response.json(queueStatus)) })
    const { svc, lines, advance } = setup({ fetch })
    const r = await svc.getTile('0.0')
    expect(r).toMatchObject({
      status: 'down',
      detail: 'HTTP 500 from http://sonarr.example.home:8989/api/v3/queue/status',
    })
    expect(r?.fields.map((f) => f.display)).toEqual(['–', '–', '–'])
    advance(20_000)
    await svc.getTile('0.0')
    advance(20_000)
    down = false
    await svc.getTile('0.0')
    advance(20_000)
    await svc.getTile('0.0')
    expect(lines.map((l) => l.msg)).toEqual([
      'Sonarr is down: HTTP 500 from http://sonarr.example.home:8989/api/v3/queue/status',
      'Sonarr is back after 40 seconds',
    ])
  })

  it('shows a service on a sleeping host as asleep', async () => {
    const fetch = sonarrRoutes({ '/api/v3/queue/status': () => status(502) })
    const { svc } = setup({ fetch, hostState: (h) => (h === 'server' ? 'asleep' : undefined) })
    expect((await svc.getTile('0.0'))?.status).toBe('asleep')
  })

  it('takes host states from an async source, and ignores one that fails', async () => {
    const fetch = sonarrRoutes({ '/api/v3/queue/status': () => status(502) })
    const asleep = setup({ fetch, hostState: async () => 'asleep' as const })
    expect((await asleep.svc.getTile('0.0'))?.status).toBe('asleep')
    const broken = setup({ fetch, hostState: async () => Promise.reject(new Error('db down')) })
    expect((await broken.svc.getTile('0.0'))?.status).toBe('down')
  })

  it('runs plain checks, cached for the tile polling interval', async () => {
    let n = 0
    const { svc, advance } = setup({
      check: async () => (n++, { status: 'down', detail: 'No ping reply from 192.168.1.1 within 5 s' }),
    })
    expect(await svc.getTile('1.0')).toEqual({
      id: '1.0',
      status: 'down',
      fields: [],
      detail: 'No ping reply from 192.168.1.1 within 5 s',
      fetchedAt: 1_000_000,
    })
    await svc.getTile('1.0')
    advance(15_000)
    await svc.getTile('1.0')
    expect(n).toBe(2)
  })

  it('a tile with neither integration nor check is unknown', async () => {
    const { svc } = setup()
    expect(await svc.getTile('1.1')).toEqual({ id: '1.1', status: 'unknown', fields: [], fetchedAt: 1_000_000 })
  })
})
