import { dashboardFile, portalgooFile, host, type PortalgooConfig } from '@portalgoo/core/config'
import type { HostState } from '@portalgoo/core/status'
import { describe, expect, it } from 'vitest'
import type { CheckSpec } from '../src/checks'
import type { Result } from '../src/tiles'
import { healthCards, parseHealthWidget, summarise, type HealthDeps, type HealthHost } from './index'

const NOW = Date.UTC(2026, 11, 2, 12, 0, 0) // 2 Dec 2026 12:00 UTC
const S = NOW / 1000
const H = 3600

const config: PortalgooConfig = {
  settings: portalgooFile.parse({}),
  hosts: [],
  integrations: [
    { id: 'sonarr', type: 'sonarr', host: 'server' },
    { id: 'plex', type: 'plex', host: 'server', name: 'Plex' },
    { id: 'nas-app', type: 'http-json', host: 'nas', name: 'NAS app' },
    { id: 'cockpit', type: 'cockpit' },
  ],
  dashboard: dashboardFile.parse({
    groups: [{ name: 'G', tiles: [{ name: 'Router', check: { ping: '192.168.1.1' } }, { integration: 'sonarr' }] }],
  }),
}

const mk = (
  id: string,
  name: string,
  state: HostState,
  metrics: Record<string, number> = {},
  states: Record<string, string> = {},
): HealthHost => ({
  host: host.parse({ id, name }),
  state,
  metrics,
  states,
})

const stats: Record<string, Result> = {
  sonarr: { status: 'up', fields: {}, fetchedAt: NOW },
  plex: {
    status: 'down',
    fields: {},
    detail: 'No answer from http://server.example.home:32400 after 8 s',
    fetchedAt: NOW,
  },
  'nas-app': { status: 'down', fields: {}, detail: 'No answer', fetchedAt: NOW },
  cockpit: { status: 'degraded', fields: {}, detail: 'slow', fetchedAt: NOW },
}

function deps(hosts: HealthHost[], over: Partial<HealthDeps> = {}): HealthDeps {
  return {
    config,
    tiles: {
      instanceStats: async (id) => stats[id] ?? null,
      checkStatus: async (spec: CheckSpec) =>
        spec.ping === '192.168.1.1'
          ? { status: 'up', fields: {}, fetchedAt: NOW }
          : { status: 'down', fields: {}, detail: `No ping reply from ${spec.ping} within 5 s`, fetchedAt: NOW },
    },
    hosts: async () => hosts,
    now: () => NOW,
    timeZone: 'UTC',
    nameOf: (t) => ({ sonarr: 'Sonarr', cockpit: 'Cockpit' })[t],
    ...over,
  }
}

const server = (m: Record<string, number> = {}, s: Record<string, string> = {}) => mk('server', 'Server', 'up', m, s)

describe('health widget config', () => {
  it('takes card names or full cards, up to four', () => {
    const r = parseHealthWidget({ type: 'health', cards: ['services', { type: 'backups', maxAge: '2d' }] })
    expect(r.ok && r.cards.map((c) => c.type)).toEqual(['services', 'backups'])
    expect(r.ok && r.cards[1]).toMatchObject({ name: 'Backups', maxAge: '2d', sources: [] })
    const bad = parseHealthWidget({ type: 'health', cards: ['services', 'power', 'mounts', 'backups', 'services'] })
    expect(bad).toEqual({
      ok: false,
      problems: ['dashboard.yaml, health widget, cards: The health row shows up to four cards'],
    })
    expect(parseHealthWidget({ type: 'health', cards: ['nonsense'] })).toEqual({
      ok: false,
      problems: [
        'dashboard.yaml, health widget, cards.0: use services, backups, power or mounts, or a card with type services, backups, power, mounts, check or metric',
      ],
    })
  })
})

describe('summaries', () => {
  it('reads as plain words', () => {
    const w = { ok: 'up', empty: 'Nothing' }
    expect(summarise([], w)).toBe('Nothing')
    expect(
      summarise(
        [
          { name: 'A', status: 'up' },
          { name: 'B', status: 'up' },
        ],
        w,
      ),
    ).toBe('All 2 up')
    expect(
      summarise(
        [
          { name: 'A', status: 'up' },
          { name: 'B', status: 'asleep' },
        ],
        w,
      ),
    ).toBe('1 of 2 up, 1 asleep')
    expect(
      summarise(
        [
          { name: 'Sonarr', status: 'down' },
          { name: 'Plex', status: 'down' },
          { name: 'NZBGet', status: 'degraded' },
        ],
        w,
      ),
    ).toBe('2 down, 1 needs a look')
    expect(summarise([{ name: 'A', status: 'unknown' }], w)).toBe('Not checked yet')
  })
})

