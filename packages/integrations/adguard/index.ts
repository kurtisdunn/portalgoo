/**
 * AdGuard Home, through its control API (https://github.com/AdguardTeam/AdGuardHome/tree/master/openapi) with the
 * web interface's username and password (HTTP basic auth). Query counts cover AdGuard's statistics interval
 * (24 hours by default). Blocked counts every kind of block: filters, safe browsing, parental control, safe search.
 */
import { defineIntegration, secretOption, type Ctx } from '@portalgoo/core/integration'
import { z } from 'zod'
import { connected, endpoint, getJson } from '../src/lib'
import { iconPath } from '../src/icons'

const APP = 'AdGuard Home'

const options = z.object({
  url: z.string().url().describe('Address of AdGuard Home, like http://adguard.example.home'),
  username: secretOption('Web interface username'),
  password: secretOption('Web interface password'),
})
type AdguardCtx = Ctx<typeof options, 'username' | 'password'>

const status = z.object({ version: z.string(), protection_enabled: z.boolean(), running: z.boolean().optional() })
const stats = z.object({
  num_dns_queries: z.number(),
  num_blocked_filtering: z.number(),
  num_replaced_safebrowsing: z.number().optional(),
  num_replaced_safesearch: z.number().optional(),
  num_replaced_parental: z.number().optional(),
  avg_processing_time: z.number().describe('seconds'),
})
const filtering = z.object({
  enabled: z.boolean(),
  filters: z.array(z.object({ enabled: z.boolean(), rules_count: z.number() })).nullable().optional(),
  user_rules: z.array(z.string()).nullable().optional(),
})

const call = <S extends z.ZodType>(ctx: AdguardCtx, path: string, schema: S) =>
  getJson(ctx, APP, endpoint(ctx.options.url, `control/${path}`), schema, {
    headers: {
      authorization: `Basic ${Buffer.from(`${ctx.secrets.username}:${ctx.secrets.password}`).toString('base64')}`,
    },
    credential: 'username or password',
  })

export default defineIntegration({
  type: 'adguard',
  name: 'AdGuard Home',
  icon: iconPath('adguard'),
  category: 'network',
  docsUrl: 'https://adguard.com/adguard-home/overview.html',
  options,
  secrets: ['username', 'password'],
  fields: {
    queries: { label: 'Queries', format: 'integer', description: 'DNS queries in the statistics interval' },
    blocked: { label: 'Blocked', format: 'integer', description: 'Queries blocked by any rule' },
    blocked_percent: { label: 'Blocked', format: 'percent', description: 'Share of queries blocked' },
    response: { label: 'Response', format: 'number', unit: 'ms', description: 'Average processing time' },
    protection: { label: 'Protection', format: 'text', description: 'on or off' },
    rules: { label: 'Rules', format: 'integer', description: 'Rules in enabled filter lists and your own' },
  },
  defaultFields: ['queries', 'blocked', 'blocked_percent', 'response'],
  history: { queries: { aggregate: 'last' }, blocked: { aggregate: 'last' }, response: { aggregate: 'avg' } },
  async test(ctx) {
    const s = await call(ctx, 'status', status)
    return connected(APP, s.version)
  },
  async fetchStats(ctx) {
    const [s, st, f] = await Promise.all([
      call(ctx, 'status', status),
      call(ctx, 'stats', stats),
      call(ctx, 'filtering/status', filtering),
    ])
    const blocked =
      st.num_blocked_filtering +
      (st.num_replaced_safebrowsing ?? 0) +
      (st.num_replaced_safesearch ?? 0) +
      (st.num_replaced_parental ?? 0)
    const rules =
      (f.filters ?? []).filter((x) => x.enabled).reduce((n, x) => n + x.rules_count, 0) + (f.user_rules?.length ?? 0)
    const on = s.protection_enabled
    return {
      status: on ? 'up' : 'degraded',
      ...(on ? {} : { detail: 'Protection is off' }),
      fields: {
        queries: st.num_dns_queries,
        blocked,
        blocked_percent: st.num_dns_queries > 0 ? (blocked / st.num_dns_queries) * 100 : 0,
        response: st.avg_processing_time * 1000,
        protection: on ? 'on' : 'off',
        rules,
      },
    }
  },
})
