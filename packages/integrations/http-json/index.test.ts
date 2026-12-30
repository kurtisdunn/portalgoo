import { safeFetchStats } from '@portalgoo/core/integration'
import { createTestCtx } from '@portalgoo/core/testing'
import { describe, expect, it } from 'vitest'
import { fieldDefsFor } from '@portalgoo/core/integration'
import { json, routes, standardCases } from '../src/testing'
import httpJson from './index'
import build from './fixtures/build-status.json'

const options = {
  url: 'http://docs.example.home/build-status.json',
  fields: {
    pages: { path: '$.pages', label: 'Pages', format: 'integer' as const },
    projects: { path: '$.projects.length', label: 'Projects', format: 'integer' as const },
    size: { path: '$.size', label: 'Size', format: 'bytes' as const },
    paused: { path: '$.queue.paused', label: 'Paused', format: 'text' as const },
  },
}

describe('http-json', () => {
  it('picks fields out with JSONPath and converts them to the format', async () => {
    const s = await httpJson.fetchStats(
      createTestCtx(httpJson, { options, fetch: routes({ '/build-status.json': build }) }),
    )
    expect(s).toEqual({ status: 'up', fields: { pages: 48, projects: 3, size: 1_250_000, paused: 'No' } })
  })

  it('reads ISO dates as timestamps and epoch seconds as they are', async () => {
    const s = await httpJson.fetchStats(
      createTestCtx(httpJson, {
        options: {
          url: 'http://docs.example.home/status.json',
          fields: {
            built: { path: '$.built_at', label: 'Built', format: 'timestamp' as const },
            epoch: { path: '$.epoch', label: 'Epoch', format: 'timestamp' as const },
            bad: { path: '$.bad', label: 'Bad', format: 'timestamp' as const },
          },
        },
        fetch: routes({ '/status.json': { built_at: '2026-12-04T05:32:23+00:00', epoch: 1764560000, bad: 'soon' } }),
      }),
    )
    expect(s.fields).toEqual({ built: 1_796_362_343, epoch: 1_764_560_000, bad: null })
  })

  it('declares its fields from the instance', () => {
    const parsed = httpJson.options.parse({ ...options, apiKey: undefined })
    expect(fieldDefsFor(httpJson, parsed).size).toEqual({ label: 'Size', format: 'bytes' })
  })

  it('sends the secret in the chosen header, and POSTs a body', async () => {
    let seen: { auth: string | null; method: string; body: string } | undefined
    const fetch = routes({
      '/build-status.json': async (req: Request) => {
        seen = { auth: req.headers.get('x-token'), method: req.method, body: await req.text() }
        return json(build)
      },
    })
    const o = {
      ...options,
      method: 'POST' as const,
      body: '{"q":1}',
      apiKey: { secret: 'k' },
      apiKeyHeader: 'X-Token',
      apiKeyPrefix: 'Key ',
    }
    await httpJson.fetchStats(createTestCtx(httpJson, { options: o, fetch, secrets: { apiKey: 's3' } }))
    expect(seen).toEqual({ auth: 'Key s3', method: 'POST', body: '{"q":1}' })
  })

  it('shows a missing field as null and names it', async () => {
    const fetch = routes({ '/build-status.json': { pages: 3 } })
    const s = await httpJson.fetchStats(createTestCtx(httpJson, { options, fetch }))
    expect(s.fields).toEqual({ pages: 3, projects: null, size: null, paused: null })
    expect(s.detail).toBe('Not in the answer: Projects, Size, Paused')
  })

  it('refuses a path it cannot read when the config is checked', () => {
    const r = httpJson.options.safeParse({ url: 'http://x', fields: { a: { path: 'pages', label: 'A' } } })
    expect(r.success).toBe(false)
  })

  it('test says how many fields matched', async () => {
    const t = await httpJson.test(createTestCtx(httpJson, { options, fetch: routes({ '/build-status.json': build }) }))
    expect(t).toEqual({ ok: true, message: 'Got JSON; 4 of 4 fields found' })
  })

  it('is down when the URL is not there', async () => {
    const s = await safeFetchStats(httpJson, createTestCtx(httpJson, { options, fetch: routes({}) }))
    expect(s).toMatchObject({ status: 'down', detail: expect.stringMatching(/HTTP 404/) })
  })

  standardCases(httpJson, {
    options: { ...options, apiKey: { secret: 'k' } },
    authWords: /refused the API key \(HTTP 401/,
  })
})
