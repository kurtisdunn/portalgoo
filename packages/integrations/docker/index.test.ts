import { createTestCtx } from '@portalgoo/core/testing'
import { createServer, type Server } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { routes, standardCases } from '../src/testing'
import docker from './index'
import containers from './fixtures/containers.json'
import version from './fixtures/version.json'

const options = { url: 'http://docker.example.home:2375' }

describe('docker', () => {
  it('counts containers by state and names the ones needing a look', async () => {
    const fetch = routes({ '/containers/json': containers })
    const s = await docker.fetchStats(createTestCtx(docker, { options, fetch }))
    expect(s).toEqual({
      status: 'degraded',
      fields: { running: 3, stopped: 2, total: 6, unhealthy: 2 },
      detail: 'Needs a look: sonarr, flaky',
    })
  })

  it('asks for stopped containers too', async () => {
    let all: string | null = null
    const fetch = routes({
      '/containers/json': (req: Request) => ((all = new URL(req.url).searchParams.get('all')), Response.json([])),
    })
    expect((await docker.fetchStats(createTestCtx(docker, { options, fetch }))).status).toBe('up')
    expect(all).toBe('true')
  })

  it('refuses an address that is neither http nor a unix socket', () => {
    expect(docker.options.safeParse({ url: 'tcp://x:2375' }).success).toBe(false)
  })

  describe('over a unix socket', () => {
    let server: Server
    let dir: string
    beforeAll(async () => {
      dir = mkdtempSync(join(tmpdir(), 'portalgoo-docker-'))
      server = createServer((req, res) => {
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify(req.url === '/version' ? version : containers))
      })
      await new Promise<void>((r) => server.listen(join(dir, 'docker.sock'), r))
    })
    afterAll(async () => {
      await new Promise<void>((r) => server.close(() => r()))
      rmSync(dir, { recursive: true, force: true })
    })

    it('tests and reads through the socket', async () => {
      const ctx = createTestCtx(docker, { options: { url: `unix://${join(dir, 'docker.sock')}` } })
      expect(await docker.test(ctx)).toEqual({
        ok: true,
        message: 'Connected to Docker Engine 28.5.1',
        version: '28.5.1',
      })
      expect((await docker.fetchStats(ctx)).fields.total).toBe(6)
    })
  })

  standardCases(docker, { options, authWords: /HTTP 401 from http:\/\/docker.example.home:2375/ })
})
