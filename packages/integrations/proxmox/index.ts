/**
 * Proxmox VE, through its REST API (https://pve.proxmox.com/pve-docs/api-viewer/) with an API token. One call,
 * /cluster/resources, gives every node, guest and storage of the cluster (or the single node). The token needs the
 * PVEAuditor role on `/` (read-only); create it under Datacenter > Permissions > API Tokens and untick "Privilege
 * Separation" or give the token the role itself.
 */
import { defineIntegration, secretOption, type Ctx } from '@portalgoo/core/integration'
import type { PanelRow } from '@portalgoo/core/panel'
import { z } from 'zod'
import { connected, endpoint, getJson, sum, tlsInit, verifyTlsOption } from '../src/lib'
import { iconPath } from '../src/icons'

const APP = 'Proxmox'

const options = z.object({
  url: z.string().url().describe('Address of the Proxmox web interface, like https://pve.example.home:8006'),
  tokenId: z
    .string()
    .regex(/^[^@\s]+@[^!\s]+![^\s]+$/, 'Looks like user@realm!name, for example portalgoo@pve!dashboard')
    .describe('API token ID: user@realm!name'),
  tokenSecret: secretOption('API token secret (the UUID shown once when the token is made)'),
  verifyTls: verifyTlsOption,
})
type ProxmoxCtx = Ctx<typeof options, 'tokenSecret'>

const resource = z.object({
  type: z.string(),
  id: z.string(),
  node: z.string().optional(),
  name: z.string().optional(),
  storage: z.string().optional(),
  status: z.string().optional(),
  template: z.union([z.number(), z.boolean()]).optional(),
  shared: z.union([z.number(), z.boolean()]).optional(),
  cpu: z.number().optional(),
  maxcpu: z.number().optional(),
  mem: z.number().optional(),
  maxmem: z.number().optional(),
  disk: z.number().optional(),
  maxdisk: z.number().optional(),
})
const resources = z.object({ data: z.array(resource) })
type Resource = z.output<typeof resource>

const call = <S extends z.ZodType>(ctx: ProxmoxCtx, path: string, schema: S) =>
  getJson(ctx, APP, endpoint(ctx.options.url, `api2/json/${path}`), schema, {
    headers: { authorization: `PVEAPIToken=${ctx.options.tokenId}=${ctx.secrets.tokenSecret}` },
    credential: 'token',
    ...tlsInit(ctx.options.verifyTls),
  })

const pct = (used: number, total: number) => (total > 0 ? (used / total) * 100 : null)
const isTemplate = (r: Resource) => r.template === 1 || r.template === true

/** Shared storage (NFS, Ceph) is listed once per node: count it once. */
function storageTotals(list: Resource[]) {
  const seen = new Set<string>()
  let used = 0
  let total = 0
  for (const s of list) {
    if (s.type !== 'storage' || s.status !== 'available' || !s.maxdisk) continue
    const key = s.shared === 1 || s.shared === true ? `shared:${s.storage}` : s.id
    if (seen.has(key)) continue
    seen.add(key)
    used += s.disk ?? 0
    total += s.maxdisk
  }
  return { used, total }
}

export default defineIntegration({
  type: 'proxmox',
  name: 'Proxmox VE',
  icon: iconPath('proxmox'),
  category: 'system',
  docsUrl: 'https://www.proxmox.com/en/proxmox-virtual-environment',
  options,
  secrets: ['tokenSecret'],
  fields: {
    nodes: { label: 'Nodes', format: 'text', description: 'Nodes online of all nodes: "2/3"' },
    vms: { label: 'VMs', format: 'integer', description: 'Virtual machines running' },
    containers: { label: 'LXC', format: 'integer', description: 'LXC containers running' },
    cpu: { label: 'CPU', format: 'percent', description: 'CPU used across the online nodes' },
    ram: { label: 'RAM', format: 'percent', description: 'Memory used across the online nodes' },
    storage: { label: 'Storage', format: 'percent', description: 'Space used on available storage' },
    guests_stopped: { label: 'Stopped', format: 'integer', description: 'Guests not running (templates left out)' },
  },
  defaultFields: ['nodes', 'vms', 'containers', 'cpu'],
  history: {
    cpu: { aggregate: 'avg' },
    ram: { aggregate: 'avg' },
    vms: { aggregate: 'max', label: 'VMs running' },
    containers: { aggregate: 'max', label: 'LXC running' },
  },
  async test(ctx) {
    const v = await call(ctx, 'version', z.object({ data: z.object({ version: z.string() }) }))
    return connected(`${APP} VE`, v.data.version)
  },
  async fetchStats(ctx) {
    const { data } = await call(ctx, 'cluster/resources', resources)
    const nodes = data.filter((r) => r.type === 'node')
    const online = nodes.filter((n) => n.status === 'online')
    const guests = data.filter((r) => (r.type === 'qemu' || r.type === 'lxc') && !isTemplate(r))
    const running = (t: string) => guests.filter((g) => g.type === t && g.status === 'running').length
    const cores = sum(online.map((n) => n.maxcpu))
    const cpu = cores > 0 ? (sum(online.map((n) => (n.cpu ?? 0) * (n.maxcpu ?? 0))) / cores) * 100 : null
    const ram = pct(sum(online.map((n) => n.mem)), sum(online.map((n) => n.maxmem)))
    const st = storageTotals(data)
    const offline = nodes.filter((n) => n.status !== 'online').map((n) => n.node ?? n.id)

    const rows: PanelRow[] = guests
      .sort((a, b) => (a.status === b.status ? (a.name ?? '').localeCompare(b.name ?? '') : a.status === 'running' ? -1 : 1))
      .slice(0, 50)
      .map((g) => ({
        cells: [
          g.name ?? g.id,
          g.type === 'qemu' ? 'VM' : 'LXC',
          g.node ?? null,
          g.status ?? null,
          g.status === 'running' && g.cpu != null ? g.cpu * 100 : null,
          g.status === 'running' ? (g.mem ?? null) : null,
        ],
        tone: g.status === 'running' ? 'ok' : 'muted',
      }))

    return {
      status: offline.length ? 'degraded' : 'up',
      ...(offline.length ? { detail: `${offline.length === 1 ? 'Node' : 'Nodes'} offline: ${offline.join(', ')}` } : {}),
      fields: {
        nodes: `${online.length}/${nodes.length}`,
        vms: running('qemu'),
        containers: running('lxc'),
        cpu,
        ram,
        storage: pct(st.used, st.total),
        guests_stopped: guests.filter((g) => g.status !== 'running').length,
      },
      data: {
        panel: {
          sections: [
            { kind: 'chart', title: 'Cluster load', history: ['cpu', 'ram'], style: 'line' },
            {
              kind: 'table',
              title: 'Guests',
              summary: `${running('qemu')} VMs and ${running('lxc')} containers running of ${guests.length}`,
              wide: true,
              columns: [
                { label: 'Name' },
                { label: 'Type' },
                { label: 'Node' },
                { label: 'State' },
                { label: 'CPU', format: 'percent' },
                { label: 'RAM', format: 'bytes' },
              ],
              rows,
            },
          ],
        },
      },
    }
  },
})
