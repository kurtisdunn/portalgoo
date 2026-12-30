/**
 * Gitea (and Forgejo), through its REST API (https://docs.gitea.com/api/) with an access token. Counts are for the
 * token's user: unread notifications, open issues and pull requests in repositories it can see, and those
 * repositories. Totals come from the X-Total-Count header, so each call asks for one item only.
 * The token needs read access to notifications, issues and repositories.
 */
import { defineIntegration, displayUrl, FetchError, secretOption, type Ctx } from '@portalgoo/core/integration'
import { z } from 'zod'
import { connected, endpoint, explain, getJson } from '../src/lib'
import { iconPath } from '../src/icons'

const APP = 'Gitea'

const options = z.object({
  url: z.string().url().describe('Address of Gitea, like https://git.example.home'),
  token: secretOption('Access token, from Settings > Applications'),
})
type GiteaCtx = Ctx<typeof options, 'token'>

const auth = (ctx: GiteaCtx) => ({ authorization: `token ${ctx.secrets.token}` })

/** The X-Total-Count of a list endpoint. */
async function total(ctx: GiteaCtx, path: string, query: Record<string, string | number> = {}): Promise<number> {
  const url = endpoint(ctx.options.url, path, { limit: 1, ...query })
  let res
  try {
    res = await ctx.fetch(url, { headers: { ...auth(ctx), accept: 'application/json' } })
    if (!res.ok) {
      const shown = displayUrl(url)
      throw new FetchError('http', `HTTP ${res.status} from ${shown}`, shown, res.status)
    }
    res.json() // a login page or proxy error isn't JSON
  } catch (e) {
    explain(e, APP, 'token')
  }
  const n = Number(res.headers.get('x-total-count'))
  if (!res.headers.has('x-total-count') || !Number.isFinite(n))
    throw new FetchError(
      'parse',
      `${APP} answered ${displayUrl(url)} without a total count. Is this Gitea 1.13 or later?`,
      displayUrl(url),
    )
  return n
}

export default defineIntegration({
  type: 'gitea',
  name: 'Gitea',
  icon: iconPath('gitea'),
  category: 'dev',
  docsUrl: 'https://about.gitea.com',
  options,
  secrets: ['token'],
  fields: {
    notifications: { label: 'Notifications', format: 'integer', description: 'Unread notifications' },
    issues: { label: 'Issues', format: 'integer', description: 'Open issues' },
    pulls: { label: 'Pull requests', format: 'integer', description: 'Open pull requests' },
    repositories: { label: 'Repositories', format: 'integer' },
  },
  defaultFields: ['notifications', 'issues', 'pulls', 'repositories'],
  async test(ctx) {
    const [v, me] = await Promise.all([
      getJson(ctx, APP, endpoint(ctx.options.url, 'api/v1/version'), z.object({ version: z.string() }), {
        headers: auth(ctx),
        credential: 'token',
      }),
      getJson(ctx, APP, endpoint(ctx.options.url, 'api/v1/user'), z.object({ login: z.string() }), {
        headers: auth(ctx),
        credential: 'token',
      }),
    ])
    return { ...connected(APP, v.version), message: `Connected to Gitea ${v.version} as ${me.login}` }
  },
  async fetchStats(ctx) {
    const [notifications, issues, pulls, repositories] = await Promise.all([
      total(ctx, 'api/v1/notifications', { 'status-types': 'unread' }),
      total(ctx, 'api/v1/repos/issues/search', { state: 'open', type: 'issues' }),
      total(ctx, 'api/v1/repos/issues/search', { state: 'open', type: 'pulls' }),
      total(ctx, 'api/v1/repos/search'),
    ])
    return { status: 'up', fields: { notifications, issues, pulls, repositories } }
  },
})
