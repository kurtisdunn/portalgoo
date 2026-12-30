import { createTestCtx } from '@portalgoo/core/testing'
import { describe, expect, it } from 'vitest'
import { json, routes, standardCases } from '../src/testing'
import plex from './index'
import identity from './fixtures/identity.json'
import s1 from './fixtures/section-1-all.json'
import s2 from './fixtures/section-2-all.json'
import s3 from './fixtures/section-3-all.json'
import s4 from './fixtures/section-4-all.json'
import sections from './fixtures/sections.json'
import sessions from './fixtures/sessions.json'

const options = { url: 'http://plex.example.home:32400' }
let albumType: string | null = null
const ok = () =>
  routes({
    '/identity': identity,
    '/library/sections': sections,
    '/library/sections/1/all': s1,
    '/library/sections/2/all': s2,
    '/library/sections/3/all': (req: Request) => ((albumType = new URL(req.url).searchParams.get('type')), json(s3)),
    '/library/sections/4/all': s4,
    '/status/sessions': sessions,
  })

describe('plex', () => {
  it('reads streams, transcodes, bandwidth and library counts', async () => {
    const s = await plex.fetchStats(createTestCtx(plex, { options, fetch: ok() }))
    expect(s).toEqual({
      status: 'up',
      fields: { streams: 2, transcodes: 1, bandwidth: 22_411_000, movies: 869, tv: 143, albums: 420 },
    })
    expect(albumType).toBe('9')
  })

  it('sends the token and checks it in test', async () => {
    let token: string | null = null
    const fetch = routes({
      '/identity': identity,
      '/library/sections': (req: Request) => ((token = req.headers.get('x-plex-token')), json(sections)),
    })
    const t = await plex.test(createTestCtx(plex, { options, fetch, secrets: { token: 'tok' } }))
    expect(t).toEqual({
      ok: true,
      message: 'Connected to Plex 1.41.3.9314-a0bfb8370',
      version: '1.41.3.9314-a0bfb8370',
    })
    expect(token).toBe('tok')
  })

  it('counts an empty server as zeros', async () => {
    const fetch = routes({
      '/library/sections': { MediaContainer: { size: 0 } },
      '/status/sessions': { MediaContainer: { size: 0 } },
    })
    const s = await plex.fetchStats(createTestCtx(plex, { options, fetch }))
    expect(s.fields).toEqual({ streams: 0, transcodes: 0, bandwidth: 0, movies: 0, tv: 0, albums: 0 })
  })

  standardCases(plex, { options, authWords: /Plex refused the token \(HTTP 401/ })
})