describe('services card', () => {
  it('counts integrations and check tiles; a sleeping host is never red', async () => {
    const [c] = await healthCards(
      [{ type: 'services', name: 'Services', exclude: ['cockpit'] }],
      deps([server(), mk('nas', 'NAS', 'asleep')]),
    )
    expect(c).toMatchObject({
      kind: 'services',
      title: 'Services',
      status: 'down',
      summary: '1 down: Plex, 1 asleep',
      checkedAt: NOW,
    })
    expect(c!.items).toEqual([
      { name: 'Sonarr', status: 'up' },
      { name: 'Plex', status: 'down', detail: 'No answer from http://server.example.home:32400 after 8 s' },
      { name: 'NAS app', status: 'asleep', detail: 'No answer' },
      { name: 'Router', status: 'up' },
    ])
  })

  it('include narrows it down', async () => {
    const [c] = await healthCards([{ type: 'services', name: 'Media', include: ['sonarr'], exclude: [] }], deps([]))
    expect(c).toMatchObject({ status: 'up', summary: 'Up' })
  })
})

describe('backups card', () => {
  const card = { type: 'backups' as const, name: 'Nightly backup', sources: [], maxAge: '26h' }
  it('finds every unit the agents report and says when they last ran', async () => {
    const hosts = [
      server(
        { 'unit.br-backup.last_run': S - 8.5 * H, 'unit.br-backup.next_run': S + 15 * H },
        { 'unit.br-backup.result': 'success' },
      ),
      mk('db', 'DB', 'up', { 'unit.db-backup.last_run': S - 8 * H }, { 'unit.db-backup.result': 'success' }),
    ]
    const [c] = await healthCards([card], deps(hosts))
    expect(c).toMatchObject({ status: 'up', summary: 'All 2 fine, last 8 hours ago' })
    expect(c!.items[0]).toEqual({ name: 'br-backup', status: 'up', detail: 'last ran 8 hours ago (03:30)' })
  })

  it('a failed run is red, a late one yellow, a very late one red', async () => {
    const hosts = [
      server(
        { 'unit.a.last_run': S - 6 * H, 'unit.b.last_run': S - 30 * H, 'unit.c.last_run': S - 60 * H },
        { 'unit.a.result': 'exit-code', 'unit.b.result': 'success', 'unit.c.result': 'success' },
      ),
    ]
    const [c] = await healthCards([card], deps(hosts))
    expect(c!.items).toEqual([
      { name: 'a', status: 'down', detail: 'failed 6 hours ago' },
      { name: 'b', status: 'degraded', detail: 'late: last ran yesterday (06:00)' },
      { name: 'c', status: 'down', detail: 'late: last ran 2 days ago (00:00)' },
    ])
    expect(c!.summary).toBe('2 down, 1 needs a look')
  })

  it('reads a restic time from a custom metric, and keeps a sleeping host grey', async () => {
    const hosts = [mk('nas', 'NAS', 'asleep', { 'custom.restic.last': S - 50 * H })]
    const [c] = await healthCards(
      [{ ...card, sources: [{ host: 'nas', metric: 'custom.restic.last', name: 'NAS restic' }] }],
      deps(hosts),
    )
    expect(c!.items).toEqual([{ name: 'NAS restic', status: 'asleep', detail: 'late: last ran 2 days ago (10:00)' }])
    expect(c!.status).toBe('asleep')
  })

  it('says when nothing is reported', async () => {
    const [c] = await healthCards([card], deps([server()]))
    expect(c).toMatchObject({ status: 'unknown', summary: 'No backups reported' })
  })
})

