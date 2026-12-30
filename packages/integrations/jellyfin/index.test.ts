import { panelOf } from '@portalgoo/core/panel'
import { createTestCtx } from '@portalgoo/core/testing'
import { describe, expect, it } from 'vitest'
import { json, routes, standardCases } from '../src/testing'
import jellyfin from './index'
import counts from './fixtures/items-counts.json'
import sessions from './fixtures/sessions.json'
import info from './fixtures/system-info.json'

const options = { url: 'http://jellyfin.example.home:8096', server: 'jellyfin' as const }
const secrets = { apiKey: 'abc123' }

describe('jellyfin', () => {
  it('counts sessions playing now and those transcoding', async () => {
    const auth: string[] = []
    const fetch = routes({
      '/Sessions': (req: Request) => (auth.push(req.headers.get('authorization')!), json(sessions)),
      '/Items/Counts': counts,
    })
    const s = await jellyfin.fetchStats(createTestCtx(jellyfin, { options, secrets, fetch }))
    expect(s.fields).toEqual({ streams: 2, transcodes: 1, movies: 812, series: 143, episodes: 6120, songs: 9820 })
    expect(auth).toEqual(['MediaBrowser Token="abc123"'])
    const table = panelOf(s.data)!.sections[0]!
    expect(table.kind === 'table' && table.rows.map((r) => r.cells)).toEqual([
      ['alex', 'Example Show: The Pilot', 'Firefox', 'Direct'],
      ['sam', 'An Example Film', 'Living room TV', 'Transcoding'],
    ])
  })

  it('talks to Emby under /emby with its own header', async () => {
    const seen: string[] = []
    const fetch = routes({
      '/emby/Sessions': (req: Request) => (seen.push(req.headers.get('x-emby-token')!), json([])),
      '/emby/Items/Counts': counts,
      '/emby/System/Info': { ...info, Version: '4.9.1.80' },
    })
    const ctx = createTestCtx(jellyfin, { options: { ...options, server: 'emby' }, secrets, fetch })
    expect((await jellyfin.fetchStats(ctx)).fields.streams).toBe(0)
    expect(seen).toEqual(['abc123'])
    expect(await jellyfin.test(ctx)).toMatchObject({ ok: true, message: 'Connected to Emby 4.9.1.80' })
  })

  it('reports the version', async () => {
    const fetch = routes({ '/System/Info': info })
    expect(await jellyfin.test(createTestCtx(jellyfin, { options, secrets, fetch }))).toEqual({
      ok: true,
      message: 'Connected to Jellyfin 10.11.4',
      version: '10.11.4',
    })
  })

  standardCases(jellyfin, { options, secrets, authWords: /Jellyfin refused the API key \(HTTP 401/ })
})
