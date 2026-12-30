import { createServer, type Server } from 'node:net'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { parseHostPort, runCheck } from './checks'
import { always, hang, routes, status } from './testing'

let server: Server
let port = 0
beforeAll(async () => {
  server = createServer((s) => s.end())
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  port = (server.address() as AddressInfo).port
})
afterAll(() => new Promise<void>((r) => server.close(() => r())))

describe('http check', () => {
  it('is up below 400 and for login pages, down otherwise', async () => {
    const fetch = routes({ '/ok': status(200), '/login': status(401), '/gone': status(404), '/err': status(503) })
    const at = (p: string) => runCheck({ http: `https://docs.example.home${p}?token=x` }, { fetch })
    expect(await runCheck({ http: 'https://docs.example.home/ok' }, { fetch })).toEqual({ status: 'up' })
    expect(await at('/login')).toEqual({ status: 'up' })
    expect(await at('/gone')).toEqual({ status: 'down', detail: 'HTTP 404 from https://docs.example.home/gone' })
    expect(await at('/err')).toEqual({ status: 'down', detail: 'HTTP 503 from https://docs.example.home/err' })
  })

  it('judges a big error page by its status, and an SSO redirect to another host as up', async () => {
    const big = async () => new Response('x'.repeat(100_000), { status: 500 })
    expect(await runCheck({ http: 'https://app.example.home' }, { fetch: big })).toEqual({
      status: 'down',
      detail: 'HTTP 500 from https://app.example.home',
    })
    const sso = async () =>
      new Response(null, { status: 302, headers: { location: 'https://auth.example.home/?rd=x' } })
    expect(await runCheck({ http: 'https://docs.example.home' }, { fetch: sso })).toEqual({ status: 'up' })
  })

  it('times out in words', async () => {
    const r = await runCheck({ http: 'http://slow.example.home' }, { fetch: always(hang), timeoutMs: 50 })
    expect(r).toEqual({ status: 'down', detail: 'No answer from http://slow.example.home after 0.1 s' })
  })
})

describe('tcp check', () => {
  it('is up when the port accepts', async () => {
    expect(await runCheck({ tcp: `127.0.0.1:${port}` })).toEqual({ status: 'up' })
  })
  it('says when the port refuses', async () => {
    const closed = createServer()
    await new Promise<void>((r) => closed.listen(0, '127.0.0.1', r))
    const p = (closed.address() as AddressInfo).port
    await new Promise<void>((r) => closed.close(() => r()))
    expect(await runCheck({ tcp: `127.0.0.1:${p}` })).toEqual({
      status: 'down',
      detail: `127.0.0.1:${p} refused the connection`,
    })
  })
  it('reads host:port, including IPv6', () => {
    expect(parseHostPort('[::1]:22')).toEqual({ host: '::1', port: 22 })
    expect(() => parseHostPort('nas.example.home')).toThrow(/isn't host:port/)
  })
  it('turns a bad target into a down with words', async () => {
    expect(await runCheck({ tcp: 'nope' })).toEqual({
      status: 'down',
      detail: '"nope" isn\'t host:port, like nas.example.home:22',
    })
  })
})

describe('ping check', () => {
  it('maps the exit code', async () => {
    expect(await runCheck({ ping: '192.168.1.1' }, { runPing: async () => 0 })).toEqual({ status: 'up' })
    expect(await runCheck({ ping: '192.168.1.1' }, { runPing: async () => 2 })).toEqual({
      status: 'down',
      detail: 'No ping reply from 192.168.1.1 within 5 s',
    })
  })
  it('says when ping is missing, and refuses option-like hosts', async () => {
    const missing = await runCheck(
      { ping: 'router' },
      { runPing: async () => Promise.reject(new Error('spawn ping ENOENT')) },
    )
    expect(missing).toEqual({ status: 'unknown', detail: "Couldn't run ping (spawn ping ENOENT). Is ping installed?" })
    expect((await runCheck({ ping: '-f' }, { runPing: async () => 0 })).status).toBe('unknown')
    expect((await runCheck({ ping: 'a; rm' }, { runPing: async () => 0 })).status).toBe('unknown')
  })
  it('runs the system ping against localhost', async () => {
    expect(await runCheck({ ping: '127.0.0.1' }, { timeoutMs: 2000 })).toEqual({ status: 'up' })
  })
})
