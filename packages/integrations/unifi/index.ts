/**
 * UniFi Network, on a UniFi OS console (UDM, UCG, Cloud Key Gen2+) or a self-hosted Network application. Logs in with
 * a local account (a read-only "View only" admin is enough), keeps the session cookie, and reads the site's health
 * feed (`stat/health`).
 *
 * Throughput: WAN down/up is the gateway's receive/transmit; LAN down/up adds the wired and Wi-Fi
 * subsystems, where the switches' and access points' transmit is what devices download. Rates are bytes/s in the
 * feed and shown as bits/s. The cache is 10 s so the throughput panel can refresh every 10 s while visible; its
 * numbers are in `data.throughput`.
 *
 * The machine view of the host it runs on gets a detail panel (`data.panel`): the gateway's load and firmware, the
 * internet checks UniFi runs, every UniFi device with its clients, and clients per network. Those come from
 * `stat/device`, `stat/sta` and `stat/sysinfo`, read at most once a minute and best-effort: if they fail, the tile and
 * the rest of the panel carry on from `stat/health`.
 */
import { defineIntegration, displayUrl, FetchError, secretOption, type Ctx } from '@portalgoo/core/integration'
import type { Panel, PanelRow, PanelSection, PanelStat, PanelTone } from '@portalgoo/core/panel'
import { z } from 'zod'
import { endpoint, explain, shape, tlsInit, verifyTlsOption } from '../src/lib'
import { iconPath } from '../src/icons'

const APP = 'UniFi'

const options = z.object({
  url: z.string().url().describe('Address of the console or Network application, like https://192.168.1.1'),
  username: secretOption('Local UniFi account (View only is enough)'),
  password: secretOption('Password for that account'),
  site: z.string().default('default').describe('Site name in the URL, usually "default"'),
  verifyTls: verifyTlsOption,
  throughputPanel: z.boolean().default(false).describe('Show live WAN and LAN throughput on the tile'),
})
type UnifiCtx = Ctx<typeof options, 'username' | 'password'>

