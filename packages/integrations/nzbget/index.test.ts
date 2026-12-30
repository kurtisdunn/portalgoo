import { createTestCtx } from '@portalgoo/core/testing'
import { describe, expect, it } from 'vitest'
import { json, routes, standardCases } from '../src/testing'
import nzbget from './index'
import status from './fixtures/status.json'
import version from './fixtures/version.json'

const options = { url: 'http://nzbget.example.home:6789', username: { secret: 'u' }, password: { secret: 'p' } }
const secrets = { username: 'nzbget', password: 'tegbzn6789' }

function server() {
  const seen: { auth: string | null; method: string }[] = []
  const fetch = routes({
    'POST /jsonrpc': async (req: Request) => {
      const body = (await req.json()) as { method: string }
      seen.push({ auth: req.headers.get('authorization'), method: body.method })
      return json(
        body.method === 'version'
          ? version
          : body.method === 'status'
            ? status
            : { error: { message: 'Invalid procedure' } },
      )
    },
  })
  return { fetch, seen }
}

describe('nzbget', () => {
  it('reads the rate and exact sizes from status', async () => {
    const { fetch, seen } = server()
    const s = await nzbget.fetchStats(createTestCtx(nzbget, { options, secrets, fetch }))
    expect(s).toEqual({
      status: 'up',
      fields: {
        rate: 5_242_880,
        remaining: 5_000_000_000,
        downloaded: 10_000_000_000,
        paused: 'No',
        free_space: 1_829_937_055_744,
      },
    })
    expect(seen[0]).toEqual({ auth: `Basic ${Buffer.from('nzbget:tegbzn6789').toString('base64')}`, method: 'status' })
  })

  it('tests and reports the version', async () => {
    const { fetch } = server()
    expect(await nzbget.test(createTestCtx(nzbget, { options, secrets, fetch }))).toEqual({
      ok: true,
      message: 'Connected to NZBGet 24.3',
      version: '24.3',
    })
  })

  it('passes on a JSON-RPC error in words', async () => {
    const fetch = routes({
      'POST /jsonrpc': { version: '1.1', error: { name: 'JsonRpcError', code: 1, message: 'Access denied' } },
    })
    await expect(nzbget.fetchStats(createTestCtx(nzbget, { options, secrets, fetch }))).rejects.toThrow(
      'NZBGet answered status with an error: Access denied',
    )
  })

  standardCases(nzbget, { options, secrets, authWords: /NZBGet refused the username or password \(HTTP 401/ })
})
