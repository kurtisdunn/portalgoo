/**
 * TrueNAS (SCALE and Community Edition), through its REST API v2.0 with an API key (user menu > API Keys; a read-only
 * user is enough). Pools, alerts that aren't dismissed (warning and worse), and apps. TrueNAS 25.04 marks the REST
 * API deprecated in favour of its JSON-RPC API over a websocket; Portalgoo uses REST while TrueNAS still serves it.
 */
import { defineIntegration, FetchError, secretOption, type Ctx } from '@portalgoo/core/integration'
import type { PanelRow } from '@portalgoo/core/panel'
import { z } from 'zod'
import { connected, endpoint, getJson, tlsInit, verifyTlsOption } from '../src/lib'
import { iconPath } from '../src/icons'

const APP = 'TrueNAS'

const options = z.object({
  url: z.string().url().describe('Address of TrueNAS, like https://nas.example.home'),
  apiKey: secretOption('API key'),
  verifyTls: verifyTlsOption,
})
type TruenasCtx = Ctx<typeof options, 'apiKey'>

const dateish = z.union([z.number(), z.object({ $date: z.number() })]).nullable().optional()
const pool = z.object({
  name: z.string(),
  status: z.string(),
  healthy: z.boolean(),
  size: z.number().nullable().optional(),
  allocated: z.number().nullable().optional(),
  free: z.number().nullable().optional(),
  scan: z.object({ function: z.string().nullable().optional(), state: z.string().nullable().optional(), end_time: dateish }).nullable().optional(),
})
const alert = z.object({ level: z.string(), dismissed: z.boolean(), formatted: z.string().nullable().optional() })
const app = z.object({ name: z.string(), state: z.string() })

const SERIOUS = new Set(['WARNING', 'ERROR', 'CRITICAL', 'ALERT', 'EMERGENCY'])
const URGENT = new Set(['CRITICAL', 'ALERT', 'EMERGENCY'])

const call = <S extends z.ZodType>(ctx: TruenasCtx, path: string, schema: S) =>
  getJson(ctx, APP, endpoint(ctx.options.url, `api/v2.0/${path}`), schema, {
    headers: { authorization: `Bearer ${ctx.secrets.apiKey}` },
    credential: 'API key',
    ...tlsInit(ctx.options.verifyTls),
  })

/** Apps arrived in 24.10 (earlier releases had "chart releases"): without them the field stays empty. */
async function apps(ctx: TruenasCtx) {
  try {
    return await call(ctx, 'app', z.array(app))
  } catch (e) {
    if (e instanceof FetchError && e.status === 404) return null
    throw e
  }
}

const seconds = (d: z.output<typeof dateish>) =>
  d == null ? null : Math.floor((typeof d === 'number' ? d : d.$date) / (typeof d === 'number' && d < 1e11 ? 1 : 1000))

export default defineIntegration({
  type: 'truenas',
  name: 'TrueNAS',
  icon: iconPath('truenas'),
  category: 'system',
  docsUrl: 'https://www.truenas.com',
  options,
  secrets: ['apiKey'],
  fields: {
    pools: { label: 'Pools', format: 'text', description: 'Healthy pools of all pools: "2/2"' },
    alerts: { label: 'Alerts', format: 'integer', description: 'Warnings and worse, not dismissed' },
    apps: { label: 'Apps', format: 'integer', description: 'Apps running' },
    storage: { label: 'Used', format: 'percent', description: 'Space used across pools' },
    free: { label: 'Free', format: 'bytes', description: 'Free space across pools' },
    last_scrub: { label: 'Scrubbed', format: 'timestamp', description: 'The oldest of the pools’ last scrubs' },
  },
  defaultFields: ['pools', 'alerts', 'apps', 'storage'],
  history: {
    storage: { aggregate: 'last' },
    pool_used: { aggregate: 'last', perItem: true, label: 'Used by pool', format: 'bytes' },
  },
  async test(ctx) {
    const i = await call(ctx, 'system/info', z.object({ version: z.string(), hostname: z.string().optional() }))
    const version = i.version.replace(/^TrueNAS-(SCALE-)?/, '')
    return { ...connected(APP, version), message: `Connected to ${APP} ${version}${i.hostname ? ` on ${i.hostname}` : ''}` }
  },
  async fetchStats(ctx) {
    const [pools, alerts, appList] = await Promise.all([
      call(ctx, 'pool', z.array(pool)),
      call(ctx, 'alert/list', z.array(alert)),
      apps(ctx),
    ])
    const open = alerts.filter((a) => !a.dismissed && SERIOUS.has(a.level))
    const unhealthy = pools.filter((p) => !p.healthy || p.status !== 'ONLINE')
    const size = pools.reduce((t, p) => t + (p.size ?? 0), 0)
    const used = pools.reduce((t, p) => t + (p.allocated ?? 0), 0)
    const scrubs = pools.map((p) => (p.scan?.function === 'SCRUB' ? seconds(p.scan.end_time) : null))
    const urgent = open.filter((a) => URGENT.has(a.level)).length
    const problems = [
      ...unhealthy.map((p) => `pool ${p.name} is ${p.status.toLowerCase()}`),
      ...(urgent ? [`${urgent} critical alert${urgent === 1 ? '' : 's'}`] : []),
    ]
    const rows: PanelRow[] = pools.map((p) => ({
      cells: [
        p.name,
        p.status,
        p.allocated ?? null,
        p.size ? ((p.allocated ?? 0) / p.size) * 100 : null,
        p.scan?.function === 'SCRUB' ? seconds(p.scan.end_time) : null,
      ],
      tone: p.healthy && p.status === 'ONLINE' ? 'ok' : 'bad',
    }))
    return {
      status: problems.length ? 'degraded' : 'up',
      ...(problems.length ? { detail: problems.join('; ') } : {}),
      fields: {
        pools: `${pools.length - unhealthy.length}/${pools.length}`,
        alerts: open.length,
        apps: appList ? appList.filter((a) => a.state === 'RUNNING').length : null,
        storage: size > 0 ? (used / size) * 100 : null,
        free: pools.reduce((t, p) => t + (p.free ?? 0), 0),
        last_scrub: scrubs.every((s) => s != null) && scrubs.length ? Math.min(...(scrubs as number[])) : null,
      },
      items: { pool_used: Object.fromEntries(pools.map((p) => [p.name, p.allocated ?? 0])) },
      data: {
        panel: {
          sections: [
            {
              kind: 'table',
              title: 'Pools',
              summary: unhealthy.length ? `${unhealthy.length} of ${pools.length} need a look` : `All ${pools.length} healthy`,
              columns: [
                { label: 'Pool' },
                { label: 'State' },
                { label: 'Used', format: 'bytes' },
                { label: 'Full', format: 'percent' },
                { label: 'Last scrub', format: 'timestamp' },
              ],
              rows,
            },
            ...(open.length
              ? [
                  {
                    kind: 'table' as const,
                    title: 'Alerts',
                    summary: `${open.length} open`,
                    columns: [{ label: 'Level' }, { label: 'Alert' }],
                    rows: open.slice(0, 20).map((a) => ({
                      cells: [a.level.toLowerCase(), (a.formatted ?? '').slice(0, 200)],
                      tone: URGENT.has(a.level) ? ('bad' as const) : ('warn' as const),
                    })),
                  },
                ]
              : []),
            { kind: 'chart', title: 'Space used', history: ['pool_used'], style: 'line' },
          ],
        },
      },
    }
  },
})
