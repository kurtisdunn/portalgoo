import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { z } from 'zod'
import {
  createMemoryCache,
  createRegistry,
  createSafeFetch,
  defineIntegration,
  displayUrl,
  FetchError,
  jsonFetcher,
  safeFetchStats,
  safeTest,
  secretOption,
} from '../src/integration'
import { FAKE_FIELDS, createTestCtx, fakeIntegration } from '../src/testing'

let server: Server
let base: string // http://127.0.0.1:<port>
let other: string // http://localhost:<port>: same server, different hostname

beforeAll(async () => {
  server = createServer((req, res) => {
    const u = new URL(req.url!, 'http://x')
    const port = (server.address() as AddressInfo).port
    switch (u.pathname.startsWith('/slow') ? '/slow' : u.pathname) {
      case '/json':
        res.setHeader('content-type', 'application/json')
        return res.end(JSON.stringify({ hello: 'world', key: req.headers['x-api-key'] ?? null }))
      case '/stats':
        if (req.headers['x-api-key'] !== 'k') return ((res.statusCode = 401), res.end('no'))
        return res.end(JSON.stringify({ version: '9.9', fields: { wanted: 1, queued: 2 } }))
      case '/same-host-redirect':
        return res.writeHead(302, { location: '/json' }).end()
      case '/other-host-redirect':
        return res.writeHead(302, { location: `http://localhost:${port}/json` }).end()
      case '/loop':
        return res.writeHead(302, { location: '/loop' }).end()
      case '/big':
        res.write('x'.repeat(1500))
        return res.end('x'.repeat(1500))
      case '/big-declared':
        return res.writeHead(200, { 'content-length': '5000' }).end('x'.repeat(5000))
      case '/slow':
        return void setTimeout(() => res.end('late'), 500)
      case '/500':
        return ((res.statusCode = 500), res.end('boom'))
      case '/not-json':
        return res.end('<html>')
      default:
        return ((res.statusCode = 404), res.end())
    }
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as AddressInfo).port
  base = `http://127.0.0.1:${port}`
  other = `http://localhost:${port}`
})
afterAll(() => new Promise<void>((r) => server.close(() => r())))

describe('safe fetch', () => {
  const f = createSafeFetch({ timeoutMs: 300, maxBytes: 2000 })

  it('fetches and parses', async () => {
    const r = await f(`${base}/json`)
    expect(r.ok).toBe(true)
    expect(r.json()).toEqual({ hello: 'world', key: null })
  })
  it('follows redirects on the same host', async () => {
    const r = await f(`${base}/same-host-redirect`)
    expect(r.url).toBe(`${base}/json`)
    expect(r.json<{ hello: string }>().hello).toBe('world')
  })
  it('refuses redirects to another host', async () => {
    await expect(f(`${base}/other-host-redirect`)).rejects.toMatchObject({
      kind: 'redirect',
      message: expect.stringContaining('redirected to another host (localhost)'),
    })
  })
  it('stops redirect loops', async () => {
    await expect(f(`${base}/loop`)).rejects.toMatchObject({
      kind: 'redirect',
      message: expect.stringContaining('Too many'),
    })
  })
  it('times out with a plain message', async () => {
    await expect(f(`${base}/slow`)).rejects.toMatchObject({
      kind: 'timeout',
      message: `No answer from ${base}/slow after 0.3 s`,
    })
  })
  it('limits the size while reading and by content-length', async () => {
    await expect(f(`${base}/big`)).rejects.toMatchObject({ kind: 'too-large' })
    await expect(f(`${base}/big-declared`)).rejects.toMatchObject({ kind: 'too-large' })
  })
  it('returns non-2xx answers; fetchJson throws on them', async () => {
    expect((await f(`${base}/500`)).status).toBe(500)
    await expect(jsonFetcher(f)(`${base}/500`)).rejects.toMatchObject({ kind: 'http', status: 500 })
    await expect(jsonFetcher(f)(`${base}/not-json`)).rejects.toMatchObject({ kind: 'parse' })
  })
  it('reports unreachable hosts', async () => {
    const e = await f('http://127.0.0.1:1/').catch((x) => x)
    expect(e).toBeInstanceOf(FetchError)
    expect(e.kind).toBe('network')
  })
  it('honours a caller abort', async () => {
    const ac = new AbortController()
    const p = createSafeFetch({ signal: ac.signal })(`${base}/slow`)
    ac.abort()
    await expect(p).rejects.toMatchObject({ kind: 'aborted' })
  })
  it('keeps credentials and queries out of messages', () => {
    expect(displayUrl('http://user:pw@example.home:8989/api/v3?apikey=s')).toBe('http://example.home:8989/api/v3')
    expect(other).toContain('localhost')
  })
})

describe('defineIntegration', () => {
  const base = {
    type: 'thing',
    name: 'Thing',
    icon: 'box',
    category: 'other' as const,
    options: z.object({ url: z.string(), apiKey: secretOption() }),
    secrets: ['apiKey'] as const,
    fields: { a: { label: 'A', format: 'integer' as const } },
    defaultFields: ['a'] as const,
    test: async () => ({ ok: true as const, message: 'ok' }),
    fetchStats: async () => ({ status: 'up' as const, fields: { a: 1 } }),
  }
  it('accepts a valid definition', () => {
    expect(defineIntegration(base).type).toBe('thing')
  })
  it('rejects bad definitions', () => {
    expect(() => defineIntegration({ ...base, type: 'Bad Type' })).toThrow(/lower-case/)
    expect(() =>
      defineIntegration({
        ...base,
        fields: { a: base.fields.a, b: base.fields.a, c: base.fields.a, d: base.fields.a, e: base.fields.a },
        defaultFields: ['a', 'b', 'c', 'd', 'e'],
      }),
    ).toThrow(/more than four/)
    expect(() => defineIntegration({ ...base, history: { nope: { aggregate: 'avg' } } })).toThrow(/isn't a field/)
    expect(() => defineIntegration({ ...base, options: z.object({ id: z.string(), apiKey: secretOption() }) })).toThrow(
      /reserved/,
    )
  })
})

describe('registry', () => {
  const reg = createRegistry([fakeIntegration])

  it('looks types up', () => {
    expect(reg.get('fake')?.name).toBe('Fake')
    expect(reg.has('nope')).toBe(false)
    expect(() => reg.require('nope')).toThrow(/Unknown integration type "nope"/)
    expect(() => reg.register(fakeIntegration)).toThrow(/defined twice/)
    expect(reg.list().map((d) => d.type)).toEqual(['fake'])
  })
  it('parses an instance into options, secret names and history', () => {
    const r = reg.parseInstance({
      id: 'f1',
      type: 'fake',
      host: 'box',
      apiKey: { secret: 'fake_key' },
      history: ['queued'],
    })
    expect(r).toMatchObject({
      ok: true,
      id: 'f1',
      host: 'box',
      name: 'Fake',
      history: ['queued'],
      secretNames: { apiKey: 'fake_key' },
      options: { mode: 'up', apiKey: { secret: 'fake_key' } },
    })
    const all = reg.parseInstance({ id: 'f2', type: 'fake', name: 'Mine', apiKey: { secret: 'k' } })
    expect(all).toMatchObject({ ok: true, name: 'Mine', history: ['queued', 'download', 'disk_by_folder'] })
  })
  it('reports problems in plain words', () => {
    expect(reg.parseInstance({ id: 'x', type: 'nope' })).toEqual({
      ok: false,
      id: 'x',
      problems: ['Unknown integration type "nope"'],
    })
    const r = reg.parseInstance({ id: 'x', type: 'fake', apiKey: 'plain-text', history: ['bogus'] })
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.problems.some((p) => p.startsWith('apiKey:'))).toBe(true)
      expect(r.problems.some((p) => p.includes('"bogus" isn\'t kept by Fake'))).toBe(true)
    }
  })
  it('gives JSON Schema for the settings form', () => {
    const s = reg.optionsJsonSchema('fake') as { properties: Record<string, unknown> }
    expect(Object.keys(s.properties)).toEqual(['url', 'apiKey', 'mode', 'slowMs'])
  })
})