const subsystem = z
  .object({
    subsystem: z.string(),
    status: z.string().optional(),
    num_user: z.number().optional(),
    'tx_bytes-r': z.number().optional(),
    'rx_bytes-r': z.number().optional(),
    latency: z.number().optional(),
    uptime: z.number().optional(),
    'gw_system-stats': z
      .object({
        uptime: z.union([z.string(), z.number()]).optional(),
        cpu: z.union([z.string(), z.number()]).optional(),
        mem: z.union([z.string(), z.number()]).optional(),
      })
      .optional(),
    gw_name: z.string().optional(),
    gw_version: z.string().optional(),
    drops: z.number().optional(),
    xput_down: z.number().optional(),
    xput_up: z.number().optional(),
    speedtest_lastrun: z.number().optional(),
    speedtest_ping: z.number().optional(),
    uptime_stats: z
      .object({
        WAN: z
          .object({
            availability: z.number().optional(),
            latency_average: z.number().optional(),
            monitors: z.array(z.looseObject({})).optional(),
            alerting_monitors: z.array(z.looseObject({})).optional(),
          })
          .passthrough()
          .optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough()
const health = z.object({ data: z.array(subsystem) })
const sysinfo = z.object({
  data: z.array(z.object({ version: z.string().optional(), update_available: z.boolean().optional() }).passthrough()),
})
const device = z
  .object({
    name: z.string().optional(),
    model: z.string().optional(),
    type: z.string().optional(),
    state: z.number().optional(),
    version: z.string().optional(),
    upgradable: z.boolean().optional(),
    uptime: z.number().optional(),
    num_sta: z.number().optional(),
    'system-stats': z
      .object({ cpu: z.union([z.string(), z.number()]).optional(), mem: z.union([z.string(), z.number()]).optional() })
      .passthrough()
      .optional(),
    temperatures: z.array(z.object({ name: z.string().optional(), value: z.number().optional() }).passthrough()).optional(),
    general_temperature: z.number().optional(),
    satisfaction: z.number().nullable().optional(),
  })
  .passthrough()
const devices = z.object({ data: z.array(device) })
const client = z
  .object({ is_wired: z.boolean().optional(), network: z.string().optional(), essid: z.string().optional() })
  .passthrough()
const clients = z.object({ data: z.array(client) })
type Device = z.output<typeof device>

/** What the panel adds beyond `stat/health`; each part is null when UniFi wouldn't give it. */
interface Extras {
  devices: Device[] | null
  clients: z.output<typeof client>[] | null
  sysinfo: z.output<typeof sysinfo>['data'][number] | null
}
const EXTRAS = 'extras'
const EXTRAS_TTL_MS = 60_000

interface Session {
  cookie: string
  /** "/proxy/network" on UniFi OS, "" on a self-hosted Network application. */
  prefix: string
}
const SESSION = 'session'

function cookiesOf(headers: Headers): string {
  const all = headers.getSetCookie?.() ?? [headers.get('set-cookie') ?? '']
  return all
    .map((c) => c.split(';')[0]!.trim())
    .filter((c) => /^(TOKEN|unifises|csrf_token)=/.test(c))
    .join('; ')
}

async function login(ctx: UnifiCtx): Promise<Session> {
  const body = JSON.stringify({ username: ctx.secrets.username, password: ctx.secrets.password, remember: true })
  const tries: [string, string][] = [
    ['api/auth/login', '/proxy/network'],
    ['api/login', ''],
  ]
  for (const [i, [path, prefix]] of tries.entries()) {
    const last = i === tries.length - 1
    const url = endpoint(ctx.options.url, path)
    const res = await ctx.fetch(url, {
      ...tlsInit(ctx.options.verifyTls),
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body,
    })
    const shown = displayUrl(url)
    if (res.status === 404 || res.status === 405) continue
    // A self-hosted Network application may answer the UniFi OS path with 400 or 401 (LoginRequired) rather than 404:
    // try the classic login before blaming the credentials.
    if (!last && (res.status === 400 || res.status === 401)) continue
    if (res.status === 401 || res.status === 403 || res.status === 400)
      throw new FetchError(
        'http',
        `${APP} refused the username or password (HTTP ${res.status} from ${shown}). Check them in Settings > Apps.`,
        shown,
        res.status,
      )
    if (res.status === 429)
      throw new FetchError(
        'http',
        `${APP} is limiting logins from Portalgoo for now (HTTP 429). Try again later.`,
        shown,
        429,
      )
    const cookie = cookiesOf(res.headers)
    if (!res.ok || !cookie)
      throw new FetchError(
        'parse',
        `${APP}'s login at ${shown} gave an answer Portalgoo doesn't recognise (HTTP ${res.status})`,
        shown,
        res.status,
      )
    const s = { cookie, prefix }
    ctx.cache.set(SESSION, s, 60 * 60_000)
    return s
  }
  const shown = displayUrl(ctx.options.url)
  throw new FetchError('http', `${shown} has no UniFi login page (HTTP 404). Is this the UniFi address?`, shown, 404)
}

/** GET a Network API path for the site, logging in again once if the session has expired. */
async function get<S extends z.ZodType>(ctx: UnifiCtx, path: string, schema: S): Promise<z.output<S>> {
  let session = ctx.cache.get<Session>(SESSION) ?? (await login(ctx))
  for (let attempt = 0; ; attempt++) {
    const url = endpoint(ctx.options.url, `${session.prefix}/api/s/${encodeURIComponent(ctx.options.site)}/${path}`)
    const res = await ctx.fetch(url, {
      ...tlsInit(ctx.options.verifyTls),
      headers: { cookie: session.cookie, accept: 'application/json' },
    })
    const shown = displayUrl(url)
    if ((res.status === 401 || res.status === 403) && attempt === 0) {
      ctx.cache.delete(SESSION)
      session = await login(ctx)
      continue
    }
    if (res.status === 401 || res.status === 403)
      throw new FetchError(
        'http',
        `${APP} refused the username or password (HTTP ${res.status} from ${shown})`,
        shown,
        res.status,
      )
    if (res.status === 400 || res.status === 404)
      throw new FetchError(
        'http',
        `${APP} has no site "${ctx.options.site}" (HTTP ${res.status} from ${shown}). Check the site name.`,
        shown,
        res.status,
      )
    if (!res.ok) throw new FetchError('http', `HTTP ${res.status} from ${shown}`, shown, res.status)
    let data: unknown
    try {
      data = res.json()
    } catch (e) {
      explain(e, APP)
    }
    return shape(schema, data, APP, url)
  }
}

const n = (x: number | undefined) => (typeof x === 'number' && Number.isFinite(x) ? x : null)
const bits = (...bytesPerSecond: (number | undefined)[]) => {
  const v = bytesPerSecond.filter((b): b is number => typeof b === 'number')
  return v.length ? v.reduce((a, b) => a + b, 0) * 8 : null
}
const num = (x: unknown) => {
  const v = typeof x === 'string' ? Number(x) : x
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

async function readExtras(ctx: UnifiCtx): Promise<Extras> {
  const part = async <T>(what: string, fn: () => Promise<T>): Promise<T | null> => {
    try {
      return await fn()
    } catch (e) {
      ctx.log.debug({ err: e instanceof Error ? e.message : String(e) }, `Couldn't read UniFi ${what} for the panel`)
      return null
    }
  }
  return ctx.cache.getOrSet(EXTRAS, EXTRAS_TTL_MS, async () => ({
    devices: await part('devices', async () => (await get(ctx, 'stat/device', devices)).data),
    clients: await part('clients', async () => (await get(ctx, 'stat/sta', clients)).data),
    sysinfo: await part('system info', async () => (await get(ctx, 'stat/sysinfo', sysinfo)).data[0] ?? null),
  }))
}

const KIND: Record<string, string> = {
  udm: 'Gateway',
  ugw: 'Gateway',
  uxg: 'Gateway',
  usw: 'Switch',
  uap: 'Access point',
  ubb: 'Bridge',
  uph: 'Phone',
}
/** UniFi's device states in plain words, with how worried to be. */
function deviceState(state: number | undefined): [string, PanelTone] {
  switch (state) {
    case 1:
      return ['Online', 'ok']
    case 0:
      return ['Offline', 'bad']
    case 2:
    case 7:
      return ['Adopting', 'warn']
    case 4:
      return ['Updating', 'warn']
    case 5:
      return ['Provisioning', 'warn']
    case 6:
      return ['Heartbeat missed', 'warn']
    case 9:
      return ['Adoption failed', 'bad']
    case 10:
    case 11:
      return ['Isolated', 'bad']
    default:
      return ['Unknown', 'muted']
  }
}
const isGateway = (d: Device) => ['udm', 'ugw', 'uxg'].includes(d.type ?? '')
const hottest = (d: Device | undefined) => {
  const t = (d?.temperatures ?? []).map((x) => x.value).filter((v): v is number => typeof v === 'number')
  return t.length ? Math.max(...t) : num(d?.general_temperature)
}

type Health = z.output<typeof subsystem>

function buildPanel(h: { wan?: Health; www?: Health }, extras: Extras, fields: Record<string, number | string | null>): Panel {
  const { wan, www } = h
  const gw = extras.devices?.find(isGateway)
  const sections: PanelSection[] = []

  const gatewayStats: PanelStat[] = [
    { label: 'CPU', value: fields.gateway_cpu ?? null, format: 'percent' },
    { label: 'Memory', value: fields.gateway_mem ?? null, format: 'percent' },
    ...(fields.gateway_temp != null ? [{ label: 'Temperature', value: fields.gateway_temp, format: 'celsius' as const }] : []),
    { label: 'Uptime', value: fields.uptime ?? null, format: 'duration' },
  ]
  const fw = gw?.version ?? wan?.gw_version
  if (fw)
    gatewayStats.push({
      label: 'Firmware',
      value: fw,
      format: 'text',
      ...(gw?.upgradable ? { tone: 'warn' as const, note: 'Update available' } : {}),
    })
  if (extras.sysinfo?.version)
    gatewayStats.push({
      label: 'Network app',
      value: extras.sysinfo.version,
      format: 'text',
      ...(extras.sysinfo.update_available ? { tone: 'warn' as const, note: 'Update available' } : {}),
    })
  sections.push({
    kind: 'stats',
    title: gw?.name ?? wan?.gw_name ?? 'Gateway',
    summary: gw?.model ? `Gateway, model ${gw.model}` : 'Gateway',
    stats: gatewayStats,
  })
  sections.push({ kind: 'chart', title: 'Gateway load', history: ['gateway_cpu', 'gateway_mem'], style: 'line' })

  const wanStats = wan?.uptime_stats?.WAN
  const internet: PanelStat[] = [
    {
      label: 'WAN',
      value: fields.wan ?? null,
      format: 'text',
      ...(fields.wan ? { tone: fields.wan === 'Up' ? ('ok' as const) : ('bad' as const) } : {}),
    },
    { label: 'Ping', value: fields.latency ?? null, format: 'number', unit: 'ms' },
  ]
  if (num(wanStats?.availability) != null)
    internet.push({ label: 'Availability', value: num(wanStats?.availability), format: 'percent' })
  if (num(www?.drops) != null) internet.push({ label: 'Drops', value: num(www?.drops), format: 'integer' })
  if ((www?.speedtest_lastrun ?? 0) > 0) {
    internet.push({ label: 'Speed test down', value: (www?.xput_down ?? 0) * 1e6, format: 'bitsPerSecond' })
    internet.push({ label: 'Speed test up', value: (www?.xput_up ?? 0) * 1e6, format: 'bitsPerSecond' })
    internet.push({ label: 'Last speed test', value: www!.speedtest_lastrun!, format: 'timestamp' })
  }
  sections.push({ kind: 'stats', title: 'Internet', stats: internet })

  const monitors = [...(wanStats?.monitors ?? []), ...(wanStats?.alerting_monitors ?? [])]
  const seen = new Set<string>()
  const checkRows: PanelRow[] = []
  for (const m of monitors) {
    const target = typeof m.target === 'string' ? m.target : null
    const type = typeof m.type === 'string' ? m.type.toUpperCase() : null
    if (!target || seen.has(`${type}:${target}`)) continue
    seen.add(`${type}:${target}`)
    const avail = num(m.availability)
    checkRows.push({
      cells: [target, type, num(m.latency_average), avail],
      ...(avail != null && avail < 99 ? { tone: 'warn' as const } : {}),
    })
  }
  if (checkRows.length)
    sections.push({
      kind: 'table',
      title: 'Internet checks',
      summary: `What UniFi pings to judge the connection${num(wanStats?.latency_average) != null ? `, ${num(wanStats?.latency_average)} ms on average` : ''}`,
      columns: [
        { label: 'Target' },
        { label: 'Check' },
        { label: 'Ping', format: 'number', unit: 'ms' },
        { label: 'Available', format: 'percent' },
      ],
      rows: checkRows,
    })

  sections.push({ kind: 'chart', title: 'Internet throughput', history: ['wan_down', 'wan_up'], style: 'area' })
  sections.push({ kind: 'chart', title: 'Ping', history: ['latency'], style: 'line' })

  if (extras.devices?.length) {
    const sorted = [...extras.devices].sort(
      (a, b) =>
        Number(isGateway(b)) - Number(isGateway(a)) || (a.type ?? '').localeCompare(b.type ?? '') || (a.name ?? '').localeCompare(b.name ?? ''),
    )
    const rows = sorted.map((d): PanelRow => {
      const [state, tone] = deviceState(d.state)
      return {
        cells: [
          d.name ?? d.model ?? 'Unnamed',
          `${KIND[d.type ?? ''] ?? 'Device'}${d.model ? ` (${d.model})` : ''}`,
          state,
          num(d.num_sta),
          d.upgradable ? `${d.version ?? '?'}, update available` : (d.version ?? null),
          d.state === 1 ? num(d.uptime) : null,
        ],
        tone: tone === 'ok' && d.upgradable ? 'warn' : tone,
      }
    })
    const offline = sorted.filter((d) => d.state !== 1).length
    sections.push({
      kind: 'table',
      title: 'Devices',
      summary: `${sorted.length} device${sorted.length === 1 ? '' : 's'}, ${offline ? `${offline} not online` : 'all online'}`,
      wide: true,
      columns: [
        { label: 'Name' },
        { label: 'Kind' },
        { label: 'Status' },
        { label: 'Clients', format: 'integer' },
        { label: 'Firmware' },
        { label: 'Uptime', format: 'duration' },
      ],
      rows,
    })
  }

  if (extras.clients?.length) {
    const by = new Map<string, { wired: number; wifi: number }>()
    for (const c of extras.clients) {
      const name = c.network ?? c.essid ?? 'Other'
      const e = by.get(name) ?? { wired: 0, wifi: 0 }
      if (c.is_wired) e.wired++
      else e.wifi++
      by.set(name, e)
    }
    const rows = [...by.entries()]
      .sort((a, b) => b[1].wired + b[1].wifi - (a[1].wired + a[1].wifi) || a[0].localeCompare(b[0]))
      .map(([name, e]): PanelRow => ({ cells: [name, e.wired, e.wifi, e.wired + e.wifi] }))
    sections.push({
      kind: 'table',
      title: 'Clients by network',
      summary: `${extras.clients.length} connected`,
      wide: true,
      columns: [{ label: 'Network' }, { label: 'Wired', format: 'integer' }, { label: 'Wi-Fi', format: 'integer' }, { label: 'Total', format: 'integer' }],
      rows,
    })
  }

  return { sections }
}

export default defineIntegration({
  type: 'unifi',
  name: 'UniFi',
  icon: iconPath('unifi'),
  category: 'network',
  docsUrl: 'https://ui.com',
  options,
  secrets: ['username', 'password'],
  fields: {
    uptime: { label: 'Uptime', format: 'duration', description: "The gateway's uptime" },
    wan: { label: 'WAN', format: 'text', description: 'Up or Down' },
    wired_clients: { label: 'Wired', format: 'integer', description: 'Wired clients' },
    wifi_clients: { label: 'Wi-Fi', format: 'integer', description: 'Wi-Fi clients' },
    wan_down: { label: 'WAN down', format: 'bitsPerSecond' },
    wan_up: { label: 'WAN up', format: 'bitsPerSecond' },
    lan_down: { label: 'LAN down', format: 'bitsPerSecond', description: 'What wired and Wi-Fi devices download' },
    lan_up: { label: 'LAN up', format: 'bitsPerSecond' },
    latency: { label: 'Ping', format: 'number', unit: 'ms', description: 'Latency to the internet' },
    devices_online: { label: 'Online', format: 'integer', description: 'Wired and Wi-Fi clients together' },
    gateway_cpu: { label: 'Gateway CPU', format: 'percent' },
    gateway_mem: { label: 'Gateway memory', format: 'percent' },
    gateway_temp: { label: 'Gateway temp', format: 'celsius', description: 'The hottest sensor the gateway reports' },
    devices_offline: { label: 'Offline', format: 'integer', description: 'UniFi devices (APs, switches) not online' },
    updates: { label: 'Updates', format: 'integer', description: 'UniFi devices with a firmware update waiting' },
  },
  defaultFields: ['uptime', 'wan', 'wired_clients', 'wifi_clients'],
  history: {
    wan_down: { aggregate: 'avg' },
    wan_up: { aggregate: 'avg' },
    latency: { aggregate: 'avg' },
    devices_online: { aggregate: 'max' },
    gateway_cpu: { aggregate: 'avg' },
    gateway_mem: { aggregate: 'avg' },
    gateway_temp: { aggregate: 'avg' },
  },
  cacheTtlMs: 10_000,
  async test(ctx) {
    const s = await get(ctx, 'stat/sysinfo', sysinfo)
    const v = s.data[0]?.version
    return { ok: true, message: `Connected to UniFi Network${v ? ` ${v}` : ''}`, ...(v ? { version: v } : {}) }
  },
  async fetchStats(ctx) {
    const h = await get(ctx, 'stat/health', health)
    const sub = (name: string) => h.data.find((x) => x.subsystem === name)
    const wan = sub('wan')
    const www = sub('www')
    const lan = sub('lan')
    const wlan = sub('wlan')
    const gwUptime = Number(wan?.['gw_system-stats']?.uptime)
    const wired = n(lan?.num_user)
    const wifi = n(wlan?.num_user)
    const wanUp = wan ? wan.status === 'ok' : null
    const extras = await readExtras(ctx)
    const gw = extras.devices?.find(isGateway)
    const fields = {
      uptime: Number.isFinite(gwUptime) ? gwUptime : n(www?.uptime),
      wan: wanUp === null ? null : wanUp ? 'Up' : 'Down',
      wired_clients: wired,
      wifi_clients: wifi,
      wan_down: bits(wan?.['rx_bytes-r']),
      wan_up: bits(wan?.['tx_bytes-r']),
      lan_down: bits(lan?.['tx_bytes-r'], wlan?.['tx_bytes-r']),
      lan_up: bits(lan?.['rx_bytes-r'], wlan?.['rx_bytes-r']),
      latency: n(www?.latency),
      devices_online: wired === null && wifi === null ? null : (wired ?? 0) + (wifi ?? 0),
      gateway_cpu: num(wan?.['gw_system-stats']?.cpu) ?? num(gw?.['system-stats']?.cpu),
      gateway_mem: num(wan?.['gw_system-stats']?.mem) ?? num(gw?.['system-stats']?.mem),
      gateway_temp: hottest(gw),
      devices_offline: extras.devices ? extras.devices.filter((d) => d.state !== 1).length : null,
      updates: extras.devices ? extras.devices.filter((d) => d.upgradable).length : null,
    }
    const offline = (extras.devices ?? []).filter((d) => d.state !== 1).map((d) => d.name ?? d.model ?? 'unnamed')
    const detail =
      wanUp === false
        ? 'The internet connection (WAN) is down'
        : offline.length
          ? `${offline.length === 1 ? 'A UniFi device is' : `${offline.length} UniFi devices are`} not online: ${offline.join(', ')}`
          : undefined
    return {
      status: detail ? 'degraded' : 'up',
      fields,
      ...(detail ? { detail } : {}),
      data: {
        throughputPanel: ctx.options.throughputPanel,
        throughput: {
          wanDown: fields.wan_down,
          wanUp: fields.wan_up,
          lanDown: fields.lan_down,
          lanUp: fields.lan_up,
          latency: fields.latency,
          devicesOnline: fields.devices_online,
        },
        panel: buildPanel({ wan, www }, extras, fields),
      },
    }
  },
})