describe('power card', () => {
  const card = { type: 'power' as const, name: 'Power', ups: [], lowBattery: 20 }
  it('one laptop off its charger is yellow', async () => {
    const hosts = [
      mk('a', 'Laptop A', 'up', { 'battery.on_ac': 0, 'battery.percent': 82 }),
      mk('b', 'Laptop B', 'up', { 'battery.on_ac': 1, 'battery.percent': 100 }),
      server(),
    ]
    const [c] = await healthCards([card], deps(hosts))
    expect(c).toMatchObject({ status: 'degraded', summary: 'Laptop A on battery' })
    expect(c!.items).toEqual([
      { name: 'Laptop A', status: 'degraded', detail: 'on battery, 82%' },
      { name: 'Laptop B', status: 'up', detail: 'on mains, 100%' },
    ])
  })

  it('every machine on battery at once is a power cut', async () => {
    const hosts = [
      mk('a', 'Laptop A', 'up', { 'battery.on_ac': 0, 'battery.percent': 82 }),
      mk('b', 'Laptop B', 'up', { 'battery.on_ac': 0, 'battery.percent': 64 }),
    ]
    const [c] = await healthCards([card], deps(hosts))
    expect(c).toMatchObject({ status: 'down', summary: 'Power cut? All 2 on battery' })
  })

  it('reads a UPS from custom metrics, and low charge is red', async () => {
    const hosts = [server({ 'custom.ups.on_battery': 1, 'custom.ups.charge': 15 })]
    const [c] = await healthCards(
      [
        {
          ...card,
          ups: [{ host: 'server', name: 'UPS', onBattery: 'custom.ups.on_battery', charge: 'custom.ups.charge' }],
        },
      ],
      deps(hosts),
    )
    expect(c!.items).toEqual([{ name: 'UPS', status: 'down', detail: 'on battery, 15%' }])
  })

  it('all on mains', async () => {
    const [c] = await healthCards([card], deps([mk('a', 'Laptop A', 'up', { 'battery.on_ac': 1 })]))
    expect(c).toMatchObject({ status: 'up', summary: 'On mains' })
  })
})

describe('mounts card', () => {
  const card = { type: 'mounts' as const, name: 'Media drives', warnAt: 90, downAt: 97, diskHealth: true }
  it('checks listed mounts are there and not too full', async () => {
    const hosts = [
      server({
        'disk./.total': 100,
        'disk./.used': 50,
        'disk./Volumes/Media_1.total': 1000,
        'disk./Volumes/Media_1.used': 930,
      }),
      mk('nas', 'NAS', 'asleep'),
    ]
    const [c] = await healthCards(
      [
        {
          ...card,
          mounts: [
            { host: 'server', path: '/Volumes/Media 1', name: 'Media 1' },
            { host: 'server', path: '/Volumes/Media 2', name: 'Media 2' },
            { host: 'nas', path: '/data' },
          ],
        },
      ],
      deps(hosts),
    )
    expect(c!.items).toEqual([
      { name: 'Media 1', status: 'degraded', detail: '93% full' },
      { name: 'Media 2', status: 'down', detail: 'not mounted on Server' },
      { name: '/data', status: 'asleep', detail: 'NAS is asleep' },
    ])
    expect(c).toMatchObject({ status: 'down', summary: '1 missing: Media 2' })
  })

  it('defaults to every disk reported', async () => {
    const [c] = await healthCards([{ ...card, mounts: [] }], deps([server({ 'disk./.total': 100, 'disk./.used': 10 })]))
    expect(c).toMatchObject({ status: 'up', summary: 'Mounted' })
  })

  it('adds failing disks and degraded arrays, and only those', async () => {
    const hosts = [
      server(
        {
          'disk./.total': 100,
          'disk./.used': 10,
          'smart.sda.healthy': 1,
          'smart.sdb.healthy': 0,
          'smart.nvme0.healthy': 1,
          'smart.nvme0.wear_percent': 95,
          'raid.md0.degraded': 0,
          'raid.md1.degraded': 1,
          'raid.md1.sync_percent': 40,
        },
        { 'raid.md0.state': 'clean', 'raid.md1.state': 'recovering' },
      ),
    ]
    const [c] = await healthCards([{ ...card, mounts: [] }], deps(hosts))
    expect(c!.items).toEqual([
      { name: '/', status: 'up', detail: '10% full' },
      { name: 'Server md1', status: 'degraded', detail: 'Rebuilding, 40.0%' },
      { name: 'Server nvme0', status: 'degraded', detail: '95% worn' },
      { name: 'Server sdb', status: 'down', detail: 'SMART check failed' },
    ])
    expect(c!.status).toBe('down')
    const [off] = await healthCards([{ ...card, mounts: [], diskHealth: false }], deps(hosts))
    expect(off!.items).toHaveLength(1)
  })
})

