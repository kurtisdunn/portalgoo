import { gzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { bearerToken, readAgentBody } from '../src/lib/server/agent-body'

const post = (body: BodyInit, headers: Record<string, string> = {}) =>
  new Request('http://localhost/api/agent/v1/ingest', { method: 'POST', body, headers })

describe('agent request bodies', () => {
  it('reads plain and gzip JSON', async () => {
    expect(await readAgentBody(post('{"a":1}'))).toEqual({ ok: true, value: { a: 1 } })
    const gz = gzipSync(Buffer.from('{"b":2}'))
    expect(await readAgentBody(post(gz, { 'content-encoding': 'gzip' }))).toEqual({ ok: true, value: { b: 2 } })
  })

  it('stops at the limit after decompression', async () => {
    const big = gzipSync(Buffer.from(JSON.stringify({ x: 'a'.repeat(2_000_000) })))
    expect(big.length).toBeLessThan(10_000)
    const r = await readAgentBody(post(big, { 'content-encoding': 'gzip' }))
    expect(r).toMatchObject({ ok: false, status: 413 })
    expect(await readAgentBody(post('x', { 'content-length': '2000000' }))).toMatchObject({ ok: false, status: 413 })
  })

  it('refuses bad gzip, bad JSON and other encodings', async () => {
    expect(await readAgentBody(post('nope', { 'content-encoding': 'gzip' }))).toMatchObject({ status: 400 })
    expect(await readAgentBody(post('{'))).toMatchObject({ status: 400 })
    expect(await readAgentBody(post('{}', { 'content-encoding': 'br' }))).toMatchObject({ status: 415 })
  })

  it('reads bearer tokens', () => {
    expect(bearerToken('Bearer hgr_ag_abc')).toBe('hgr_ag_abc')
    expect(bearerToken('bearer  x ')).toBe('x')
    expect(bearerToken('Basic x')).toBeNull()
    expect(bearerToken(null)).toBeNull()
  })
})
