'use client'

/**
 * The machine view (SPEC.md "The machine view"): a header with summary chips and the expandable health card, then tabs.
 * Overview pairs "Right now" (four metric cards and what runs here) with Trends (one chart, picked from a list, with a
 * notice when it shows something worth a look); the other tabs hold containers, storage, every chart, uptime and jobs,
 * and apps. Tabs with nothing in them don't show. The range switch (kept in the URL) applies to every tab.
 * Used inside the dialog/drawer and on the full /hosts/:id page.
 */
import { formatDate, formatRelativeTime, formatValue } from '@portalgoo/core/format'
import { mountKey } from '@portalgoo/core/agent-protocol'
import { diskHealth, gpus, raidHealth, smartNote } from '@portalgoo/core/hardware'
import { gaugeTone, inScheduleWindow, THRESHOLDS } from '@portalgoo/core/status'
import {
  ChartCard,
  Heatmap,
  HeatmapTable,
  HBarList,
  Sparkline,
  StatusStrip,
  describeCell,
  type SeriesSpec,
} from '@portalgoo/ui'
import {
  availability,
  containersIn,
  foldOther,
  formatWhen,
  hasData,
  hourByWeekday,
  mountsIn,
  projectFull,
  RANGE_NAMES,
  seriesStats,
  statusCells,
  summarise,
  toRows,
  type RangeName,
  type TimeRow,
} from '@portalgoo/ui/series'
import { ArrowDown, ArrowUp, ExternalLink } from 'lucide-react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useMemo, useState, useTransition } from 'react'
import { StatusDot } from '@/components/status-dot'
import { ConfigIcon } from '@/components/icon'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { LiveTile } from '@/components/dashboard/tile'
import { DiskHealthSection, GpuSection } from './hardware-sections'
import { RestartButton, WakeButton } from './host-actions'
import { IntegrationPanels } from './integration-panels'
import {
  HealthSummary,
  HostChips,
  RightNow,
  RunningHere,
  TrendCard,
  Trends,
  type MetricCardData,
  type Tone,
  type TrendView,
} from './machine-overview'
import { useEvents, useHosts, useRuns, useSeries } from '@/hooks/use-hosts'
import { BackupsCard } from './backups-card'
import type { ResolvedTile } from '@/lib/dashboard-layout'
import { diskGauge, hardwareLine, hostGauges, memoryParts } from '@/lib/host-gauges'
import type { HostsResponse, HostView } from '@/lib/server/hosts'
import { radioKeyDown } from '@/lib/radio-keys'
import { cn } from '@/lib/utils'

const RANGE_WORDS: Record<RangeName, string> = {
  '1h': 'the last hour',
  '24h': 'the last 24 hours',
  '7d': 'the last 7 days',
  '30d': 'the last 30 days',
  '1y': 'the last year',
}

const CORE_KEYS = [
  'cpu.percent',
  'cpu.load1',
  'cpu.load5',
  'mem.total',
  'mem.used',
  'mem.cached',
  'mem.available',
  'temp.cpu',
  'net.rx_bps',
  'net.tx_bps',
  'diskio.read_bps',
  'diskio.write_bps',
  'battery.percent',
  'battery.on_ac',
]

export interface MachineViewProps {
  hostId: string
  range: RangeName
  initial: HostsResponse
  /** Tiles of integration instances that run on this host (`host:` on the instance). */
  tiles: ResolvedTile[]
  pollMs: number
  /** h1 on the machine's own page; h2 inside the dialog over the dashboard. */
  headingLevel?: 'h1' | 'h2'
  /** Admins see Wake and Restart. */
  admin?: boolean
  /** Inside the dialog: header strip and tab bar on the card colour, content on the page background. */
  framed?: boolean
}

export function RangeSwitch({ range }: { range: RangeName }) {
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const [pending, start] = useTransition()
  const pick = (r: RangeName) => {
    const next = new URLSearchParams(params)
    next.set('range', r)
    start(() => router.replace(`${pathname}?${next}`, { scroll: false }))
  }
  return (
    <div
      role="radiogroup"
      aria-label="Time range for every chart"
      aria-busy={pending}
      className={cn('bg-muted inline-flex self-start rounded-lg p-0.5', pending && 'opacity-70')}
      onKeyDown={(e) => radioKeyDown(e, RANGE_NAMES, range, pick)}
    >
      {RANGE_NAMES.map((r) => (
        <button
          key={r}
          type="button"
          role="radio"
          aria-checked={r === range}
          tabIndex={r === range ? 0 : -1}
          onClick={() => pick(r)}
          className={cn(
            'min-h-11 min-w-11 cursor-pointer rounded-md px-2.5 text-sm tabular-nums transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none sm:min-h-8',
            r === range ? 'bg-background text-foreground shadow-xs' : 'text-foreground/70 hover:text-foreground',
          )}
        >
          {r}
        </button>
      ))}
    </div>
  )
}

