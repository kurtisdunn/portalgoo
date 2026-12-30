/**
 * Disk health, software RAID and GPUs from a host's snapshot (SPEC.md "What it collects": smart.*, raid.*, gpu.*).
 * One reading of the agent's keys for the machine view, the health row's `mounts` card and search, so they all
 * agree on what "failing" means.
 */
import type { ServiceStatus } from './status'

export interface DiskHealth {
  /** Key segment: sda, nvme0, disk0, mmcblk0. */
  key: string
  model?: string
  status: ServiceStatus
  /** Plain words: "Healthy", "SMART check failed", "8 reallocated sectors". */
  words: string
  temp?: number
  wearPercent?: number
  powerOnHours?: number
  reallocated?: number
  pending?: number
  mediaErrors?: number
}

export interface RaidHealth {
  name: string
  state: string
  status: ServiceStatus
  words: string
  syncPercent?: number
}

export interface GpuReading {
  id: string
  name?: string
  percent?: number
  memUsed?: number
  memTotal?: number
  powerWatts?: number
  temp?: number
}

/** SSD wear at or past this is worth a warning. */
export const WEAR_WARN = 90

const segments = (keys: string[], prefix: string) => {
  const out = new Set<string>()
  const re = new RegExp(`^${prefix}\\.(.+)\\.[a-z_]+$`)
  for (const k of keys) {
    const m = re.exec(k)
    if (m) out.add(m[1]!)
  }
  return [...out].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

export function diskHealth(metrics: Record<string, number>, states: Record<string, string>): DiskHealth[] {
  const keys = [...Object.keys(metrics), ...Object.keys(states)].filter((k) => k.startsWith('smart.'))
  return segments(keys, 'smart').map((key) => {
    const n = (s: string) => metrics[`smart.${key}.${s}`]
    const d: DiskHealth = {
      key,
      model: states[`smart.${key}.model`],
      status: 'up',
      words: 'Healthy',
      temp: n('temp'),
      wearPercent: n('wear_percent'),
      powerOnHours: n('power_on_hours'),
      reallocated: n('reallocated'),
      pending: n('pending'),
      mediaErrors: n('media_errors'),
    }
    const healthy = n('healthy')
    const problems: string[] = []
    if ((d.reallocated ?? 0) > 0) problems.push(plural(d.reallocated!, 'reallocated sector'))
    if ((d.pending ?? 0) > 0) problems.push(plural(d.pending!, 'pending sector'))
    if ((d.mediaErrors ?? 0) > 0) problems.push(plural(d.mediaErrors!, 'media error'))
    if ((d.wearPercent ?? 0) >= WEAR_WARN) problems.push(`${Math.round(d.wearPercent!)}% worn`)
    if (healthy === 0 || states[`smart.${key}.status`] === 'failed') {
      d.status = 'down'
      d.words = ['SMART check failed', ...problems].join(', ')
    } else if (problems.length) {
      d.status = 'degraded'
      d.words = problems.join(', ')
    } else if (healthy == null) {
      d.status = 'unknown'
      d.words = d.wearPercent != null ? `${Math.round(d.wearPercent)}% worn` : 'No verdict'
      if (d.wearPercent != null) d.status = 'up'
    }
    return d
  })
}

const RAID_WORDS: Record<string, string> = {
  clean: 'Clean',
  degraded: 'Degraded',
  recovering: 'Rebuilding',
  resyncing: 'Resyncing',
  reshaping: 'Reshaping',
  checking: 'Checking',
  inactive: 'Inactive',
}

export function raidHealth(metrics: Record<string, number>, states: Record<string, string>): RaidHealth[] {
  const keys = [...Object.keys(metrics), ...Object.keys(states)].filter((k) => k.startsWith('raid.'))
  return segments(keys, 'raid').map((name) => {
    const state = states[`raid.${name}.state`] ?? (metrics[`raid.${name}.degraded`] ? 'degraded' : 'clean')
    const sync = metrics[`raid.${name}.sync_percent`]
    const degraded = metrics[`raid.${name}.degraded`] === 1 || state === 'degraded' || state === 'inactive'
    let words = RAID_WORDS[state] ?? state
    if (sync != null) words += `, ${sync.toFixed(1)}%`
    const status: ServiceStatus =
      state === 'inactive' || (degraded && state !== 'recovering') ? 'down' : degraded ? 'degraded' : 'up'
    return { name, state, status, words, syncPercent: sync }
  })
}

export function gpus(metrics: Record<string, number>, states: Record<string, string>): GpuReading[] {
  const keys = [...Object.keys(metrics), ...Object.keys(states)].filter((k) => k.startsWith('gpu.'))
  return segments(keys, 'gpu').map((id) => {
    const n = (s: string) => metrics[`gpu.${id}.${s}`]
    return {
      id,
      name: states[`gpu.${id}.name`],
      percent: n('percent'),
      memUsed: n('mem_used'),
      memTotal: n('mem_total'),
      powerWatts: n('power_watts'),
      temp: n('temp'),
    }
  })
}

/** Why there's no disk health for a host, from the agent's `agent.smart` state, or null when there's nothing to say. */
export function smartNote(states: Record<string, string>): string | null {
  switch (states['agent.smart']) {
    case 'not installed':
      return 'Install smartmontools on this host for disk health.'
    case 'no access':
      return "The agent isn't allowed to read disk health. Run it as root or give it the disk group (Linux), or full disk access (macOS)."
    default:
      return null
  }
}
