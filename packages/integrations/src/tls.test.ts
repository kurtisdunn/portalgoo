import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:https'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createSafeFetch } from '@portalgoo/core/integration'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { tlsInit } from './lib'

// A real server and the real fetch: the injected fetch the other tests use never reaches undici.
describe('an app with a self-signed certificate', () => {
  let server: Server
  let url: string
  beforeAll(async () => {
    const dir = mkdtempSync(join(tmpdir(), 'portalgoo-tls-'))
    const [key, cert] = [join(dir, 'key.pem'), join(dir, 'cert.pem')]
    try {
      execFileSync(
        'openssl',
        ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=localhost'].concat([
          '-keyout',
          key,
          '-out',
          cert,
        ]),
        { stdio: 'ignore' },
      )
      server = createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => {
        let body = ''
        req.on('data', (c) => (body += c))
        req.on('end', () => res.end(`${req.method} ${body}`))
      })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    url = `https://127.0.0.1:${(server.address() as AddressInfo).port}/`
  })
  afterAll(async () => {
    server.closeAllConnections()
    await new Promise<void>((r) => server.close(() => r()))
  })

  it('is refused while certificates are checked', async () => {
    await expect(createSafeFetch()(url, tlsInit(true))).rejects.toThrow(/DEPTH_ZERO_SELF_SIGNED_CERT/)
  })

  it('answers once verifyTls is off', async () => {
    const res = await createSafeFetch()(url, { ...tlsInit(false), method: 'POST', body: 'hello' })
    expect(res.status).toBe(200)
    expect(await res.text()).toBe('POST hello')
  })
})
