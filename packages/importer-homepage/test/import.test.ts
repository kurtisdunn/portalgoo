import { loadConfig } from '@portalgoo/core/config'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { formatReport, guessIcon, homepagePathToJsonPath, importHomepage, writeImport } from '../src/index'

const fixture = fileURLToPath(new URL('./fixtures/household', import.meta.url))
const temp: string[] = []
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'portalgoo-import-'))
  temp.push(d)
  return d
}
afterAll(() => temp.forEach((d) => rmSync(d, { recursive: true, force: true })))

describe('import homepage: a real Homepage config (names and secrets replaced)', async () => {
  const r = await importHomepage(fixture)

  it('keeps every group and service, in order', () => {
    expect(r.config.dashboard.groups.map((g) => [g.name, g.icon, g.tiles.length])).toEqual([
      ['Cinema', 'circle-play', 2],
      ['Download bay', 'inbox', 5],
      ['House & network', 'house', 2],
      ['Workshop', 'wrench', 4],
      ['Databases', 'database', 3],
    ])
    expect(r.config.portalgoo).toEqual({
      title: 'Home dashboard',
      description: 'Everything running in the house',
      maxColumns: 5,
      icon: 'dashboard-icon-192.png',
      plugins: [],
    })
  })

  it('turns known widgets into integrations with the same fields, renamed where Portalgoo differs', () => {
    const byId = Object.fromEntries(r.config.integrations.map((i) => [i.id, i]))
    expect(byId.sonarr).toEqual({
      id: 'sonarr',
      type: 'sonarr',
      url: 'http://127.0.0.1:8989',
      apiKey: { secret: 'sonarr_key' },
    })
    expect(byId.router).toMatchObject({
      type: 'unifi',
      name: 'Router',
      verifyTls: false,
      username: { secret: 'unifi_user' },
    })
    const tiles = r.config.dashboard.groups.flatMap((g) => g.tiles)
    const tile = (id: string) => tiles.find((t) => t.integration === id)!
    expect(tile('prowlarr').fields).toEqual(['grabs', 'queries', 'failed_grabs', 'failed_queries'])
    expect(tile('qbittorrent').fields).toEqual(['download', 'upload', 'leeching', 'seeding'])
    expect(tile('router').fields).toEqual(['wan', 'uptime', 'wired_clients', 'wifi_clients'])
    expect(tile('home-assistant').fields).toBeUndefined() // custom templates: default fields
    expect(tile('sonarr')).toEqual({
      integration: 'sonarr',
      href: 'https://sonarr.example.home',
      description: 'Finds and files TV episodes',
      fields: ['queued', 'wanted', 'series'],
    })
  })

  it('turns customapi into http-json with the secret header as a secret', () => {
    const sorter = r.config.integrations.find((i) => i.id === 'sorter')
    expect(sorter).toEqual({
      id: 'sorter',
      type: 'http-json',
      name: 'Sorter',
      url: 'http://127.0.0.1:8787/api/v1/stats',
      apiKey: { secret: 'sorter_token' },
      apiKeyHeader: 'Authorization',
      apiKeyPrefix: 'Bearer ',
      fields: {
        filed_today: { path: '$.inRange.imported', label: 'Filed today' },
        filed: { path: '$.totals.imported', label: 'Filed' },
        failed: { path: '$.totals.failed', label: 'Failed' },
        moved: { path: '$.totals.bytes', label: 'Moved', format: 'bytes' },
      },
    })
    const postgres = r.config.dashboard.groups.at(-1)!.tiles[1]!
    expect(postgres.icon).toBe('/icons/integrations/postgres.svg') // Portalgoo bundles that icon
  })

  it('lists the secrets to set, with their environment variables, and copies no secret values', () => {
    expect(r.secrets.map((s) => s.env)).toEqual([
      'PORTALGOO_SECRET_PLEX_TOKEN',
      'PORTALGOO_SECRET_SORTER_TOKEN',
      'PORTALGOO_SECRET_SONARR_KEY',
      'PORTALGOO_SECRET_RADARR_KEY',
      'PORTALGOO_SECRET_PROWLARR_KEY',
      'PORTALGOO_SECRET_QBIT_USER',
      'PORTALGOO_SECRET_QBIT_PASS',
      'PORTALGOO_SECRET_NZBGET_USER',
      'PORTALGOO_SECRET_NZBGET_PASS',
      'PORTALGOO_SECRET_HA_TOKEN',
      'PORTALGOO_SECRET_UNIFI_USER',
      'PORTALGOO_SECRET_UNIFI_PASS',
      'PORTALGOO_SECRET_GITEA_TOKEN',
    ])
    expect(Object.values(r.files).join('\n')).not.toMatch(/HOMEPAGE_VAR|\{\{/)
  })

  it('reports what it could not carry over', () => {
    const text = r.report.join('\n')
    expect(text).toMatch(/custom\.css and custom\.js aren't imported/)
    expect(text).toMatch(/Home Assistant's custom templates aren't imported/)
    expect(text).toMatch(/format "relativeDate" is shown as text/)
    expect(text).toMatch(/"remap" on HA VM isn't supported/)
    expect(text).toMatch(/docker.yaml: "server" became the docker integration "docker-server"/)
    expect(text).toMatch(/Copy these images .*sorter\.png/)
    expect(formatReport(r)).toMatch(/^Imported 5 groups, 16 tiles and 16 integrations\./)
  })

  it('produces a config Portalgoo loads without problems', async () => {
    expect(r.problems).toEqual([])
    const out = join(tmp(), 'imported')
    const written = await writeImport(r, out)
    expect(written.map((p) => p.slice(out.length + 1)).sort()).toEqual(['dashboard.yaml', 'integrations.yaml', 'portalgoo.yaml'])
    const loaded = await loadConfig(out, {})
    expect(loaded.ok ? [] : loaded.problems).toEqual([])
    expect(readFileSync(join(out, 'integrations.yaml'), 'utf8')).toMatch(/^# Imported from Homepage/)
  })

  it('never overwrites an existing config', async () => {
    const out = tmp()
    writeFileSync(join(out, 'portalgoo.yaml'), 'title: Mine\n')
    await expect(writeImport(r, out)).rejects.toThrow(/already exists and isn't empty/)
    expect(readFileSync(join(out, 'portalgoo.yaml'), 'utf8')).toBe('title: Mine\n')
  })
})

describe('import homepage: edge cases', () => {
  it('unknown widgets become link tiles; plain-text secrets are never copied; bookmarks become a group', async () => {
    const dir = tmp()
    writeFileSync(
      join(dir, 'services.yaml'),
      `- Things:
    - Portainer:
        href: https://portainer.example.home
        siteMonitor: https://portainer.example.home
        widget: { type: portainer, url: https://portainer.example.home, env: 1, key: hunter2 }
    - Sonarr:
        widget: { type: sonarr, url: http://192.168.1.10:8989, key: abc123plain, fields: [queued, nonsense] }
    - Status:
        widget:
          type: customapi
          url: "http://{{HOMEPAGE_VAR_STATUS_HOST}}/status"
          headers: { X-Api-Key: "{{HOMEPAGE_VAR_STATUS_KEY}}", Accept: application/json }
          mappings: [{ field: items.0.size, label: First size, format: bytes }]
`,
    )
    writeFileSync(join(dir, 'bookmarks.yaml'), `- Links:\n    - Docs:\n        - href: https://docs.example.home\n`)
    const r = await importHomepage(dir)
    const tiles = r.config.dashboard.groups[0]!.tiles
    expect(tiles[0]).toEqual({
      name: 'Portainer',
      check: { http: 'https://portainer.example.home' },
      href: 'https://portainer.example.home',
    })
    expect(r.config.integrations.find((i) => i.id === 'sonarr')).toMatchObject({ apiKey: { secret: 'sonarr_apikey' } })
    expect(Object.values(r.files).join()).not.toMatch(/abc123plain|hunter2/)
    expect(r.secrets.find((s) => s.name === 'sonarr_apikey')).toMatchObject({ wasPlainText: true })
    const status = r.config.integrations.find((i) => i.id === 'status')!
    expect(status).toMatchObject({
      url: 'http://${HOMEPAGE_VAR_STATUS_HOST}/status',
      apiKey: { secret: 'status_key' },
      apiKeyHeader: 'X-Api-Key',
      headers: { Accept: 'application/json' },
      fields: { first_size: { path: '$.items[0].size', label: 'First size', format: 'bytes' } },
    })
    expect(r.config.dashboard.groups[1]).toEqual({
      name: 'Links',
      tiles: [{ name: 'Docs', href: 'https://docs.example.home' }],
    })
    const text = r.report.join('\n')
    expect(text).toMatch(/link tiles: "Portainer" \(Things\): portainer/)
    expect(text).toMatch(/Sonarr has no field "nonsense"/)
    expect(text).toMatch(/weren't copied; set them by hand: sonarr_apikey/)
    expect(r.problems).toEqual([])
  })

  it('turns plain-text secrets in customapi headers into references, and never copies the values', async () => {
    const dir = tmp()
    writeFileSync(
      join(dir, 'services.yaml'),
      `- Things:
    - Status:
        widget:
          type: customapi
          url: http://status.example.home/api?apikey=plainquery123&view=all
          headers: { Authorization: "Bearer plainbearer456", X-Api-Key: plainsecond789, Accept: application/json }
          mappings: [{ field: count, label: Count }]
    - Jobs:
        widget:
          type: customapi
          url: http://jobs.example.home/api
          headers: { X-Auth-Token: plaintoken000 }
          mappings: [{ field: n, label: Jobs }]
`,
    )
    const r = await importHomepage(dir)
    const all = Object.values(r.files).join('\n') + JSON.stringify(r.config) + r.report.join('\n') + formatReport(r)
    for (const v of ['plainquery123', 'plainbearer456', 'plainsecond789', 'plaintoken000']) expect(all).not.toContain(v)
    const status = r.config.integrations.find((i) => i.id === 'status')!
    expect(status).toMatchObject({
      url: 'http://status.example.home/api?view=all',
      apiKey: { secret: 'status_authorization' },
      apiKeyHeader: 'Authorization',
      apiKeyPrefix: 'Bearer ',
      headers: { Accept: 'application/json' },
    })
    expect(r.config.integrations.find((i) => i.id === 'jobs')).toMatchObject({
      apiKey: { secret: 'jobs_x_auth_token' },
      apiKeyHeader: 'X-Auth-Token',
    })
    expect(r.config.integrations.find((i) => i.id === 'jobs')!.apiKeyPrefix).toBeUndefined()
    expect(r.secrets.filter((s) => s.wasPlainText).map((s) => s.name)).toEqual([
      'status_authorization',
      'status_x_api_key',
      'jobs_x_auth_token',
    ])
    const text = r.report.join('\n')
    expect(text).toMatch(
      /the Authorization header had its secret written out; it's now the secret "status_authorization"/,
    )
    expect(text).toMatch(/X-Api-Key header holds a second secret/)
    expect(text).toMatch(/carried apikey in its query string; removed/)
    expect(text).toMatch(/set them by hand: status_authorization, status_x_api_key, jobs_x_auth_token/)
    expect(r.problems).toEqual([])
  })

  it('downloads no icons: remote icons map to bundled ones or are left out and reported', async () => {
    const dir = tmp()
    writeFileSync(
      join(dir, 'services.yaml'),
      `- Things:
    - Database:
        href: https://db.example.home
        icon: https://cdn.example.com/icons/svg/postgres.svg
    - Shop:
        href: https://shop.example.home
        icon: https://cdn.example.com/icons/png/shop.png
`,
    )
    writeFileSync(join(dir, 'settings.yaml'), 'title: X\nfavicon: https://cdn.example.com/favicon.png\n')
    const r = await importHomepage(dir)
    const [db, shop] = r.config.dashboard.groups[0]!.tiles
    expect(db).toEqual({ name: 'Database', href: 'https://db.example.home', icon: '/icons/integrations/postgres.svg' })
    expect(shop).toEqual({ name: 'Shop', href: 'https://shop.example.home' })
    expect(Object.values(r.files).join()).not.toContain('cdn.example.com')
    const text = r.report.join('\n')
    expect(text).toMatch(/Icons from other sites were left out .*https:\/\/cdn.example.com\/icons\/png\/shop.png/)
    expect(text).toMatch(/the favicon is on another site/)
    expect(r.config.portalgoo.icon).toBeUndefined()
  })

  it('refuses a folder that is not a Homepage config', async () => {
    await expect(importHomepage(tmp())).rejects.toThrow(/doesn't look like a Homepage config folder/)
  })

  it('converts paths and icons', () => {
    expect(homepagePathToJsonPath('fleet.server.containers.running')).toBe('$.fleet.server.containers.running')
    expect(homepagePathToJsonPath('items.0.odd key')).toBe("$.items[0]['odd key']")
    expect(guessIcon('mdi-play-circle-outline')).toBe('circle-play')
    expect(guessIcon('mdi-database')).toBe('database')
    expect(guessIcon('sonarr.svg')).toBeUndefined()
  })
})

describe('import homepage: widgets added before the public release', async () => {
  const dir = tmp()
  writeFileSync(
    join(dir, 'services.yaml'),
    `- Lab:
    - Hypervisor:
        href: https://192.168.1.4:8006
        widget:
          type: proxmox
          url: https://192.168.1.4:8006
          username: api@pam!homepage
          password: 11111111-2222-3333-4444-555555555555
          fields: [vms, lxc, resources.cpu, resources.mem]
    - Blocker:
        widget: { type: pihole, url: http://192.168.1.5, key: app-pass, version: 6, fields: [queries, gravity] }
    - DNS:
        widget: { type: adguard, url: http://192.168.1.6, username: admin, password: pw, fields: [queries, latency] }
    - Films:
        widget: { type: emby, url: http://192.168.1.7:8096, key: emby-key }
    - Kuma:
        widget: { type: uptimekuma, url: http://192.168.1.8:3001, slug: home }
    - NAS:
        widget: { type: truenas, url: https://192.168.1.9, key: nas-key }
`,
  )
  const r = await importHomepage(dir)
  const byName = Object.fromEntries(r.config.integrations.map((i) => [i.name ?? i.type, i]))

  it('maps the options, secrets and field names', () => {
    expect(byName.Hypervisor).toMatchObject({
      type: 'proxmox',
      url: 'https://192.168.1.4:8006',
      tokenId: 'api@pam!homepage',
      tokenSecret: { secret: expect.any(String) },
      verifyTls: false,
    })
    expect(byName.Blocker).toMatchObject({ type: 'pihole', password: { secret: expect.any(String) } })
    expect(byName.DNS).toMatchObject({ type: 'adguard', username: { secret: expect.any(String) } })
    expect(byName.Kuma).toMatchObject({ type: 'uptimekuma', slug: 'home' })
    expect(byName.NAS).toMatchObject({ type: 'truenas', apiKey: { secret: expect.any(String) }, verifyTls: false })
    const tiles = r.config.dashboard.groups.flatMap((g) => g.tiles)
    const fields = (id: unknown) => tiles.find((t) => t.integration === id)?.fields
    expect(fields(byName.Hypervisor!.id)).toEqual(['vms', 'containers', 'cpu', 'ram'])
    expect(fields(byName.Blocker!.id)).toEqual(['queries', 'domains'])
    expect(fields(byName.DNS!.id)).toEqual(['queries', 'response'])
    expect(r.problems).toEqual([])
  })

  it('turns Emby into the jellyfin type', () => {
    expect(byName.Films).toMatchObject({ type: 'jellyfin', server: 'emby', apiKey: { secret: expect.any(String) } })
  })
})
