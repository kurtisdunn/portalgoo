import { panelOf } from '@portalgoo/core/panel'
import { createTestCtx } from '@portalgoo/core/testing'
import { describe, expect, it } from 'vitest'
import { routes, standardCases } from '../src/testing'
import proxmox from './index'
import resources from './fixtures/cluster-resources.json'
import version from './fixtures/version.json'

const options = { url: 'https://pve.example.home:8006', tokenId: 'portalgoo@pve!dashboard', verifyTls: true }
const secrets = { tokenSecret: '11111111-2222-3333-4444-555555555555' }

describe('proxmox', () => {
  it('counts nodes and running guests, and weighs CPU by cores', async () => {
    const auth: string[] = []
    const fetch = routes({
      '/api2/json/cluster/resources': (req: Request) => {
        auth.push(req.headers.get('authorization') ?? '')
        return Response.json(resources)
      },
    })
    const s = await proxmox.fetchStats(createTestCtx(proxmox, { options, secrets, fetch }))
    expect(s.status).toBe('degraded')
    expect(s.detail).toBe('Node offline: pve3')
    expect(s.fields).toEqual({
      nodes: '2/3',
      vms: 1,
      containers: 2,
      cpu: 20, // (0.12 * 8 + 0.36 * 4) / 12 cores
      ram: (17179869184 / 51539607552) * 100,
      storage: (430000000000 / 1150000000000) * 100, // the shared NAS counted once
      guests_stopped: 1, // the template isn't a guest
    })
    expect(auth).toEqual(['PVEAPIToken=portalgoo@pve!dashboard=11111111-2222-3333-4444-555555555555'])
    const panel = panelOf(s.data)!
    const guests = panel.sections.find((x) => x.title === 'Guests')
    expect(guests?.kind === 'table' && guests.rows.map((r) => r.cells[0])).toEqual([
      'homeassistant',
      'jellyfin',
      'pihole',
      'win11',
    ])
  })

  it('is up when every node is online', async () => {
    const fetch = routes({
      '/api2/json/cluster/resources': { data: resources.data.filter((r) => r.node !== 'pve3') },
    })
    const s = await proxmox.fetchStats(createTestCtx(proxmox, { options, secrets, fetch }))
    expect(s).toMatchObject({ status: 'up', fields: { nodes: '2/2' } })
  })

  it('tests the token against the version endpoint', async () => {
    const fetch = routes({ '/api2/json/version': version })
    expect(await proxmox.test(createTestCtx(proxmox, { options, secrets, fetch }))).toEqual({
      ok: true,
      message: 'Connected to Proxmox VE 9.1.2',
      version: '9.1.2',
    })
  })

  standardCases(proxmox, { options, secrets, authWords: /Proxmox refused the token \(HTTP 401/ })
})
