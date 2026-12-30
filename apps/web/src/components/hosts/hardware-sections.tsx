'use client'

/**
 * The machine view's disk health and GPU sections (SPEC.md "What it collects": smart.*, raid.*, gpu.*). Both read
 * the snapshot through @portalgoo/core/hardware, the same reading the health row's mounts card uses.
 */
import { formatRelativeTime, formatValue } from '@portalgoo/core/format'
import { diskHealth, gpus, raidHealth, smartNote } from '@portalgoo/core/hardware'
import { ChartCard, HBarList, TimeLineChart, TimeTable, type SeriesSpec } from '@portalgoo/ui'
import { hasData, toRows, type RangeName } from '@portalgoo/ui/series'
import { StatusDot } from '@/components/status-dot'
import { useSeries } from '@/hooks/use-hosts'

interface HostEvent {
  ts: number
  kind: string
  data?: unknown
}

const RANGE_WORDS: Record<RangeName, string> = {
  '1h': 'the last hour',
  '24h': 'the last 24 hours',
  '7d': 'the last 7 days',
  '30d': 'the last 30 days',
  '1y': 'the last year',
}

export function DiskHealthSection({
  metrics,
  states,
  events,
  now,
}: {
  metrics: Record<string, number>
  states: Record<string, string>
  events: HostEvent[]
  now: number
}) {
  const disks = diskHealth(metrics, states)
  const arrays = raidHealth(metrics, states)
  const note = smartNote(states)
  const changes = events.filter((e) => e.kind === 'disk' || e.kind === 'raid').slice(0, 5)
  if (!disks.length && !arrays.length && !note) return null

  const bad = [...disks, ...arrays].filter((d) => d.status === 'down' || d.status === 'degraded').length
  const summary = !disks.length && !arrays.length
    ? 'No reading'
    : bad
      ? `${bad} need${bad === 1 ? 's' : ''} attention`
      : `${disks.length ? `${disks.length} disk${disks.length > 1 ? 's' : ''}` : ''}${disks.length && arrays.length ? ' and ' : ''}${arrays.length ? `${arrays.length} array${arrays.length > 1 ? 's' : ''}` : ''}, all healthy`

  return (
    <ChartCard title="Disk health" summary={summary}>
      {note && <p className="text-muted-foreground text-sm">{note}</p>}
      {(disks.length > 0 || arrays.length > 0) && (
        <ul className="divide-y text-sm">
          {arrays.map((a) => (
            <li key={`raid-${a.name}`} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-2">
              <span className="min-w-0 flex-1 font-medium">{a.name}</span>
              <StatusDot status={a.status} word={a.words} showWord />
              <span className="text-muted-foreground w-full text-xs">Software RAID</span>
            </li>
          ))}
          {disks.map((d) => (
            <li key={d.key} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-2">
              <span className="min-w-0 flex-1 font-medium">{d.key}</span>
              <StatusDot status={d.status} word={d.words} showWord />
              <span className="text-muted-foreground w-full text-xs tabular-nums">
                {[
                  d.model,
                  d.temp != null ? formatValue(d.temp, 'celsius') : null,
                  d.wearPercent != null ? `${formatValue(d.wearPercent, 'percent')} worn` : null,
                  d.powerOnHours != null ? `${formatValue(d.powerOnHours * 3600, 'duration')} powered on` : null,
                ]
                  .filter(Boolean)
                  .join(', ')}
              </span>
            </li>
          ))}
        </ul>
      )}
      {changes.length > 0 && (
        <div className="text-sm">
          <h4 className="text-muted-foreground mb-1 text-xs font-medium">Changes</h4>
          <ul className="flex flex-col gap-0.5">
            {changes.map((e) => {
              const d = (e.data ?? {}) as { name?: string; from?: string; to?: string }
              return (
                <li key={`${e.kind}-${e.ts}-${d.name}`}>
                  {d.name}: {d.from} to {d.to},{' '}
                  <span className="text-muted-foreground">{formatRelativeTime(e.ts, now)}</span>
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </ChartCard>
  )
}

export function GpuSection({
  hostId,
  metrics,
  states,
  range,
  isAsleep,
}: {
  hostId: string
  metrics: Record<string, number>
  states: Record<string, string>
  range: RangeName
  isAsleep: (ts: number) => boolean
}) {
  const list = gpus(metrics, states)
  const withUse = list.filter((g) => g.percent != null)
  const series = useSeries(hostId, ['gpu.*.percent'], range, withUse.length > 0)
  const rows = toRows(series.data, Object.fromEntries(withUse.map((g) => [g.id, `gpu.${g.id}.percent`])))
  if (!list.length) return null
  const label = (g: (typeof list)[number]) => g.name ?? `GPU ${g.id}`
  const specs: SeriesSpec[] = withUse.slice(0, 5).map((g, i) => ({ key: g.id, label: label(g), slot: (i + 1) as 1 | 2 | 3 | 4 | 5 }))

  return (
    <ChartCard
      title="GPU"
      summary={list
        .map((g) =>
          [
            label(g),
            g.percent != null ? `${formatValue(g.percent, 'percent')} busy` : null,
            g.powerWatts != null ? `${formatValue(g.powerWatts, 'number')} W` : null,
            g.temp != null ? formatValue(g.temp, 'celsius') : null,
          ]
            .filter(Boolean)
            .join(', '),
        )
        .join('; ')}
      table={
        hasData(
          rows,
          specs.map((s) => s.key),
        ) ? (
          <TimeTable rows={rows} series={specs} range={range} format={{ format: 'percent' }} caption="GPU use" />
        ) : undefined
      }
    >
      {list.some((g) => g.memTotal) && (
        <HBarList
          label="GPU memory"
          items={list
            .filter((g) => g.memTotal)
            .map((g) => ({
              key: g.id,
              label: label(g),
              value: g.memUsed ?? 0,
              max: g.memTotal!,
              caption: `${formatValue(g.memUsed ?? 0, 'bytes')} of ${formatValue(g.memTotal!, 'bytes')}`,
            }))}
        />
      )}
      {hasData(
        rows,
        specs.map((s) => s.key),
      ) && (
        <TimeLineChart
          data={rows}
          series={specs}
          range={range}
          format="percent"
          yDomain={[0, 100]}
          isAsleep={isAsleep}
          label={`GPU use over ${RANGE_WORDS[range]}`}
        />
      )}
    </ChartCard>
  )
}
