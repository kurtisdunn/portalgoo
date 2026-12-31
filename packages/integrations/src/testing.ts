/**
 * Test helpers for integrations: a fetch that answers from a route table of fixtures, and the standard cases every
 * integration must pass (timeout, 401, malformed answer).
 */
import { safeFetchStats, safeTest, type AnyIntegration } from '@portalgoo/core/integration'
import { createTestCtx } from '@portalgoo/core/testing'
import { expect, it } from 'vitest'

export type Handler = (req: Request) => Response | Promise<Response>
/** A route's answer: a handler, a Response, or a JSON body. */
export type Answer = Handler | Response | unknown

export const json = (body: unknown, init: ResponseInit = {}) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status: 200,
    ...init,
    headers: { 'content-type': 'application/json', ...(init.headers as Record<string, string>) },
  })

export const status = (code: number, body = '') => new Response(body, { status: code })

/** Never answers; rejects when the request is aborted (the safe fetch's timeout). */
export const hang: Handler = (req) =>
  new Promise((_, reject) => {
    waiting.add(req)
    req.signal.addEventListener(
      'abort',
      () => {
        waiting.delete(req)
        reject(req.signal.reason)
      },
      { once: true },
    )
  })
/** Requests that hang. Node lets go of a Request nothing else holds, and then its signal never aborts. */
const waiting = new Set<Request>()

/**
 * A fetch answering from a table keyed by path ("/api/v3/queue/status") or method and path ("POST /api/auth/login").
 * Query strings are ignored for matching. Unknown routes answer 404. `calls` records every request's method and path.
 */
export function routes(table: Record<string, Answer>): typeof fetch & { calls: string[] } {
  const calls: string[] = []
  const f = async (input: string | URL | Request, init?: RequestInit) => {
    const req = new Request(input, init)
    const path = new URL(req.url).pathname
    calls.push(`${req.method} ${path}`)
    const a = table[`${req.method} ${path}`] ?? table[path]
    if (a === undefined) return status(404, 'not found')
    if (typeof a === 'function') return (a as Handler)(req)
    if (a instanceof Response) return a.clone()
    return json(a)
  }
  return Object.assign(f as typeof fetch, { calls })
}

/** A fetch that gives every request the same answer. */
export const always = (answer: Handler) => routes(new Proxy({}, { get: () => answer }) as Record<string, Answer>)

export interface StandardCaseInput {
  options: Record<string, unknown>
  secrets?: Record<string, string>
  /** Words the 401 message must contain: /API key/. */
  authWords: RegExp
  /** Override for apps where a bad login isn't a plain 401 on every route (qBittorrent answers "Fails."). */
  unauthorized?: Handler
}

/** The cases every integration passes: a timeout, a 401 and a malformed answer, each a plain-words Down. */
export function standardCases(def: AnyIntegration, input: StandardCaseInput) {
  const ctx = (fetch: typeof globalThis.fetch, timeoutMs?: number) =>
    createTestCtx(def, { options: input.options, secrets: input.secrets, fetch, timeoutMs })

  it('says when the app takes too long', async () => {
    const s = await safeFetchStats(def, ctx(always(hang), 50))
    expect(s.status).toBe('down')
    expect(s.detail).toMatch(/^No answer from http.* after 0\.1 s$/)
  })

  it('names the credential on a 401', async () => {
    const answer = input.unauthorized ?? (() => status(401, 'Unauthorized'))
    const s = await safeFetchStats(def, ctx(always(answer)))
    expect(s.status).toBe('down')
    expect(s.detail).toMatch(input.authWords)
    const t = await safeTest(def, ctx(always(answer)))
    expect(t.ok).toBe(false)
    expect(t.message).toMatch(input.authWords)
  })

  it('explains a malformed answer', async () => {
    for (const body of ['<html>login</html>', { unexpected: true }, [1, 2, 3]]) {
      const s = await safeFetchStats(def, ctx(always(() => json(body))))
      expect(s.status).toBe('down')
      expect(s.detail).toMatch(/JSON|shape|answer/)
      expect(s.detail).not.toMatch(/undefined|TypeError|Cannot read/)
    }
  })
}
