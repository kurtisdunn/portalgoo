/**
 * What a fleet card and the machine view's "Now" section show for a host, from its snapshot (SPEC.md "Fleet row").
 * Pure code, shared by server and browser.
 *
 * `gauges` in hosts.yaml picks up to four of: cpu, ram (or mem), temp, disk (the main disk), disk:<mount>, swap,
 * battery, load. The default is cpu, ram, disk, temp.
 */
import { mountKey } from '@portalgoo/core/agent-protocol'
import { formatBytes, formatDuration, formatRelativeTime, type Format } from '@portalgoo/core/format'
import type { HostView } from '@/lib/server/hosts'

export interface Gauge {
  key: string
  label: string
  /** 0 to 100 for percentages; °C for temperature. */
  value: number | null
  max: number
  format: Format
  thresholds?: 'percent' | 'celsius'
  /** "212 GB free of 500 GB". */
  caption?: string
}

export const DEFAULT_GAUGES = ['cpu', 'ram', 'disk', 'temp']

/** The host's main disk: `/` when there is one, else the largest. */
export function mainDisk(metrics: Record<string, number>): string | null {
  const mounts = Object.keys(metrics)
    .map((k) => /^disk\.(.+)\.total$/.exec(k)?.[1])
    .filter((m): m is string => !!m)
  if (!mounts.length) return null
  if (mounts.includes('/')) return '/'
  return mounts.sort((a, b) => (metrics[`disk.${b}.total`] ?? 0) - (metrics[`disk.${a}.total`] ?? 0))[0]!
}

const pct = (used: number | undefined, total: number | undefined) =>
  used != null && total != null && total > 0 ? (used / total) * 100 : null

export function diskGauge(
  metrics: Record<string, number>,
  mount: string,
  label = mount === '/' ? 'Disk' : mount,
): Gauge {
  // hosts.yaml names the mount as it is ("/Volumes/Decoy HDD"); the agent's keys use its mountKey form.
  const k = mountKey(mount)
  const total = metrics[`disk.${k}.total`]
  const used = metrics[`disk.${k}.used`]
  const free = metrics[`disk.${k}.free`] ?? (total != null && used != null ? total - used : undefined)
  return {
    key: `disk:${mount}`,
    label,
    value: pct(used, total),
    max: 100,
    format: 'percent',
    thresholds: 'percent',
    caption: total != null && free != null ? `${formatBytes(free)} free of ${formatBytes(total)}` : undefined,
  }
}

export function gaugeFor(name: string, metrics: Record<string, number>, cores?: number): Gauge | null {
  const m = metrics
  switch (name) {
    case 'cpu':
      return {
        key: 'cpu',
        label: 'CPU',
        value: m['cpu.percent'] ?? null,
        max: 100,
        format: 'percent',
        thresholds: 'percent',
      }
    case 'ram':
    case 'mem': {
      const total = m['mem.total']
      const used =
        m['mem.used'] ?? (total != null && m['mem.available'] != null ? total - m['mem.available'] : undefined)
      return {
        key: 'ram',
        label: 'RAM',
        value: pct(used, total),
        max: 100,
        format: 'percent',
        thresholds: 'percent',
        caption: used != null && total != null ? `${formatBytes(used)} of ${formatBytes(total)}` : undefined,
      }
    }
    case 'temp':
      return {
        key: 'temp',
        label: 'Temp',
        value: m['temp.cpu'] ?? null,
        max: 100,
        format: 'celsius',
        thresholds: 'celsius',
      }
    case 'swap': {
      const total = m['swap.total']
      return {
        key: 'swap',
        label: 'Swap',
        value: pct(m['swap.used'], total),
        max: 100,
        format: 'percent',
        thresholds: 'percent',
      }
    }
    case 'battery':
      return { key: 'battery', label: 'Battery', value: m['battery.percent'] ?? null, max: 100, format: 'percent' }
    case 'load':
      return {
        key: 'load',
        label: 'Load',
        value: m['cpu.load5'] ?? null,
        max: Math.max(1, cores ?? 1),
        format: 'number',
      }
    case 'disk': {
      const d = mainDisk(m)
      return d ? diskGauge(m, d) : { key: 'disk', label: 'Disk', value: null, max: 100, format: 'percent' }
    }
    default:
      if (name.startsWith('disk:')) return diskGauge(m, name.slice(5))
      return null
  }
}

export function hostGauges(host: Pick<HostView, 'gauges' | 'snapshot'>): Gauge[] {
  const metrics = host.snapshot?.metrics ?? {}
  const cores = host.snapshot?.inventory?.cores
  return (host.gauges?.length ? host.gauges : DEFAULT_GAUGES)
    .slice(0, 4)
    .map((g) => gaugeFor(g, metrics, cores))
    .filter((g): g is Gauge => !!g)
}

/** "Debian 12, Intel N100, 4 cores, 16 GB" from the inventory, skipping what's missing. */
export function hardwareLine(host: Pick<HostView, 'snapshot'>): string {
  const inv = host.snapshot?.inventory
  if (!inv) return ''
  return [
    [inv.os, inv.osVersion].filter(Boolean).join(' '),
    inv.cpuModel,
    inv.cores ? `${inv.cores} cores` : undefined,
    inv.memTotal ? formatBytes(inv.memTotal) : undefined,
  ]
    .filter(Boolean)
    .join(', ')
}

/** The card's details line: hardware, or for agentless hosts the ping time, then when it was last heard from. */
export function detailsLine(host: HostView, now: number): string {
  const parts: string[] = []
  if (!host.agent) {
    const p = host.snapshot?.ping
    if (p?.rttMs != null) parts.push(`Ping ${Math.round(p.rttMs)} ms`)
    else parts.push('Watched by ping')
  } else {
    const hw = hardwareLine(host)
    if (hw) parts.push(hw)
  }
  if (host.state !== 'up' && host.lastSeen) parts.push(`last seen ${formatRelativeTime(host.lastSeen, now)}`)
  return parts.join(', ')
}

export function uptimeWords(host: Pick<HostView, 'snapshot'>): string | null {
  const s = host.snapshot?.metrics['uptime.seconds']
  return s != null ? formatDuration(s) : null
}

type Read = (key: string) => number | null

const memUsed = (g: Read) => {
  const used = g('mem.used')
  if (used != null) return used
  const t = g('mem.total')
  const a = g('mem.available')
  return t != null && a != null ? Math.max(0, t - a) : null
}
const memCached = (g: Read) => {
  const t = g('mem.total')
  const u = memUsed(g)
  const c = g('mem.cached')
  return c == null ? null : t != null && u != null ? Math.min(c, Math.max(0, t - u)) : c
}

/**
 * Memory split into parts that add up to the total, for the stacked chart. `mem.available` can't be one of them: it
 * already counts the cache the system would give back. Used is the gauge's number, so the two agree.
 */
export const memoryParts = {
  used: memUsed,
  cached: memCached,
  free: (g: Read) => {
    const t = g('mem.total')
    const u = memUsed(g)
    return t == null || u == null ? null : Math.max(0, t - u - (memCached(g) ?? 0))
  },
}
