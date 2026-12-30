import { describe, expect, it } from 'vitest'
import { applyDiscovery, type DiscoverySource } from '../src/discovery'
import type { PortalgooConfig } from '../src/config/schema'

const base = (over: Partial<PortalgooConfig['settings']> = {}): PortalgooConfig => ({
  settings: { title: 'Portalgoo', discovery: true, ...over } as PortalgooConfig['settings'],
  hosts: [
    { id: 'server', name: 'Server', agent: true, links: [] },
    { id: 'nas', name: 'NAS', agent: true, links: [], discovery: false },
  ],
  integrations: [{ id: 'sonarr', type: 'sonarr', url: 'http://127.0.0.1:8989', apiKey: { secret: 'sonarr_key' } }],
  dashboard: { widgets: [], footer: [], groups: [{ name: 'Media', tiles: [{ integration: 'sonarr' }, { name: 'Plex' }] }] },
})

const secretsOf = (t: string) => ({ jellyfin: ['apiKey'], adguard: ['username', 'password'] })[t]

const server = (containers: DiscoverySource['containers'], states: Record<string, string> = {}): DiscoverySource => ({
  host: 'server',
  containers,
  states,
})

describe('applyDiscovery', () => {
  it('reads hangar.* labels from agents older than the rename, with portalgoo.* winning', () => {
    const r = applyDiscovery(
      base(),
      [server([{ name: 'wiki', labels: { 'hangar.name': 'Old name', 'portalgoo.name': 'Wiki', 'hangar.href': 'https://wiki.example.home' } }])],
      secretsOf,
    )
    const tiles = r.config.dashboard.groups.flatMap((g) => g.tiles)
    expect(tiles).toContainEqual(expect.objectContaining({ name: 'Wiki', href: 'https://wiki.example.home' }))
  })

  it('adds labelled containers after the YAML tiles, and integration instances for typed ones', () => {
    const r = applyDiscovery(
      base(),
      [
        server(
          [
            {
              name: 'jellyfin',
              labels: {
                'portalgoo.group': 'media',
                'portalgoo.name': 'Jellyfin',
                'portalgoo.type': 'jellyfin',
                'portalgoo.url': 'http://jellyfin:8096',
                'portalgoo.secret': 'jellyfin_key',
                'portalgoo.href': 'https://jellyfin.example.home',
                'portalgoo.fields': 'streams, movies',
                'portalgoo.options.server': 'emby',
              },
            },
            { name: 'it-tools', labels: { 'portalgoo.href': 'http://tools.example.home', 'portalgoo.icon': 'wrench' } },
          ],
          { 'container.it-tools.state': 'exited' },
        ),
      ],
      secretsOf,
    )
    const groups = r.config.dashboard.groups
    expect(groups.map((g) => [g.name, g.tiles.length])).toEqual([
      ['Media', 3],
      ['Discovered', 1],
    ])
    expect(groups[0]!.tiles[2]).toEqual({
      integration: 'server-jellyfin',
      href: 'https://jellyfin.example.home',
      fields: ['streams', 'movies'],
    })
    expect(r.config.integrations.at(-1)).toEqual({
      id: 'server-jellyfin',
      type: 'jellyfin',
      host: 'server',
      name: 'Jellyfin',
      url: 'http://jellyfin:8096',
      apiKey: { secret: 'jellyfin_key' },
      server: 'emby',
    })
    expect(groups[1]!.tiles[0]).toEqual({
      name: 'it-tools',
      href: 'http://tools.example.home',
      icon: 'wrench',
      description: 'Stopped (exited)',
    })
    expect(r.discovered.get(groups[1]!.tiles[0]!)).toEqual({ host: 'server', container: 'it-tools', stopped: 'exited' })
    expect(r.discovered.has(groups[0]!.tiles[0]!)).toBe(false)
  })

  it('lets YAML win, and says so', () => {
    const r = applyDiscovery(
      base(),
      [
        server([
          { name: 'sonarr', labels: { 'portalgoo.id': 'sonarr', 'portalgoo.type': 'sonarr' } },
          { name: 'plex', labels: { 'portalgoo.group': 'Media', 'portalgoo.name': 'Plex' } },
          { name: 'adguard', labels: { 'portalgoo.type': 'adguard', 'portalgoo.secret': 'x', 'portalgoo.href': 'not a url' } },
        ]),
      ],
      secretsOf,
    )
    expect(r.config.dashboard.groups[0]!.tiles).toHaveLength(2)
    expect(r.notes).toEqual([
      'Server, container sonarr: "sonarr" is already in integrations.yaml, so its labels are ignored.',
      'Server, container plex: "Plex" is already a tile in Media, so its labels are ignored.',
      'Server, container adguard: adguard has 2 secrets (username, password); use portalgoo.secret.<option> to say which.',
      'Server, container adguard: portalgoo.href "not a url" isn\'t a web address; left out.',
    ])
  })

  it('respects the switches and unknown hosts', () => {
    const c = [{ name: 'x', labels: { 'portalgoo.name': 'X' } }]
    expect(applyDiscovery(base({ discovery: false }), [server(c)], secretsOf).discovered.size).toBe(0)
    expect(applyDiscovery(base(), [{ host: 'nas', containers: c, states: {} }], secretsOf).discovered.size).toBe(0)
    expect(applyDiscovery(base(), [{ host: 'gone', containers: c, states: {} }], secretsOf).discovered.size).toBe(0)
  })

  it('never changes the config it was given', () => {
    const cfg = base()
    const before = JSON.stringify(cfg)
    applyDiscovery(cfg, [server([{ name: 'x', labels: { 'portalgoo.group': 'Media', 'portalgoo.name': 'X' } }])], secretsOf)
    expect(JSON.stringify(cfg)).toBe(before)
  })
})
