/**
 * qBittorrent (Web API v2). Logs in with a username and password (or none, when "Bypass authentication for clients
 * on localhost" is on), keeps the session cookie, and reads everything from one /api/v2/sync/maindata call.
 * Leeching: torrents not yet complete; seeding: complete ones, as Homepage counts them.
 */
import { defineIntegration, displayUrl, FetchError, secretOption, type Ctx } from '@portalgoo/core/integration'
import { z } from 'zod'
import { endpoint, explain, LIBRARY_MAX_BYTES, shape } from '../src/lib'
import { iconPath } from '../src/icons'

const APP = 'qBittorrent'

const options = z.object({
  url: z.string().url().describe('Address of the Web UI, like http://server.example.home:8080'),
  username: secretOption('Web UI username (leave out if localhost needs no login)').optional(),
  password: secretOption('Web UI password').optional(),
})
type QbCtx = Ctx<typeof options, 'username' | 'password'>

const maindata = z.object({
  torrents: z.record(z.string(), z.object({ progress: z.number(), state: z.string().optional() })).default({}),
  server_state: z.object({
    dl_info_speed: z.number(),
    up_info_speed: z.number(),
    free_space_on_disk: z.number().optional(),
    global_ratio: z.union([z.string(), z.number()]).optional(),
    connection_status: z.string().optional(),
  }),
})

const SID = 'sid'

async function login(ctx: QbCtx): Promise<string | null> {
  if (!ctx.secrets.username) return null
  const url = endpoint(ctx.options.url, 'api/v2/auth/login')
  const res = await ctx.fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ username: ctx.secrets.username, password: ctx.secrets.password ?? '' }).toString(),
  })
  const text = res.text().trim()
  const cookie = (res.headers.getSetCookie?.() ?? [res.headers.get('set-cookie') ?? ''])
    .map((c) => /(?:^|;\s*)(SID|QBT_SID_\w*)=([^;]+)/.exec(c))
    .find(Boolean)
  const shown = displayUrl(url)
  if (res.status === 403)
    throw new FetchError(
      'http',
      `${APP} has banned this address after too many failed logins (HTTP 403 from ${shown})`,
      shown,
      403,
    )
  if (res.status === 401 || text === 'Fails.')
    throw new FetchError(
      'http',
      `${APP} refused the username or password (${shown}). Check them in Settings > Apps.`,
      shown,
      401,
    )
  if (res.status === 404) explain(new FetchError('http', '', shown, 404), APP)
  if (!res.ok || !cookie)
    throw new FetchError(
      'parse',
      `${APP}'s login at ${shown} gave an answer Portalgoo doesn't recognise (HTTP ${res.status})`,
      shown,
      res.status,
    )
  const value = `${cookie[1]}=${cookie[2]}`
  ctx.cache.set(SID, value, 30 * 60_000)
  return value
}

/** GET with the session cookie; logs in again once when the session has expired (403). */
async function get(ctx: QbCtx, path: string, maxBytes?: number) {
  const url = endpoint(ctx.options.url, path)
  let cookie = ctx.cache.get<string>(SID) ?? (await login(ctx))
  for (let attempt = 0; ; attempt++) {
    const res = await ctx.fetch(url, { headers: cookie ? { cookie } : {}, maxBytes })
    if (res.status === 403 && attempt === 0 && ctx.secrets.username) {
      ctx.cache.delete(SID)
      cookie = await login(ctx)
      continue
    }
    const shown = displayUrl(url)
    if (res.status === 403 || res.status === 401)
      throw new FetchError(
        'http',
        `${APP} refused the username or password (HTTP ${res.status} from ${shown}). Check them in Settings > Apps.`,
        shown,
        res.status,
      )
    if (!res.ok) explain(new FetchError('http', `HTTP ${res.status} from ${shown}`, shown, res.status), APP)
    return res
  }
}

export default defineIntegration({
  type: 'qbittorrent',
  name: 'qBittorrent',
  icon: iconPath('qbittorrent'),
  category: 'downloads',
  docsUrl: 'https://www.qbittorrent.org',
  options,
  secrets: ['username', 'password'],
  fields: {
    leeching: { label: 'Leeching', format: 'integer', description: 'Torrents not yet complete' },
    download: { label: 'Download', format: 'bytesPerSecond' },
    seeding: { label: 'Seeding', format: 'integer', description: 'Complete torrents' },
    upload: { label: 'Upload', format: 'bytesPerSecond' },
    ratio: { label: 'Ratio', format: 'ratio', description: 'All-time share ratio' },
    free_space: { label: 'Free', format: 'bytes', description: 'Free space in the download folder' },
  },
  defaultFields: ['leeching', 'download', 'seeding', 'upload'],
  history: { download: { aggregate: 'avg' }, upload: { aggregate: 'avg' } },
  async test(ctx) {
    const v = (await get(ctx, 'api/v2/app/version')).text().trim()
    if (!/^v?\d/.test(v)) throw new Error(`${displayUrl(ctx.options.url)} doesn't look like qBittorrent's Web UI`)
    return { ok: true, message: `Connected to qBittorrent ${v}`, version: v.replace(/^v/, '') }
  },
  async fetchStats(ctx) {
    const res = await get(ctx, 'api/v2/sync/maindata', LIBRARY_MAX_BYTES)
    let body: unknown
    try {
      body = res.json()
    } catch (e) {
      explain(e, APP)
    }
    const d = shape(maindata, body, APP, res.url)
    const torrents = Object.values(d.torrents)
    const seeding = torrents.filter((t) => t.progress >= 1).length
    const ratio = Number(d.server_state.global_ratio)
    const offline = d.server_state.connection_status === 'disconnected'
    return {
      status: offline ? 'degraded' : 'up',
      fields: {
        leeching: torrents.length - seeding,
        seeding,
        download: d.server_state.dl_info_speed,
        upload: d.server_state.up_info_speed,
        ratio: Number.isFinite(ratio) ? ratio : null,
        free_space: d.server_state.free_space_on_disk ?? null,
      },
      ...(offline ? { detail: 'qBittorrent has no network connection' } : {}),
    }
  },
})
