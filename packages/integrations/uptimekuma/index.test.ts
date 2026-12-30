import { panelOf } from '@portalgoo/core/panel'
import { createTestCtx } from '@portalgoo/core/testing'
import { describe, expect, it } from 'vitest'
import { routes, standardCases, status } from '../src/testing'
import kuma from './index'
import heartbeat from './fixtures/heartbeat.json'
import page from './fixtures/status-page.json'

const options = { url: 'http://kuma.example.home:3001', slug: 'home' }

describe('uptimekuma', () => {
  it('counts each monitor once by its latest heartbeat and names the ones down', async () => {
    const fetch = routes({ '/api/status-page/home': page, '/api/status-page/heartbeat/home': heartbeat })
    const s = await kuma.fetchStats(createTestCtx(kuma, { options, fetch }))
    expect(s.status).toBe('degraded')
    expect(s.detail).toBe('1 down: NAS')
    expect(s.fields).toEqual({
      up: 2,
      down: 1,
      pending: 1, // no heartbeat yet
      maintenance: 1,
      response: 62, // (3 + 121) / 2, up monitors only
      uptime: ((1 + 0.95 + 0.9986 + 0.9) / 4) * 100,
    })
    const t = panelOf(s.data)!.sections[0]!
    expect(t.kind === 'table' && t.rows.map((r) => r.cells[0])).toEqual([
      'NAS',
      'Nextcloud',
      'Router',
      'Backup server',
      'Printer',
    ])
  })

  it('says when the slug is wrong', async () => {
    const fetch = routes({})
    await expect(kuma.fetchStats(createTestCtx(kuma, { options, fetch }))).rejects.toThrow(/no status page "home"/)
  })

  it('tests by reading the page', async () => {
    const fetch = routes({ '/api/status-page/home': page })
    expect(await kuma.test(createTestCtx(kuma, { options, fetch }))).toEqual({
      ok: true,
      message: 'Connected to Uptime Kuma: "Home services" has 5 monitors',
    })
  })

  standardCases(kuma, { options, authWords: /HTTP 401.*behind a login/, unauthorized: () => status(401) })
})