describe('fake integration and Ctx', () => {
  it('returns fixed numbers with no url', async () => {
    const ctx = createTestCtx(fakeIntegration)
    const stats = await fakeIntegration.fetchStats(ctx)
    expect(stats.status).toBe('up')
    expect(stats.fields.series).toBe(FAKE_FIELDS.series)
    expect(await fakeIntegration.test(ctx)).toEqual({
      ok: true,
      message: 'Connected to Fake 4.0.12',
      version: '4.0.12',
    })
  })
  it('calls the network through ctx.fetch with the resolved secret', async () => {
    const ctx = createTestCtx(fakeIntegration, { options: { url: base }, secrets: { apiKey: 'k' } })
    expect((await fakeIntegration.fetchStats(ctx)).fields).toEqual({ wanted: 1, queued: 2 })
    expect(await safeTest(fakeIntegration, ctx)).toMatchObject({ ok: true, version: '9.9' })
    const bad = createTestCtx(fakeIntegration, { options: { url: base }, secrets: { apiKey: 'wrong' } })
    expect(await safeTest(fakeIntegration, bad)).toEqual({ ok: false, message: `HTTP 401 from ${base}/stats` })
  })
  it('turns throws and timeouts into a down status with the reason', async () => {
    const thrown = await safeFetchStats(fakeIntegration, createTestCtx(fakeIntegration, { options: { mode: 'throw' } }))
    expect(thrown).toEqual({ status: 'down', fields: {}, detail: 'Fake was told to throw' })
    const ctx = createTestCtx(fakeIntegration, { options: { url: `${base}/slow/` }, timeoutMs: 100 })
    const r = await safeFetchStats(fakeIntegration, ctx)
    expect(r.status).toBe('down')
    expect(r.detail).toMatch(/^No answer from .* after 0.1 s$/)
  })
  it('reports degraded and down modes', async () => {
    const d = await fakeIntegration.fetchStats(createTestCtx(fakeIntegration, { options: { mode: 'degraded' } }))
    expect(d).toMatchObject({ status: 'degraded', detail: '2 indexers failing' })
  })
})