describe('custom cards', () => {
  it('runs a plain check through the shared cache', async () => {
    const [c] = await healthCards([{ type: 'check', name: 'NAS', check: { ping: '192.168.1.9' } }], deps([]))
    expect(c).toMatchObject({ status: 'down', summary: 'No ping reply from 192.168.1.9 within 5 s' })
  })

  it('applies thresholds to a metric', async () => {
    const hosts = [server({ 'temp.cpu': 81 })]
    const [c] = await healthCards(
      [{ type: 'metric', name: 'CPU temp', host: 'server', key: 'temp.cpu', warnAbove: 75, downAbove: 85, unit: '°C' }],
      deps(hosts),
    )
    expect(c).toMatchObject({ status: 'degraded', summary: '81 °C' })
  })

  it('a host that is not responding makes its cards red, with the reason', async () => {
    const [c] = await healthCards(
      [{ type: 'metric', name: 'RAID', host: 'server', key: 'custom.raid.degraded', downAbove: 0 }],
      deps([mk('server', 'Server', 'not-responding')]),
    )
    expect(c).toMatchObject({ status: 'down', summary: "Server isn't responding" })
  })
})

describe('failures', () => {
  it('a card that fails says so instead of throwing', async () => {
    const d = deps([])
    d.tiles.instanceStats = async () => {
      throw new Error('boom')
    }
    const [c] = await healthCards([{ type: 'services', name: 'Services', exclude: [] }], d)
    expect(c).toMatchObject({ status: 'unknown', summary: "Couldn't work this out: boom" })
  })
})

describe('agent key rules', () => {
  it('match the agent: runs of odd characters become one _, units keep their dots', async () => {
    const { mountKey, unitKey } = await import('./index')
    expect(mountKey('/Volumes/Backup (Old)')).toBe('/Volumes/Backup_Old_')
    expect(mountKey('/var/lib/pgsql')).toBe('/var/lib/pgsql')
    expect(unitKey('restic.nightly.service')).toBe('restic.nightly')
    expect(unitKey('foo bar')).toBe('foo_bar')
  })
})

describe('house rules: machines in services, mounts served by a sleeping host', () => {
  it('counts awake machines in the services card when asked, and never sleeping ones', async () => {
    const nas = { ...mk('nas', 'NAS', 'asleep'), reason: 'Asleep until 12:00' }
    const [c] = await healthCards(
      [{ type: 'services', name: 'Services', exclude: ['plex', 'nas-app', 'cockpit'], hosts: true }],
      deps([server(), nas, mk('pi', 'Pi', 'not-responding'), mk('db', 'DB', 'needs-a-look')]),
    )
    expect(c!.items.map((i) => `${i.name}:${i.status}`)).toEqual([
      'Sonarr:up',
      'Router:up',
      'Server:up',
      'Pi:down',
      'DB:degraded',
    ])
    expect(c!.summary).toBe('1 down, 1 needs a look')
  })

  it('takes a list of host ids', async () => {
    const [c] = await healthCards(
      [{ type: 'services', name: 'Services', include: [], exclude: [], hosts: ['server'] }],
      deps([server(), mk('pi', 'Pi', 'not-responding')]),
    )
    expect(c!.items.map((i) => i.name)).toEqual(['Server'])
  })

  it('reads a missing share as asleep while the host serving it sleeps, and as missing when it is awake', async () => {
    const card = { type: 'mounts' as const, name: 'Media drives', warnAt: 90, downAt: 97, diskHealth: true }
    const mounts = [{ host: 'server', path: '/mnt/media', name: 'Media', servedBy: 'nas' }]
    const nasAsleep = { ...mk('nas', 'NAS', 'asleep'), reason: 'Asleep until 12:00' }
    const [asleep] = await healthCards([{ ...card, mounts }], deps([server(), nasAsleep]))
    expect(asleep!.items).toEqual([{ name: 'Media', status: 'asleep', detail: 'NAS: Asleep until 12:00' }])
    expect(asleep!.status).not.toBe('down')
    const [awake] = await healthCards([{ ...card, mounts }], deps([server(), mk('nas', 'NAS', 'up')]))
    expect(awake!.items[0]).toMatchObject({ status: 'down', detail: 'not mounted on Server' })
  })
})
