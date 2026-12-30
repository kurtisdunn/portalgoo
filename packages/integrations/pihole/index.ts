/**
 * Pi-hole 6 and later, through its REST API (https://docs.pi-hole.net/api/). With a password (an app password from
 * Settings > Web interface / API is best) Portalgoo logs in once and reuses the session until it expires, so it holds
 * one of Pi-hole's limited API seats rather than one per poll. Without one, Pi-hole must allow the API unauthenticated.
 * Pi-hole 5's old api.php isn't supported.
 */
import { defineIntegration, displayUrl, FetchError, secretOption, type Ctx } from '@portalgoo/core/integration'
import { z } from 'zod'
import { connected, endpoint, explain, getJson, shape } from '../src/lib'
import { iconPath } from '../src/icons'

const APP = 'Pi-hole'

const options = z.object({
  url: z.string().url().describe('Address of Pi-hole, like http://pihole.example.home'),
  password: secretOption('App password (or the web password). Leave empty if the API needs no login').optional(),
})
type PiholeCtx = Ctx<typeof options, 'password'>

const session = z.object({
  session: z.object({ valid: z.boolean(), sid: z.string().nullable().optional(), validity: z.number().optional() }),
})
const summary = z.object({
  queries: z.object({
    total: z.number(),
    blocked: z.number(),
    percent_blocked: z.number(),
    unique_domains: z.number().optional(),
  }),
  clients: z.object({ active: z.number(), total: z.number().optional() }),
  gravity: z.object({ domains_being_blocked: z.number() }).optional(),
})
const blocking = z.object({ blocking: z.string() })

const SID = 'sid'

/** The session id, logging in when there's none cached. Null when no password is set (an open API). */
async function sid(ctx: PiholeCtx): Promise<string | null> {
  if (!ctx.secrets.password) return null
  const cached = ctx.cache.get<string>(SID)
  if (cached) return cached
  const url = endpoint(ctx.options.url, 'api/auth')
  let res
  try {
    res = await ctx.fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ password: ctx.secrets.password }),
    })
  } catch (e) {
    explain(e, APP)
  }
  const shown = displayUrl(url)
  if (res.status === 401 || res.status === 403)
    throw new FetchError(
      'http',
      `${APP} refused the password (HTTP ${res.status} from ${shown}). Check it in Settings > Apps.`,
      shown,
      res.status,
    )
  if (res.status === 429)
    throw new FetchError('http', `${APP} has no API seats free (HTTP 429 from ${shown}). Try again later.`, shown, 429)
  if (res.status === 404) explain(new FetchError('http', '', shown, 404), APP)
  let body: unknown
  try {
    body = res.json()
  } catch {
    explain(new FetchError('parse', '', shown, res.status), APP)
  }
  const s = shape(session, body, APP, url).session
  if (!s.valid) throw new FetchError('http', `${APP} refused the password (${shown}).`, shown, 401)
  if (!s.sid) return null
  // Pi-hole extends a session on every call; keep a margin under its validity (default 30 minutes).
  ctx.cache.set(SID, s.sid, Math.max(60, (s.validity ?? 1800) - 60) * 1000)
  return s.sid
}

/** GET with the session; logs in again once when the session has gone (401). */
async function get<S extends z.ZodType>(ctx: PiholeCtx, path: string, schema: S): Promise<z.output<S>> {
  const url = endpoint(ctx.options.url, path)
  const once = async () => {
    const id = await sid(ctx)
    return getJson(ctx, APP, url, schema, {
      headers: id ? { 'x-ftl-sid': id } : {},
      credential: ctx.secrets.password ? 'login' : 'API key',
    })
  }
  try {
    return await once()
  } catch (e) {
    if (ctx.secrets.password && e instanceof FetchError && e.status === 401 && ctx.cache.get(SID)) {
      ctx.cache.delete(SID)
      return once()
    }
    if (!ctx.secrets.password && e instanceof FetchError && e.status === 401)
      throw new FetchError(
        'http',
        `${APP} wants a password for its API (HTTP 401 from ${e.url}). Add an app password in Settings > Apps.`,
        e.url,
        401,
      )
    throw e
  }
}

export default defineIntegration({
  type: 'pihole',
  name: 'Pi-hole',
  icon: iconPath('pihole'),
  category: 'network',
  docsUrl: 'https://pi-hole.net',
  options,
  secrets: ['password'],
  fields: {
    queries: { label: 'Queries', format: 'integer', description: 'DNS queries in the last 24 hours' },
    blocked: { label: 'Blocked', format: 'integer', description: 'Queries blocked in the last 24 hours' },
    blocked_percent: { label: 'Blocked', format: 'percent', description: 'Share of queries blocked' },
    clients: { label: 'Clients', format: 'integer', description: 'Clients seen recently' },
    domains: { label: 'Blocklist', format: 'integer', description: 'Domains on the blocklists' },
    blocking: { label: 'Blocking', format: 'text', description: 'enabled or disabled' },
  },
  defaultFields: ['queries', 'blocked', 'blocked_percent', 'clients'],
  history: { queries: { aggregate: 'last' }, blocked: { aggregate: 'last' } },
  async test(ctx) {
    const v = await get(
      ctx,
      'api/info/version',
      z.object({ version: z.object({ core: z.object({ local: z.object({ version: z.string() }) }) }) }),
    )
    return connected(APP, v.version.core.local.version)
  },
  async fetchStats(ctx) {
    const s = await get(ctx, 'api/stats/summary', summary)
    const b = await get(ctx, 'api/dns/blocking', blocking)
    const on = b.blocking === 'enabled'
    return {
      status: on ? 'up' : 'degraded',
      ...(on ? {} : { detail: `Blocking is ${b.blocking}` }),
      fields: {
        queries: s.queries.total,
        blocked: s.queries.blocked,
        blocked_percent: s.queries.percent_blocked,
        clients: s.clients.active,
        domains: s.gravity?.domains_being_blocked ?? null,
        blocking: b.blocking,
      },
    }
  },
})
