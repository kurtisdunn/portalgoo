import { createTestCtx, fakeIntegration } from '@portalgoo/core/testing'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { parsePath, readPath } from './jsonpath'
import { endpoint, rateFrom, shape } from './lib'

describe('lib', () => {
  it('joins paths onto a base URL with or without a base path', () => {
    expect(endpoint('http://h:1', 'api/v3/x').href).toBe('http://h:1/api/v3/x')
    expect(endpoint('http://h/sonarr/', '/api', { a: 1 }).href).toBe('http://h/sonarr/api?a=1')
  })

  it('says which part of an answer is missing or wrong', () => {
    const s = z.object({ totalRecords: z.number(), records: z.array(z.string()) })
    expect(() => shape(s, { records: [] }, 'Sonarr', 'http://h/x?apikey=1')).toThrow(
      "Sonarr answered http://h/x in a shape Portalgoo doesn't recognise (totalRecords is missing). Is this a supported version?",
    )
    expect(() => shape(s, { totalRecords: 1, records: 'no' }, 'Sonarr', 'http://h/x')).toThrow(
      /records should be a list/,
    )
  })

  it('turns counters into rates and skips restarts', () => {
    const ctx = createTestCtx(fakeIntegration)
    expect(rateFrom(ctx, 'tx', 100, 0)).toBeNull()
    expect(rateFrom(ctx, 'tx', 400, 10_000)).toBe(30)
    expect(rateFrom(ctx, 'tx', 5, 20_000)).toBeNull()
  })
})

describe('jsonpath', () => {
  const data = { queue: { items: [{ size: 5 }, { size: 9 }] }, 'odd key': 'x', name: 'abc' }
  it('reads names, indexes, quoted keys and lengths', () => {
    expect(readPath(data, '$.queue.items[0].size')).toBe(5)
    expect(readPath(data, '$.queue.items[-1].size')).toBe(9)
    expect(readPath(data, '$.queue.items.length')).toBe(2)
    expect(readPath(data, "$['odd key']")).toBe('x')
    expect(readPath(data, '$.name.length')).toBe(3)
    expect(readPath(data, '$.nope.deeper')).toBeUndefined()
    expect(readPath(data, '$')).toBe(data)
  })
  it('refuses paths it does not understand, in words', () => {
    expect(() => parsePath('queue')).toThrow(/should start with \$/)
    expect(() => parsePath('$.items[*]')).toThrow(/expected \[number\]/)
  })
})

describe('bounded', () => {
  it("doesn't wait for cleanup after a timeout, and tells cleanup the work didn't finish", async () => {
    const { bounded } = await import('./db')
    let finishedArg: boolean | undefined
    const never = new Promise<never>(() => {})
    const t0 = Date.now()
    await expect(
      bounded(
        () => never,
        30,
        new AbortController().signal,
        (f) => ((finishedArg = f), never),
      ),
    ).rejects.toThrow('timeout')
    expect(Date.now() - t0).toBeLessThan(1000)
    await new Promise((r) => setTimeout(r, 5))
    expect(finishedArg).toBe(false)
    expect(
      await bounded(
        async () => 7,
        1000,
        new AbortController().signal,
        (f) => (finishedArg = f),
      ),
    ).toBe(7)
    expect(finishedArg).toBe(true)
  })
})