describe('instance cache', () => {
  it('expires entries and shares in-flight work', async () => {
    let t = 0
    const cache = createMemoryCache(() => t)
    cache.set('a', 1, 100)
    expect(cache.get('a')).toBe(1)
    t = 100
    expect(cache.get('a')).toBeUndefined()

    let calls = 0
    const work = () => new Promise<number>((r) => setTimeout(() => r(++calls), 10))
    const [x, y] = await Promise.all([cache.getOrSet('b', 50, work), cache.getOrSet('b', 50, work)])
    expect([x, y, calls]).toEqual([1, 1, 1])
    expect(await cache.getOrSet('b', 50, work)).toBe(1)
    t = 200
    expect(await cache.getOrSet('b', 50, work)).toBe(2)
  })
  it('does not cache failures', async () => {
    const cache = createMemoryCache()
    await expect(cache.getOrSet('x', 1000, () => Promise.reject(new Error('no')))).rejects.toThrow('no')
    expect(await cache.getOrSet('x', 1000, async () => 5)).toBe(5)
  })
})

describe('per-instance fields and optional secrets', () => {
  it('adds fieldsFor to the static fields, and survives a throwing fieldsFor', async () => {
    const { fieldDefsFor } = await import('../src/integration')
    const def = defineIntegration({
      ...fakeIntegration,
      type: 'per-instance',
      fieldsFor: (o) => ({ [`x_${o.mode}`]: { label: 'X', format: 'integer' } }),
    })
    expect(Object.keys(fieldDefsFor(def, { mode: 'up' }))).toContain('x_up')
    const bad = {
      ...def,
      fieldsFor: () => {
        throw new Error('no')
      },
    }
    expect(fieldDefsFor(bad, {})).toBe(def.fields)
  })
  it('lets tests leave an optional secret unset', () => {
    const def = defineIntegration({
      type: 'opt-secret',
      name: 'Opt',
      icon: 'box',
      category: 'other',
      options: z.object({ apiKey: secretOption().optional() }),
      secrets: ['apiKey'],
      fields: { a: { label: 'A', format: 'integer' } },
      defaultFields: ['a'],
      test: async () => ({ ok: true, message: 'ok' }),
      fetchStats: async () => ({ status: 'up', fields: { a: 1 } }),
    })
    const ctx = createTestCtx(def, { secrets: { apiKey: undefined } })
    expect(ctx.secrets.apiKey).toBeUndefined()
    expect(ctx.options.apiKey).toBeUndefined()
    expect(createTestCtx(def).secrets.apiKey).toBe('test-apiKey')
  })
})
