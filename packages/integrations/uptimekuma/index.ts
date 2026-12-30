/**
 * Uptime Kuma, through one of its status pages (the same public JSON the page itself reads), so it needs no key:
 * make a status page holding the monitors Portalgoo should count. Up, down, pending and maintenance come from each
 * monitor's latest heartbeat; uptime is the average of the page's 24-hour figures. A monitor that's down makes the
 * instance "needs a look" with the monitors named, so the services health card says which.
 */
import { defineIntegration, FetchError, type Ctx } from '@portalgoo/core/integration'
import type { PanelRow } from '@portalgoo/core/panel'
import { z } from 'zod'
import { connected, endpoint, getJson } from '../src/lib'
import { iconPath } from '../src/icons'

const APP = 'Uptime Kuma'

const options = z.object({
  url: z.string().url().describe('Address of Uptime Kuma, like http://kuma.example.home:3001'),
  slug: z
    .string()
    .regex(/^[a-z0-9-]+$/, 'The part after /status/ in the status page address')
    .describe('Status page slug: the part after /status/'),
})
type KumaCtx = Ctx<typeof options, never>

const page = z.object({
  config: z.object({ title: z.string().optional() }).optional(),
  publicGroupList: z.array(
    z.object({ name: z.string().optional(), monitorList: z.array(z.object({ id: z.number(), name: z.string() })) }),
  ),
})
const beats = z.object({
  heartbeatList: z.record(
    z.string(),
    z.array(z.object({ status: z.number(), ping: z.number().nullable().optional(), msg: z.string().optional() })),
  ),
  uptimeList: z.record(z.string(), z.number()).optional(),
})

const STATUS = ['down', 'up', 'pending', 'maintenance'] as const

async function call<S extends z.ZodType>(ctx: KumaCtx, path: string, schema: S): Promise<z.output<S>> {
  try {
    return await getJson(ctx, APP, endpoint(ctx.options.url, path), schema)
  } catch (e) {
    if (e instanceof FetchError && (e.status === 401 || e.status === 403))
      throw new FetchError(
        'http',
        `${APP} answered HTTP ${e.status} from ${e.url}. Is the status page behind a login (a proxy in front of it)?`,
        e.url,
        e.status,
      )
    if (e instanceof FetchError && e.status === 404 && path.includes(ctx.options.slug))
      throw new FetchError('http', `${APP} has no status page "${ctx.options.slug}" (HTTP 404).`, e.url, 404)
    throw e
  }
}

export default defineIntegration({
  type: 'uptimekuma',
  name: 'Uptime Kuma',
  icon: iconPath('uptimekuma'),
  category: 'system',
  docsUrl: 'https://uptime.kuma.pet',
  options,
  secrets: [],
  fields: {
    up: { label: 'Up', format: 'integer', description: 'Monitors up' },
    down: { label: 'Down', format: 'integer', description: 'Monitors down' },
    pending: { label: 'Pending', format: 'integer', description: 'Monitors retrying' },
    maintenance: { label: 'Maintenance', format: 'integer', description: 'Monitors in a maintenance window' },
    response: { label: 'Response', format: 'number', unit: 'ms', description: 'Average latest response time' },
    uptime: { label: 'Uptime', format: 'percent', description: 'Average uptime over 24 hours' },
  },
  defaultFields: ['up', 'down', 'response', 'uptime'],
  history: { down: { aggregate: 'max' }, response: { aggregate: 'avg' } },
  async test(ctx) {
    const p = await call(ctx, `api/status-page/${ctx.options.slug}`, page)
    const n = new Set(p.publicGroupList.flatMap((g) => g.monitorList.map((m) => m.id))).size
    return {
      ...connected(APP),
      message: `Connected to ${APP}: "${p.config?.title ?? ctx.options.slug}" has ${n} monitor${n === 1 ? '' : 's'}`,
    }
  },
  async fetchStats(ctx) {
    const [p, b] = await Promise.all([
      call(ctx, `api/status-page/${ctx.options.slug}`, page),
      call(ctx, `api/status-page/heartbeat/${ctx.options.slug}`, beats),
    ])
    const monitors = [...new Map(p.publicGroupList.flatMap((g) => g.monitorList).map((m) => [m.id, m])).values()]
    const latest = monitors.map((m) => {
      const list = b.heartbeatList[String(m.id)] ?? []
      const last = list.at(-1)
      return {
        name: m.name,
        status: last ? (STATUS[last.status] ?? 'pending') : 'pending',
        ping: last?.ping ?? null,
        uptime: b.uptimeList?.[`${m.id}_24`],
        msg: last?.msg,
      }
    })
    const count = (s: (typeof STATUS)[number]) => latest.filter((m) => m.status === s).length
    const pings = latest.filter((m) => m.status === 'up' && m.ping != null).map((m) => m.ping!)
    const uptimes = latest.map((m) => m.uptime).filter((u): u is number => typeof u === 'number')
    const down = latest.filter((m) => m.status === 'down')
    const rows: PanelRow[] = [...latest]
      .sort((a, c) => STATUS.indexOf(a.status) - STATUS.indexOf(c.status) || a.name.localeCompare(c.name))
      .map((m) => ({
        cells: [m.name, m.status, m.ping, m.uptime != null ? m.uptime * 100 : null],
        tone: m.status === 'down' ? 'bad' : m.status === 'up' ? 'ok' : m.status === 'maintenance' ? 'muted' : 'warn',
      }))
    return {
      status: down.length ? 'degraded' : 'up',
      ...(down.length ? { detail: `${down.length} down: ${down.map((m) => m.name).join(', ')}` } : {}),
      fields: {
        up: count('up'),
        down: down.length,
        pending: count('pending'),
        maintenance: count('maintenance'),
        response: pings.length ? pings.reduce((a, c) => a + c, 0) / pings.length : null,
        uptime: uptimes.length ? (uptimes.reduce((a, c) => a + c, 0) / uptimes.length) * 100 : null,
      },
      data: {
        panel: {
          sections: [
            {
              kind: 'table',
              title: 'Monitors',
              summary: down.length ? `${down.length} of ${latest.length} down` : `All ${latest.length} up`,
              columns: [
                { label: 'Monitor' },
                { label: 'State' },
                { label: 'Response', format: 'number', unit: 'ms' },
                { label: '24 h', format: 'percent' },
              ],
              rows,
            },
          ],
        },
      },
    }
  },
})