function asleepTest(host: HostView): (ts: number) => boolean {
  if (host.schedule?.sleepsOnIdle) return () => true
  const windows = host.schedule?.asleep
  if (!windows?.length) return () => false
  return (ts) => inScheduleWindow(windows, ts).inside
}

function ContainersSection({
  rows,
  names,
  states,
  range,
  restartOn,
  actions,
  now,
}: {
  rows: TimeRow[]
  names: string[]
  states: Record<string, string>
  range: RangeName
  /** Host id when an admin may restart containers here (the agent takes restarts). */
  restartOn?: string
  /** Recent action events on the host, newest first. */
  actions: { ts: number; data?: unknown }[]
  now: number
}) {
  const [sort, setSort] = useState<{ by: 'name' | 'cpu' | 'ram'; dir: 1 | -1 }>({ by: 'cpu', dir: -1 })
  const items = names.map((n) => {
    const cpu = seriesStats(rows, `${n}.cpu`)?.last ?? null
    const ram = seriesStats(rows, `${n}.ram`)?.last ?? null
    return {
      name: n,
      cpu,
      ram,
      state: states[`container.${n}.state`] ?? 'unknown',
      spark: rows.map((r) => r[`${n}.cpu`] ?? null),
    }
  })
  const sorted = [...items].sort((a, b) => {
    const v = (x: (typeof items)[number]) => (sort.by === 'name' ? x.name : (x[sort.by] ?? -1))
    const av = v(a)
    const bv = v(b)
    return (av < bv ? -1 : av > bv ? 1 : 0) * sort.dir
  })
  const top = [...items]
    .filter((i) => i.cpu != null)
    .sort((a, b) => (b.cpu ?? 0) - (a.cpu ?? 0))
    .slice(0, 8)
  // Against 100%, so a quiet container shows a short bar rather than a full one.
  const maxCpu = Math.max(100, ...top.map((t) => t.cpu ?? 0))
  const head = (by: 'name' | 'cpu' | 'ram', label: string, right = false) => (
    <th
      scope="col"
      aria-sort={sort.by === by ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}
      className={cn('px-3 py-1.5 font-medium', right ? 'text-right' : 'text-left')}
    >
      <button
        type="button"
        className="hover:text-foreground inline-flex min-h-8 items-center gap-1 rounded focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        onClick={() => setSort((s) => ({ by, dir: s.by === by ? (-s.dir as 1 | -1) : by === 'name' ? 1 : -1 }))}
      >
        {label}
        {sort.by === by &&
          (sort.dir === 1 ? <ArrowUp className="size-3" aria-hidden /> : <ArrowDown className="size-3" aria-hidden />)}
      </button>
    </th>
  )
  return (
    <ChartCard
      title="Containers"
      summary={`${items.filter((i) => i.state === 'running').length} of ${items.length} running`}
      className="lg:col-span-2"
    >
      {top.length > 0 && (
        <HBarList
          label="Top containers by CPU"
          thresholds={false}
          items={top.map((t) => ({
            key: t.name,
            label: t.name,
            value: t.cpu ?? 0,
            max: maxCpu,
            caption: `${formatValue(t.cpu, 'percent')} CPU`,
          }))}
        />
      )}
      <div className="relative overflow-x-auto rounded-lg border">
        <table className="w-full text-sm tabular-nums">
          <caption className="sr-only">Containers, sortable by name, CPU and memory</caption>
          <thead className="text-muted-foreground bg-muted/40 text-xs">
            <tr>
              {head('name', 'Name')}
              <th scope="col" className="px-3 py-1.5 text-left font-medium">
                State
              </th>
              {head('cpu', 'CPU', true)}
              {head('ram', 'RAM', true)}
              <th scope="col" className="px-3 py-1.5 text-left font-medium">
                CPU over {range}
              </th>
              {restartOn && (
                <th scope="col" className="px-3 py-1.5 text-right font-medium">
                  <span className="sr-only">Restart</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {sorted.map((c) => (
              <tr key={c.name} className="border-t">
                <th scope="row" className="px-3 py-1.5 text-left font-medium">
                  {c.name}
                </th>
                <td className="text-muted-foreground px-3 py-1.5">
                  <StatusDot
                    status={containerTone(c.state)}
                    word={c.state.charAt(0).toUpperCase() + c.state.slice(1)}
                    showWord
                  />
                </td>
                <td className="px-3 py-1.5 text-right">{formatValue(c.cpu, 'percent')}</td>
                <td className="px-3 py-1.5 text-right">{formatValue(c.ram, 'bytes')}</td>
                <td className="px-3 py-1.5">
                  <Sparkline values={c.spark} label={`${c.name} CPU over ${RANGE_WORDS[range]}`} />
                </td>
                {restartOn && (
                  <td className="px-1 py-1 text-right">
                    <RestartButton hostId={restartOn} container={c.name} />
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {actions.length > 0 && (
        <ul className="text-muted-foreground flex flex-col gap-0.5 text-xs">
          {actions.slice(0, 5).map((a) => {
            const d = (a.data ?? {}) as {
              kind?: string
              target?: string
              ok?: boolean
              requested?: boolean
              message?: string
              by?: string
            }
            const what =
              d.kind === 'wake' ? 'Wake sent' : `${d.kind === 'restart' ? 'Restart' : d.kind} ${d.target ?? ''}`
            const how = d.requested
              ? `asked for${d.by ? ` by ${d.by}` : ''}`
              : d.ok
                ? 'done'
                : `failed: ${d.message ?? 'no reason given'}`
            return (
              <li key={`${a.ts}-${d.kind}-${d.target}-${how}`}>
                {what}: {d.kind === 'wake' ? `by ${d.by}` : how}, {formatRelativeTime(a.ts, now)}
              </li>
            )
          })}
        </ul>
      )}
    </ChartCard>
  )
}

type TabKey = 'overview' | 'containers' | 'storage' | 'charts' | 'activity' | 'apps'

export function MachineView({
  hostId,
  range,
  initial,
  tiles,
  pollMs,
  headingLevel,
  admin = false,
  framed = false,
}: MachineViewProps) {
  const hosts = useHosts(initial)
  const data = hosts.data ?? initial
  const host = data.hosts.find((h) => h.id === hostId)
  const now = data.now
  const metrics = host?.snapshot?.metrics ?? {}
  const states = host?.snapshot?.states ?? {}
  // States too: a stopped container reports no numbers, only its state.
  const containerNames = containersIn([...Object.keys(metrics), ...Object.keys(states)])
  const mounts = mountsIn(Object.keys(metrics))
  // The tab lives in the URL next to the range, so a link or a reload opens the same view.
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const tab = (params.get('tab') ?? 'overview') as TabKey
  const setTab = (t: TabKey) => {
    const next = new URLSearchParams(params)
    if (t === 'overview') next.delete('tab')
    else next.set('tab', t)
    const q = next.toString()
    router.replace(q ? `${pathname}?${q}` : pathname, { scroll: false })
  }

  const core = useSeries(hostId, CORE_KEYS, range, !!host?.agent)
  const disks = useSeries(hostId, ['disk.*.used'], range, mounts.length > 0)
  const disks30 = useSeries(hostId, ['disk.*.used'], '30d', mounts.length > 0)
  const ctr = useSeries(hostId, ['container.*.cpu_percent', 'container.*.mem_bytes'], range, containerNames.length > 0)
  const busy = useSeries(hostId, ['cpu.percent'], '30d', !!host?.agent)
  const events = useEvents(hostId, range)
  const runs = useRuns(hostId)

  const isAsleep = host ? asleepTest(host) : () => false
  const words = RANGE_WORDS[range]

  const rows = useMemo(
    () =>
      toRows(core.data, {
        cpu: 'cpu.percent',
        load1: 'cpu.load1',
        load5: 'cpu.load5',
        temp: 'temp.cpu',
        rx: 'net.rx_bps',
        tx: 'net.tx_bps',
        read: 'diskio.read_bps',
        write: 'diskio.write_bps',
        battery: 'battery.percent',
        onAc: 'battery.on_ac',
        available: 'mem.available',
        total: 'mem.total',
        ...memoryParts,
      }),
    [core.data],
  )
  const diskRows = useMemo(
    () => toRows(disks.data, Object.fromEntries(mounts.map((m) => [m, `disk.${m}.used`]))),
    [disks.data, mounts],
  )
  const disk30Rows = useMemo(
    () => toRows(disks30.data, Object.fromEntries(mounts.map((m) => [m, `disk.${m}.used`]))),
    [disks30.data, mounts],
  )
  const ctrRows = useMemo(
    () =>
      toRows(
        ctr.data,
        Object.fromEntries(
          containerNames.flatMap((n) => [
            [`${n}.cpu`, `container.${n}.cpu_percent`],
            [`${n}.ram`, `container.${n}.mem_bytes`],
          ]),
        ),
      ),
    [ctr.data, containerNames],
  )
  const busyGrid = useMemo(() => hourByWeekday(toRows(busy.data, { cpu: 'cpu.percent' }), 'cpu'), [busy.data])

  if (!host)
    return (
      <p className="text-muted-foreground text-sm">There&apos;s no machine called &quot;{hostId}&quot; any more. It may have been removed in Settings, Machines.</p>
    )

  const Heading = headingLevel ?? 'h2'
  const gauges = hostGauges({ ...host, gauges: null })
  const cores = host.snapshot?.inventory?.cores
  const from = core.data?.from ?? now - 3600
  const to = core.data?.to ?? now
  const cells = statusCells(rows, 'cpu', range, isAsleep, from, to)
  const avail = availability(cells)
  const battMarkers = rows
    .filter((r, i) => i > 0 && r.onAc === 0 && rows[i - 1]!.onAc === 1)
    .map((r) => ({ ts: r.ts, label: 'On battery' }))

  const S = (key: string, label: string, slot?: 1 | 2 | 3 | 4 | 5): SeriesSpec => ({ key, label, slot })
  const loading = core.isPending && host.agent
  const units = Object.keys(metrics)
    .map((k) => /^unit\.(.+)\.last_run$/.exec(k)?.[1])
    .filter((u): u is string => !!u)

  // Disk growth: one series per volume (fold beyond five), and "full by" where the 30-day trend is clear.
  const { kept: growthMounts } = foldOther(
    mounts.map((m) => ({ key: m, weight: metrics[`disk.${m}.total`] ?? 0 })),
    5,
  )
  const fullBy = growthMounts
    .map((m) => ({ m: m.key, at: projectFull(disk30Rows, m.key, metrics[`disk.${m.key}.total`] ?? 0, now) }))
    .filter((x): x is { m: string; at: number } => x.at != null)
  const soon = (at: number) => at - now < 90 * 86_400

  const running = containerNames.filter((n) => states[`container.${n}.state`] === 'running').length
  const badDisks = [...diskHealth(metrics, states), ...raidHealth(metrics, states)].filter(
    (d) => d.status === 'down' || d.status === 'degraded',
  )
  const issues = [
    // Not heard from yet is the pill itself, not a problem to list.
    ...(host.state !== 'up' && host.state !== 'asleep' && host.state !== 'unknown' && host.reason ? [host.reason] : []),
    ...host.warnings.filter((w) => w !== host.reason),
    ...badDisks.map((d) => `${'key' in d ? (d.model ? `${d.model} (${d.key})` : d.key) : d.name}: ${d.words}`),
    ...(fullBy.some((f) => soon(f.at)) ? [`${fillWords(fullBy.filter((f) => soon(f.at)))} at the 30-day rate`] : []),
  ]

  // ------------------------------------------------------------------ Right now: the four gauges as cards
  const avgOver = (key: string) => seriesStats(rows, key)?.avg
  const memAvg = (() => {
    const u = avgOver('used')
    const t = metrics['mem.total']
    return u != null && t ? (u / t) * 100 : undefined
  })()
  // A gauge with no reading at all (no sensor, as on High Sierra) gets no card.
  const cards: MetricCardData[] = gauges
    .filter((g) => g.value != null)
    .map((g) => {
      const k = g.key
      if (k === 'cpu') {
        const a = avgOver('cpu')
        return { gauge: g, note: a != null ? { text: `${formatValue(a, 'percent')} avg, ${range}` } : undefined }
      }
      if (k === 'ram')
        return {
          gauge: g,
          note: memAvg != null ? { text: `${formatValue(memAvg, 'percent')} avg, ${range}` } : undefined,
        }
      if (k === 'temp') {
        const st = seriesStats(rows, 'temp')
        return {
          gauge: g,
          note: st
            ? { text: `Peak ${formatValue(st.max, 'celsius')}`, tone: toneOrNone(gaugeTone('celsius', st.max)) }
            : undefined,
        }
      }
      if (k === 'load') {
        const a = avgOver('load5')
        return {
          gauge: g,
          note:
            a != null
              ? { text: `${formatValue(a, 'number', { decimals: 2 })} avg${cores ? ` of ${cores}` : ''}` }
              : undefined,
        }
      }
      if (k === 'battery')
        return {
          gauge: g,
          note:
            metrics['battery.on_ac'] == null
              ? undefined
              : metrics['battery.on_ac'] === 1
                ? { text: 'On mains', tone: 'up' }
                : { text: 'On battery', tone: 'warn' },
        }
      if (k.startsWith('disk')) {
        const mount = k === 'disk' ? null : mountKey(k.slice(5))
        const f = fullBy.find((x) => x.m === mount)
        return {
          gauge: g,
          note: f
            ? { text: `Full by ${formatDate(f.at)}`, tone: soon(f.at) ? 'warn' : 'none' }
            : mount && hasData(disk30Rows, [mount])
              ? { text: 'Not growing', tone: 'none' }
              : undefined,
        }
      }
      return { gauge: g }
    })

  // ------------------------------------------------------------------ Trends: one chart at a time
  const stat = (key: string) => seriesStats(rows, key)
  const views: TrendView[] = []
  if (hasData(rows, ['cpu'])) {
    const st = stat('cpu')
    views.push({
      key: 'cpu',
      title: 'CPU',
      series: [S('cpu', 'CPU')],
      rows,
      format: 'percent',
      kind: 'area',
      yDomain: [0, 100],
      references: [{ y: 80, label: '80%' }],
      summary: summarise(rows, 'cpu', 'percent', range),
      notice:
        st && st.max >= THRESHOLDS.percent.down
          ? `CPU reached ${formatValue(st.max, 'percent')} at ${formatWhen(st.maxAt, range)}.`
          : null,
      label: `CPU used over ${words}`,
    })
  }
  if (hasData(rows, ['load1', 'load5'])) {
    const st = stat('load5')
    views.push({
      key: 'load',
      title: 'Load, 1 and 5 minutes',
      series: [S('load1', 'Load 1'), S('load5', 'Load 5')],
      rows,
      format: 'number',
      kind: 'line',
      references: cores ? [{ y: cores, label: `${cores} cores` }] : undefined,
      summary: summarise(rows, 'load5', 'number', range)?.replace('Averaged', 'Load 5 averaged'),
      notice:
        st && cores && st.max > cores
          ? `Load ran above its ${cores} cores, peaking at ${formatValue(st.max, 'number', { decimals: 2 })} at ${formatWhen(st.maxAt, range)}.`
          : null,
      label: `Load average over ${words}`,
    })
  }
  if (hasData(rows, ['used', 'available'])) {
    const lowest = rows.reduce<{ pct: number; ts: number } | null>((acc, r) => {
      if (r.available == null || !r.total) return acc
      const pct = (r.available / r.total) * 100
      return !acc || pct < acc.pct ? { pct, ts: r.ts } : acc
    }, null)
    views.push({
      key: 'memory',
      title: 'Memory',
      series: [S('used', 'Used'), S('cached', 'Cached'), S('free', 'Free')],
      rows,
      format: 'bytes',
      kind: 'area',
      stacked: true,
      summary: summarise(rows, 'used', 'bytes', range)?.replace('Averaged', 'Used averaged'),
      notice:
        lowest && lowest.pct < 10
          ? `Memory ran low: ${formatValue(lowest.pct, 'percent')} available at ${formatWhen(lowest.ts, range)}.`
          : null,
      label: `Memory used, cached and free over ${words}`,
    })
  }
  if (hasData(rows, ['temp'])) {
    const st = stat('temp')
    views.push({
      key: 'temp',
      title: 'Temperature',
      series: [S('temp', 'CPU')],
      rows,
      format: 'celsius',
      kind: 'line',
      yDomain: [0, 100],
      bands: [
        { from: 75, to: 85, tone: 'warn' },
        { from: 85, to: 100, tone: 'down' },
      ],
      summary: summarise(rows, 'temp', 'celsius', range),
      notice:
        st && st.max >= THRESHOLDS.celsius.warn
          ? `It ran hot: ${formatValue(st.max, 'celsius')} at ${formatWhen(st.maxAt, range)}.`
          : null,
      label: `CPU temperature over ${words}, with bands at 75 and 85 °C`,
    })
  }
  if (hasData(rows, ['rx', 'tx']))
    views.push({
      key: 'network',
      title: 'Network, download and upload',
      series: [S('rx', 'Download'), S('tx', 'Upload')],
      rows,
      format: 'bytesPerSecond',
      kind: 'area',
      summary: summarise(rows, 'rx', 'bytesPerSecond', range)?.replace('Averaged', 'Download averaged'),
      label: `Network download and upload over ${words}`,
    })
  if (hasData(rows, ['read', 'write']))
    views.push({
      key: 'diskio',
      title: 'Disk I/O, reads and writes',
      series: [S('read', 'Read'), S('write', 'Write')],
      rows,
      format: 'bytesPerSecond',
      kind: 'line',
      summary: summarise(rows, 'read', 'bytesPerSecond', range)?.replace('Averaged', 'Reads averaged'),
      label: `Disk reads and writes over ${words}`,
    })
  if (
    hasData(
      diskRows,
      growthMounts.map((m) => m.key),
    )
  ) {
    const near = fullBy.filter((f) => soon(f.at))
    views.push({
      key: 'growth',
      title: 'Disk growth',
      series: growthMounts.map((m) => S(m.key, m.key)),
      rows: diskRows,
      format: 'bytes',
      kind: 'line',
      yDomain: ['auto', 'auto'],
      summary: fullBy.length
        ? `${fillWords(fullBy).replace(/may fill/g, 'full')}`
        : 'No volume is on a clear path to full',
      notice: near.length ? `${fillWords(near)} at the 30-day rate.` : null,
      label: `Used space per volume over ${words}`,
    })
  }
  if (hasData(rows, ['battery']))
    views.push({
      key: 'power',
      title: 'Battery',
      series: [S('battery', 'Battery')],
      rows,
      format: 'percent',
      kind: 'line',
      yDomain: [0, 100],
      markers: battMarkers,
      summary: battMarkers.length ? null : 'On mains power the whole time',
      notice: battMarkers.length
        ? `It ran on battery ${battMarkers.length} time${battMarkers.length > 1 ? 's' : ''}: check the power at the wall.`
        : null,
      label: `Battery charge over ${words}, with a mark each time it went on battery`,
    })

  // ------------------------------------------------------------------ Tabs that have something in them
  const hasStorage =
    mounts.length > 0 ||
    diskHealth(metrics, states).length > 0 ||
    raidHealth(metrics, states).length > 0 ||
    !!smartNote(states)
  const hasGpu = gpus(metrics, states).length > 0
  const hasActivity = cells.some((c) => c.state !== 'unknown') || units.length > 0
  const tabs: { key: TabKey; label: string; count?: number }[] = [
    { key: 'overview', label: 'Overview' },
    ...(containerNames.length
      ? [{ key: 'containers' as const, label: 'Containers', count: containerNames.length }]
      : []),
    ...(hasStorage ? [{ key: 'storage' as const, label: 'Storage' }] : []),
    ...(views.length || hasGpu ? [{ key: 'charts' as const, label: 'All charts' }] : []),
    ...(hasActivity ? [{ key: 'activity' as const, label: 'Uptime and jobs' }] : []),
    ...(tiles.length ? [{ key: 'apps' as const, label: 'Apps', count: tiles.length }] : []),
  ]
  const current = tabs.some((t) => t.key === tab) ? tab : 'overview'

  // The one action that matters from here: waking a sleeping machine. Its links already sit under the name.
  const mainAction = admin && host.wake && host.state !== 'up' ? <WakeButton hostId={host.id} name={host.name} /> : null

  // The card's list: running containers busiest first, then the rest, five in all, so a quiet machine still shows
  // what it has rather than a single bar.
  const shortList = containerNames
    .map((n) => ({
      n,
      state: states[`container.${n}.state`] ?? 'unknown',
      cpu: metrics[`container.${n}.cpu_percent`] ?? null,
    }))
    .sort((a, b) =>
      a.state === 'running' && b.state !== 'running'
        ? -1
        : b.state === 'running' && a.state !== 'running'
          ? 1
          : (b.cpu ?? -1) - (a.cpu ?? -1) || a.n.localeCompare(b.n),
    )
    .slice(0, 5)

  const runningHere = containerNames.length ? (
    <RunningHere
      title="Containers"
      headline={`${running} of ${containerNames.length} running`}
      more={
        containerNames.length > shortList.length
          ? { label: `All ${containerNames.length}`, onClick: () => setTab('containers') }
          : undefined
      }
      action={mainAction}
    >
      <ul className="-mx-1 flex flex-col">
        {shortList.map((c) => (
          <li key={c.n} className="flex min-h-9 items-center gap-3 rounded-md px-1 text-sm">
            <StatusDot
              status={containerTone(c.state)}
              showWord={false}
            />
            <span className="min-w-0 flex-1 truncate">{c.n}</span>
            <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
              {c.state === 'running'
                ? `${formatValue(c.cpu, 'percent')} CPU`
                : c.state.charAt(0).toUpperCase() + c.state.slice(1)}
            </span>
          </li>
        ))}
      </ul>
    </RunningHere>
  ) : tiles.length ? (
    <RunningHere
      title={`Running on ${host.name}`}
      headline={`${tiles.length} app${tiles.length > 1 ? 's' : ''}`}
      more={tiles.length > 2 ? { label: 'All apps', onClick: () => setTab('apps') } : undefined}
      action={mainAction}
    >
      <div className="grid gap-3">
        {tiles.slice(0, 2).map((t) => (
          <LiveTile key={t.id} tile={t} intervalMs={pollMs} />
        ))}
      </div>
    </RunningHere>
  ) : (
    <RunningHere
      title={`Running on ${host.name}`}
      action={mainAction}
      empty={
        host.agent ? (
          <>
            Nothing reported yet. Containers show up here once Docker runs on {host.name}. For an app, set
            &quot;Runs on&quot; to {host.name} when you edit it in Settings, Apps.
          </>
        ) : (
          <>
            Portalgoo only pings {host.name}. Install the agent from Settings, Machines to see what runs on it, or set
            an app&apos;s &quot;Runs on&quot; to {host.name} in Settings, Apps.
          </>
        )
      }
    />
  )

  // In the dialog the header strip and tab bar sit on the card colour and the content on the page background, so the
  // cards inside stand out the way they do on the dashboard. On the machine's own page the page is the background.
  const pad = framed ? 'px-4 sm:px-6' : ''
  return (
    <Tabs value={current} onValueChange={(v) => setTab(v as TabKey)} className="gap-0">
      <div className={cn('flex flex-col gap-4 pb-4', framed ? `bg-card ${pad} pt-6` : 'pt-2')}>
        <header className="flex flex-col gap-3">
          <div className="flex items-start gap-3 pr-8">
            <span className="bg-muted flex size-11 shrink-0 items-center justify-center rounded-xl">
              <ConfigIcon name={host.icon ?? 'server'} fallback={host.name} className="size-5.5" />
            </span>
            <div className="min-w-0 flex-1">
              <Heading className="font-heading truncate text-2xl leading-tight font-medium">{host.name}</Heading>
              <p className="text-muted-foreground mt-0.5 text-sm">{host.role ?? (hardwareLine(host) || 'No details yet')}</p>
            </div>
            {(host.links.length > 0 || (admin && host.wake && !mainAction)) && (
              <div className="flex shrink-0 flex-wrap justify-end gap-2 max-sm:hidden">
                {admin && host.wake && !mainAction && <WakeButton hostId={host.id} name={host.name} />}
                {host.links.map((l) => (
                  <Button key={l.url} asChild variant="outline" size="sm" className="h-9">
                    <a href={l.url} target="_blank" rel="noreferrer">
                      {l.label} <ExternalLink aria-hidden />
                    </a>
                  </Button>
                ))}
              </div>
            )}
          </div>
          <HostChips host={host} containers={{ running, total: containerNames.length }} />
          {(host.links.length > 0 || (admin && host.wake && !mainAction)) && (
            <div className="flex flex-wrap gap-2 sm:hidden">
              {admin && host.wake && !mainAction && <WakeButton hostId={host.id} name={host.name} />}
              {host.links.map((l) => (
                <Button key={l.url} asChild variant="outline" size="sm" className="h-11">
                  <a href={l.url} target="_blank" rel="noreferrer">
                    {l.label} <ExternalLink aria-hidden />
                  </a>
                </Button>
              ))}
            </div>
          )}
        </header>
        <HealthSummary host={host} now={now} range={range} availability={avail?.words ?? null} issues={issues} />
      </div>

      {/* Tabs and the range stay in view while the content scrolls. */}
      <div
        className={cn(
          'sticky z-20 flex flex-wrap items-center justify-between gap-x-3 border-b',
          framed ? `bg-card top-0 ${pad}` : 'bg-background top-14',
        )}
      >
        <div className="-mb-px max-w-full overflow-x-auto">
          <TabsList variant="line" className="h-11">
            {tabs.map((t) => (
              <TabsTrigger key={t.key} value={t.key} className="px-2.5">
                {t.label}
                {t.count != null && <span className="text-muted-foreground tabular-nums">{t.count}</span>}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        <div className="py-2">
          <RangeSwitch range={range} />
        </div>
      </div>

      <div className={cn('flex flex-col gap-6 pt-6', framed ? `${pad} pb-8` : 'pb-2')}>
        {/* The sections below use h3: under the page's h1 they need an h2 to hang from. */}
        {headingLevel === 'h1' && <h2 className="sr-only">Charts and details</h2>}
        {host.agent && !host.snapshot && (
          <div className="bg-card rounded-xl border border-dashed p-6 text-center text-sm">
            <p className="font-medium">Nothing from {host.name} yet</p>
            <p className="text-muted-foreground mt-1">
              Connect it in Settings, Machines: Portalgoo gives you a one-line install command. Charts start with its first
              report.
            </p>
          </div>
        )}
        {(core.error || hosts.error) && (
          <p role="alert" className="text-destructive text-sm">
            {(core.error ?? hosts.error)!.message}
          </p>
        )}

        <TabsContent value="overview" className={cn(loading && 'opacity-60', core.isPlaceholderData && 'opacity-70')}>
          <div className="flex flex-col gap-6">
            {host.snapshot && gauges.some((g) => g.value != null) && (
              <RightNow cards={cards} asOf={formatRelativeTime(host.snapshot.ts, now)} />
            )}
            <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
              <Trends
                views={views}
                range={range}
                isAsleep={isAsleep}
                empty={
                  host.agent
                    ? 'No history yet. Charts fill in as the agent reports.'
                    : `Portalgoo only pings ${host.name}, so the only history is uptime, under Uptime and jobs.`
                }
              />
              {runningHere}
            </div>
          </div>
        </TabsContent>

        {containerNames.length > 0 && (
          <TabsContent value="containers">
            <ContainersSection
              rows={ctrRows}
              names={containerNames}
              states={states}
              range={range}
              restartOn={admin && host.snapshot?.agent?.actions?.includes('restart') ? host.id : undefined}
              actions={(events.data?.events ?? []).filter((e) => e.kind === 'action')}
              now={now}
            />
          </TabsContent>
        )}

        {hasStorage && (
          <TabsContent value="storage">
            <div className="grid gap-4 lg:grid-cols-2">
              {mounts.length > 0 && (
                <ChartCard title="Disks" summary={`${mounts.length} volume${mounts.length > 1 ? 's' : ''}`}>
                  <HBarList
                    label="Disk space by volume"
                    items={mounts.map((m) => {
                      const g = diskGauge(metrics, m, m)
                      return {
                        key: m,
                        label: m,
                        value: metrics[`disk.${m}.used`] ?? 0,
                        max: metrics[`disk.${m}.total`] ?? 0,
                        caption: g.caption ?? formatValue(g.value, 'percent'),
                      }
                    })}
                  />
                </ChartCard>
              )}
              <DiskHealthSection metrics={metrics} states={states} events={events.data?.events ?? []} now={now} />
              {views
                .filter((v) => v.key === 'growth' || v.key === 'diskio')
                .map((v) => (
                  <TrendCard key={v.key} view={v} range={range} isAsleep={isAsleep} />
                ))}
            </div>
          </TabsContent>
        )}

        {(views.length > 0 || hasGpu) && (
          <TabsContent value="charts">
            <div className="grid gap-4 lg:grid-cols-2">
              {views.map((v) => (
                <TrendCard key={v.key} view={v} range={range} isAsleep={isAsleep} />
              ))}
              <GpuSection hostId={hostId} metrics={metrics} states={states} range={range} isAsleep={isAsleep} />
            </div>
          </TabsContent>
        )}

        {hasActivity && (
          <TabsContent value="activity">
            <div className="grid gap-4 lg:grid-cols-2">
              {cells.some((c) => c.state !== 'unknown') && (
                <ChartCard
                  title="Uptime"
                  summary={avail?.words ?? 'Not enough data yet'}
                  table={
                    <div
                      className="max-h-72 overflow-auto rounded-lg border"
                      tabIndex={0}
                      role="region"
                      aria-label="Uptime as a table"
                    >
                      <table className="w-full text-sm">
                        <caption className="sr-only">
                          Uptime by {range === '30d' || range === '1y' ? 'day' : 'hour'}
                        </caption>
                        <tbody>
                          {[...cells].reverse().map((c) => (
                            <tr key={c.from} className="border-t first:border-t-0">
                              <th scope="row" className="text-muted-foreground px-3 py-1 text-left font-normal">
                                {describeCell(c)}
                              </th>
                              <td className="px-3 py-1 text-right capitalize">
                                {c.state === 'unknown' ? 'No data yet' : c.state}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  }
                  className="lg:col-span-2"
                >
                  <StatusStrip
                    cells={cells}
                    label={`Uptime by ${range === '30d' || range === '1y' ? 'day' : 'hour'} over ${words}`}
                  />
                </ChartCard>
              )}

              {busyGrid.some((col) => col.some((v) => v != null)) && (
                <ChartCard
                  title="When it's busy"
                  summary={(() => {
                    let best = { d: 0, h: 0, v: -1 }
                    busyGrid.forEach((col, d) => col.forEach((v, h) => v != null && v > best.v && (best = { d, h, v })))
                    const day = ['Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays', 'Sundays'][
                      best.d
                    ]
                    return `Busiest on ${day} around ${String(best.h).padStart(2, '0')}:00 (${formatValue(best.v, 'percent')} CPU), over the last 30 days`
                  })()}
                  table={
                    <HeatmapTable
                      grid={busyGrid}
                      format="percent"
                      caption="Average CPU by weekday and hour, last 30 days"
                    />
                  }
                >
                  <Heatmap
                    grid={busyGrid}
                    format="percent"
                    label="Average CPU by hour of day and weekday over the last 30 days"
                  />
                </ChartCard>
              )}

              {units.length > 0 && (
                <BackupsCard
                  units={units}
                  metrics={metrics}
                  states={states}
                  events={runs.data?.events ?? []}
                  now={now}
                />
              )}
            </div>
          </TabsContent>
        )}

        {tiles.length > 0 && (
          <TabsContent value="apps" className="flex flex-col gap-4">
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {tiles.map((t) => (
                <LiveTile key={t.id} tile={t} intervalMs={pollMs} />
              ))}
            </div>
            <div className="grid gap-4 lg:grid-cols-2">
              <IntegrationPanels tiles={tiles} range={range} now={now} pollMs={pollMs} />
            </div>
          </TabsContent>
        )}
      </div>
    </Tabs>
  )
}

/** A stopped container is usually stopped on purpose: grey, like a machine asleep. Red only for one that's failing. */
function containerTone(state: string): 'up' | 'asleep' | 'down' | 'unknown' {
  if (state === 'running') return 'up'
  if (state === 'restarting' || state === 'dead') return 'down'
  if (state === 'unknown') return 'unknown'
  return 'asleep'
}

const toneOrNone = (t: ReturnType<typeof gaugeTone>): Tone => (t === 'up' || t === 'warn' || t === 'down' ? t : 'none')

/** "/ and /data may fill by 26 Feb 2027; /srv may fill by 3 Mar 2027": volumes on the same date said once. */
function fillWords(list: { m: string; at: number }[]): string {
  const byDate = new Map<string, string[]>()
  for (const f of list) {
    const d = formatDate(f.at)
    byDate.set(d, [...(byDate.get(d) ?? []), f.m])
  }
  return [...byDate]
    .map(([d, ms]) => `${ms.length > 1 ? `${ms.slice(0, -1).join(', ')} and ${ms.at(-1)}` : ms[0]} may fill by ${d}`)
    .join('; ')
}
