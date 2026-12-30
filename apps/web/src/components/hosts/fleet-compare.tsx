'use client'

/**
 * Fleet comparison (SPEC.md "Fleet comparison"): every host side by side, small multiples of CPU, RAM and network
 * for the chosen range, one row per host, one shared y-scale per metric so rows compare honestly.
 */
import { formatValue } from '@portalgoo/core/format'
import { inScheduleWindow } from '@portalgoo/core/status'
import { Legend, TimeAreaChart, TimeLineChart } from '@portalgoo/ui'
import { seriesStats, toRows, type RangeName, type SeriesResponse, type TimeRow } from '@portalgoo/ui/series'
import { useQueries } from '@tanstack/react-query'
import Link from 'next/link'
import { StatusDot } from '@/components/status-dot'
import { useHosts } from '@/hooks/use-hosts'
import type { HostsResponse, HostView } from '@/lib/server/hosts'
import { RangeSwitch } from './machine-view'

const KEYS = ['cpu.percent', 'mem.total', 'mem.available', 'mem.used', 'net.rx_bps', 'net.tx_bps']

function rowsFor(res: SeriesResponse | undefined): TimeRow[] {
  return toRows(res, {
    cpu: 'cpu.percent',
    ram: (g) => {
      const t = g('mem.total')
      const used = t != null && g('mem.available') != null ? t - g('mem.available')! : g('mem.used')
      return t && used != null ? (used / t) * 100 : null
    },
    rx: 'net.rx_bps',
    tx: 'net.tx_bps',
  })
}

const asleepTest = (h: HostView) =>
  h.schedule?.sleepsOnIdle
    ? () => true
    : h.schedule?.asleep?.length
      ? (ts: number) => inScheduleWindow(h.schedule!.asleep, ts).inside
      : () => false

export function FleetCompare({ initial, range }: { initial: HostsResponse; range: RangeName }) {
  const hosts = useHosts(initial)
  const list = (hosts.data ?? initial).hosts.filter((h) => h.agent)
  const results = useQueries({
    queries: list.map((h) => ({
      queryKey: ['series', h.id, range, KEYS.join(',')],
      queryFn: async ({ signal }: { signal: AbortSignal }) => {
        const r = await fetch(`/api/hosts/${encodeURIComponent(h.id)}/series?range=${range}&keys=${KEYS.join(',')}`, {
          signal,
        })
        if (!r.ok) throw new Error(`Portalgoo answered ${r.status} for ${h.name}.`)
        return (await r.json()) as SeriesResponse
      },
      refetchInterval: range === '1h' || range === '24h' ? 60_000 : 300_000,
      refetchIntervalInBackground: false,
      placeholderData: (prev: SeriesResponse | undefined) => prev,
    })),
  })
  const rows = results.map((r) => rowsFor(r.data))
  // One scale per metric across every host.
  const netMax = Math.max(1, ...rows.flatMap((rs) => rs.flatMap((r) => [r.rx ?? 0, r.tx ?? 0])))
  const net = [
    { key: 'rx', label: 'Download', slot: 1 as const },
    { key: 'tx', label: 'Upload', slot: 2 as const },
  ]
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="font-heading text-2xl font-medium">Compare machines</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            Every machine side by side. Each column shares one scale, so taller means busier.
          </p>
        </div>
        <RangeSwitch range={range} />
      </div>
      {list.length === 0 && (
        <p className="text-muted-foreground rounded-xl border border-dashed p-6 text-center text-sm">
          No machines with the agent yet. Add one in Settings, Machines.
        </p>
      )}
      <div className="hidden grid-cols-[12rem_1fr_1fr_1fr] gap-4 px-1 lg:grid">
        <span />
        <span className="text-muted-foreground text-sm font-medium">CPU</span>
        <span className="text-muted-foreground text-sm font-medium">RAM</span>
        <span className="text-muted-foreground flex items-center gap-3 text-sm font-medium">
          Network <Legend series={net} mark="line" />
        </span>
      </div>
      <ul className="flex flex-col gap-3">
        {list.map((h, i) => {
          const rs = rows[i]!
          const err = results[i]!.error
          const cpu = seriesStats(rs, 'cpu')
          const ram = seriesStats(rs, 'ram')
          const rx = seriesStats(rs, 'rx')
          const isAsleep = asleepTest(h)
          const empty = !err && cpu?.avg == null && ram?.avg == null && rx?.avg == null
          return (
            <li
              key={h.id}
              className="bg-card grid gap-3 rounded-xl border p-4 lg:grid-cols-[12rem_1fr_1fr_1fr] lg:gap-4"
            >
              <div className="min-w-0">
                <Link
                  href={`/hosts/${encodeURIComponent(h.id)}?range=${range}`}
                  scroll={false}
                  className="inline-flex min-h-6 items-center font-medium hover:underline"
                >
                  {h.name}
                </Link>
                <StatusDot status={h.state} word={h.pill} showWord className="mt-1 flex" />
                {err && <p className="text-destructive mt-1 text-xs">{err.message}</p>}
              </div>
              {empty ? (
                <p className="text-muted-foreground flex min-h-24 items-center rounded-lg border border-dashed px-4 text-sm lg:col-span-3">
                  {h.state === 'unknown'
                    ? `Nothing from ${h.name} yet. Once its agent reports, its charts start here.`
                    : `No history for ${h.name} in this range.`}
                </p>
              ) : (
                <>
                  <figure className="min-w-0">
                    <figcaption className="text-muted-foreground text-xs lg:sr-only">
                      CPU, averaged {formatValue(cpu?.avg ?? null, 'percent')}
                    </figcaption>
                    <TimeAreaChart
                      data={rs}
                      series={[{ key: 'cpu', label: 'CPU' }]}
                      range={range}
                      format="percent"
                      yDomain={[0, 100]}
                      height={96}
                      isAsleep={isAsleep}
                      label={`${h.name} CPU`}
                    />
                    <p className="text-muted-foreground hidden text-xs lg:block">
                      Averaged {formatValue(cpu?.avg ?? null, 'percent')}
                    </p>
                  </figure>
                  <figure className="min-w-0">
                    <figcaption className="text-muted-foreground text-xs lg:sr-only">
                      RAM, averaged {formatValue(ram?.avg ?? null, 'percent')}
                    </figcaption>
                    <TimeAreaChart
                      data={rs}
                      series={[{ key: 'ram', label: 'RAM' }]}
                      range={range}
                      format="percent"
                      yDomain={[0, 100]}
                      height={96}
                      isAsleep={isAsleep}
                      label={`${h.name} RAM used`}
                    />
                    <p className="text-muted-foreground hidden text-xs lg:block">
                      Averaged {formatValue(ram?.avg ?? null, 'percent')}
                    </p>
                  </figure>
                  <figure className="min-w-0">
                    <figcaption className="text-muted-foreground text-xs lg:sr-only">
                      Network, download averaged {formatValue(rx?.avg ?? null, 'bytesPerSecond')}
                    </figcaption>
                    <div className="my-1 lg:hidden">
                      <Legend series={net} mark="line" />
                    </div>
                    <TimeLineChart
                      data={rs}
                      series={net}
                      legend={false}
                      range={range}
                      format="bytesPerSecond"
                      yDomain={[0, netMax]}
                      height={96}
                      directLabels={false}
                      isAsleep={isAsleep}
                      label={`${h.name} network download and upload`}
                    />
                    <p className="text-muted-foreground hidden text-xs lg:block">
                      Download averaged {formatValue(rx?.avg ?? null, 'bytesPerSecond')}
                    </p>
                  </figure>
                </>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
