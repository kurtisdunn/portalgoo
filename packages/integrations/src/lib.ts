/**
 * Helpers shared by the built-in integrations: URL joining, JSON calls whose errors read as advice, response shape
 * checks, rates from counters, and TLS options for apps with self-signed certificates.
 */
import { displayUrl, FetchError, type Ctx, type SafeFetchInit } from '@portalgoo/core/integration'
import { Agent, fetch as undiciFetch, type Dispatcher } from 'undici'
import { z } from 'zod'

/** Joins a path onto a base URL, keeping any base path ("http://host/sonarr" + "api/v3/queue"). */
export function endpoint(base: string, path: string, query?: Record<string, string | number | boolean>): URL {
  const u = new URL(path.replace(/^\//, ''), base.endsWith('/') ? base : `${base}/`)
  for (const [k, v] of Object.entries(query ?? {})) u.searchParams.set(k, String(v))
  return u
}

/** What the app calls the credential, for "Sonarr refused the API key". */
export type Credential = 'API key' | 'token' | 'username or password' | 'login'

/** Thrown when an app answers in a shape the integration doesn't recognise. */
export class ShapeError extends Error {}

/** Rewrites a fetch error into advice: a 401 names the credential, a non-JSON answer asks about the URL. */
export function explain(e: unknown, app: string, credential?: Credential): never {
  if (e instanceof FetchError) {
    if (e.kind === 'http' && (e.status === 401 || e.status === 403) && credential)
      throw new FetchError(
        'http',
        `${app} refused the ${credential} (HTTP ${e.status} from ${e.url}). Check it in Settings > Apps.`,
        e.url,
        e.status,
      )
    if (e.kind === 'http' && e.status === 404)
      throw new FetchError('http', `${e.url} isn't there (HTTP 404). Is this the ${app} address?`, e.url, e.status)
    if (e.kind === 'parse')
      throw new FetchError('parse', `${e.url} didn't answer with JSON. Is this the ${app} address?`, e.url, e.status)
  }
  throw e
}

/** Checks a parsed answer against a schema; a mismatch throws a ShapeError naming the first problem. */
export function shape<S extends z.ZodType>(schema: S, data: unknown, app: string, url: string | URL): z.output<S> {
  const r = schema.safeParse(data, { reportInput: true })
  if (r.success) return r.data
  throw new ShapeError(
    `${app} answered ${displayUrl(url)} in a shape Portalgoo doesn't recognise (${issueWords(r.error.issues[0]!)}). Is this a supported version?`,
  )
}

const KIND: Record<string, string> = {
  number: 'a number',
  string: 'text',
  array: 'a list',
  object: 'an object',
  boolean: 'true or false',
}

/** "totalRecords is missing", "records should be a list". */
function issueWords(i: z.core.$ZodIssue): string {
  const what = i.path.length ? i.path.join('.') : 'the answer'
  if (i.code === 'invalid_type') {
    const expected = KIND[String(i.expected)] ?? String(i.expected)
    return 'input' in i && i.input === undefined ? `${what} is missing` : `${what} should be ${expected}`
  }
  return `${what}: ${i.message.toLowerCase()}`
}

/** `ctx.fetchJson` with advice on errors and a shape check. */
export async function getJson<S extends z.ZodType>(
  ctx: Ctx,
  app: string,
  url: string | URL,
  schema: S,
  init: SafeFetchInit & { credential?: Credential } = {},
): Promise<z.output<S>> {
  const { credential, ...rest } = init
  let data: unknown
  try {
    data = await ctx.fetchJson(url, rest)
  } catch (e) {
    explain(e, app, credential)
  }
  return shape(schema, data, app, url)
}

/**
 * A per-second rate from a counter that only goes up (transactions, queries). Keeps the last sample in the
 * instance cache; the first call, and a counter that went backwards (a restart), give null.
 */
export function rateFrom(ctx: Ctx, key: string, total: number, now = Date.now()): number | null {
  const prev = ctx.cache.get<{ total: number; at: number }>(`rate:${key}`)
  ctx.cache.set(`rate:${key}`, { total, at: now }, 60 * 60_000)
  if (!prev || total < prev.total || now <= prev.at) return null
  return (total - prev.total) / ((now - prev.at) / 1000)
}

/** Option for apps that ship self-signed certificates (UniFi, Cockpit). */
export const verifyTlsOption = z
  .boolean()
  .default(true)
  .describe("Check the HTTPS certificate. Turn off for an app with a self-signed certificate you can't replace")

/** Extra fetch init that sends a request through an undici dispatcher, with the fetch from the same undici. */
export const through = (dispatcher: Dispatcher): SafeFetchInit => ({
  dispatcher,
  fetch: undiciFetch as unknown as typeof fetch,
})

let insecure: Agent | undefined
/** Extra fetch init that skips certificate checks when `verifyTls` is false. */
export function tlsInit(verifyTls: boolean): SafeFetchInit {
  if (verifyTls) return {}
  insecure ??= new Agent({ connect: { rejectUnauthorized: false } })
  return through(insecure)
}

/** Sums numbers, skipping nulls. */
export const sum = (xs: Iterable<number | null | undefined>) => {
  let t = 0
  for (const x of xs) if (typeof x === 'number' && Number.isFinite(x)) t += x
  return t
}

/** Response bodies that may be large (whole libraries). Read rarely, cached for minutes. */
export const LIBRARY_MAX_BYTES = 32_000_000
export const LIBRARY_TTL_MS = 5 * 60_000

/** "Connected to Sonarr 4.0.12". */
export const connected = (app: string, version?: string | null) => ({
  ok: true as const,
  message: `Connected to ${app}${version ? ` ${version}` : ''}`,
  ...(version ? { version } : {}),
})
