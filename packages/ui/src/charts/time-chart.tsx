'use client'

/**
 * TimeAreaChart and TimeLineChart (SPEC.md "Charts"): one or more series over time on one y-axis, with a crosshair
 * tooltip listing every series, reference lines, threshold bands, grey bands where the host was asleep, gaps for
 * missing data, a legend for two or more series and direct labels at the right edge for four or fewer.
 */
import { type Format } from '@portalgoo/core/format'
import { useId, type ReactNode } from 'react'
import {
  Area,
  CartesianGrid,
  ComposedChart,
  ReferenceArea,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { formatBucket, formatTick, timeTicks, type RangeName, type TimeRow } from '../series'
import { fmt, Legend, slotColor, slotOf, TooltipBody, type SeriesSpec } from './common'

export interface Band {
  from: number
  to: number
  tone: 'warn' | 'down'
  label?: string
}

export interface TimeChartProps {
  data: TimeRow[]
  series: SeriesSpec[]
  range: RangeName
  format: Format
  unit?: string
  /** Accessible name for the chart image: "CPU over the last 24 hours". */
  label: string
  height?: number
  stacked?: boolean
  /** y-axis domain; default from 0 to the data's max. */
  yDomain?: [number | 'auto' | 'dataMax', number | 'auto' | 'dataMax']
  /** Dashed horizontal lines: the 80% line, the core count. */
  references?: Array<{ y: number; label: string }>
  /** Shaded value bands: 75 to 85 °C, 85 °C and over. Status colours, as thresholds are state. */
  bands?: Band[]
  /** Spans with no data where the host was asleep on purpose get a light grey band. */
  isAsleep?: (ts: number) => boolean
  /** Marks on the time axis: "On battery". */
  markers?: Array<{ ts: number; label: string }>
  /** Names at the right edge; default on for two to four series. */
  directLabels?: boolean
  footer?: ReactNode
  /** Show the legend above the chart (default on for two or more series). Off when the page shows one shared legend. */
  legend?: boolean
}

function gapRuns(data: TimeRow[], keys: string[], step: number) {
  const runs: Array<{ from: number; to: number }> = []
  let start: number | null = null
  for (const r of data) {
    const empty = keys.every((k) => r[k] == null)
    if (empty && start === null) start = r.ts
    if (!empty && start !== null) {
      runs.push({ from: start, to: r.ts })
      start = null
    }
  }
  if (start !== null && data.length) runs.push({ from: start, to: data.at(-1)!.ts + step })
  return runs
}

function Chart({ variant, ...p }: TimeChartProps & { variant: 'area' | 'line' }) {
  const gid = useId().replace(/:/g, '')
  const { data, series, range, format, unit } = p
  const height = p.height ?? 220
  const step = data.length > 1 ? data[1]!.ts - data[0]!.ts : 60
  // Labels at the line ends only when they fit the right margin; long names (mount paths) stay in the legend.
  const direct =
    p.directLabels ?? (series.length >= 2 && series.length <= 4 && series.every((s) => s.label.length <= 10))
  const keys = series.map((s) => s.key)
  const asleepBands = p.isAsleep
    ? gapRuns(data, keys, step).filter((g) => p.isAsleep!(g.from + (g.to - g.from) / 2))
    : []
  const vf = (s?: SeriesSpec) => ({ format: s?.format ?? format, unit: s?.unit ?? unit })
  // A solid line over a gradient that fades out (shadcn's chart-card look). Fainter when lines overlap; stacked
  // bands keep some colour at the bottom so each layer reads.
  const shade = p.stacked
    ? { top: 0.45, bottom: 0.15 }
    : series.length > 1
      ? { top: 0.22, bottom: 0 }
      : { top: 0.4, bottom: 0 }
  const lastIndex = (key: string) => {
    for (let i = data.length - 1; i >= 0; i--) if (data[i]![key] != null) return i
    return -1
  }

  return (
    <div className="flex flex-col gap-2">
      {p.legend !== false && <Legend series={series} mark={variant} />}
      <div
        role="img"
        aria-label={p.label}
        style={{ height }}
        className="text-xs [&_.recharts-cartesian-axis-tick_text]:fill-muted-foreground [&_.recharts-surface]:outline-hidden [&_.recharts-wrapper]:outline-hidden"
      >
        <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 600, height }}>
          <ComposedChart data={data} margin={{ top: 8, right: direct ? 64 : 8, bottom: 0, left: 0 }}>
            <defs>
              {series.map((s, i) => (
                <linearGradient key={s.key} id={`${gid}-${i}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" style={{ stopColor: slotColor(slotOf(s, i)), stopOpacity: shade.top }} />
                  <stop offset="95%" style={{ stopColor: slotColor(slotOf(s, i)), stopOpacity: shade.bottom }} />
                </linearGradient>
              ))}
            </defs>
            <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 3" />
            {asleepBands.map((b) => (
              <ReferenceArea
                key={`a${b.from}`}
                x1={b.from}
                x2={b.to}
                fill="var(--muted)"
                fillOpacity={0.6}
                ifOverflow="hidden"
              />
            ))}
            {p.bands?.map((b) => (
              <ReferenceArea
                key={`b${b.from}`}
                y1={b.from}
                y2={b.to}
                fill={b.tone === 'warn' ? 'var(--status-warn)' : 'var(--status-down)'}
                fillOpacity={0.1}
                ifOverflow="hidden"
              />
            ))}
            <XAxis
              dataKey="ts"
              type="number"
              scale="time"
              domain={['dataMin', 'dataMax']}
              ticks={data.length ? timeTicks(data[0]!.ts, data.at(-1)!.ts, range) : undefined}
              tickFormatter={(t: number) => formatTick(t, range)}
              tickLine={false}
              axisLine={false}
              minTickGap={32}
              tickMargin={6}
              fontSize={12}
            />
            <YAxis
              width={68}
              domain={p.yDomain ?? [0, 'auto']}
              tickFormatter={(v: number) => fmt(v, vf())}
              tickLine={false}
              axisLine={false}
              fontSize={12}
              allowDataOverflow={false}
            />
            <Tooltip
              cursor={{ stroke: 'var(--muted-foreground)', strokeWidth: 1, strokeOpacity: 0.6, strokeDasharray: '4 4' }}
              isAnimationActive={false}
              content={({ active, label }) => {
                if (!active || label == null) return null
                const row = data.find((r) => r.ts === Number(label))
                if (!row) return null
                return (
                  <TooltipBody
                    heading={formatBucket(row.ts, range)}
                    rows={series.map((s, i) => ({
                      key: s.key,
                      label: s.label,
                      value: fmt(row[s.key], vf(s)),
                      color: slotColor(slotOf(s, i)),
                    }))}
                  />
                )
              }}
            />
            {p.references?.map((r) => (
              <ReferenceLine
                key={`r${r.y}`}
                y={r.y}
                stroke="var(--muted-foreground)"
                strokeDasharray="4 4"
                strokeOpacity={0.8}
                label={{ value: r.label, position: 'insideTopRight', fill: 'var(--muted-foreground)', fontSize: 11 }}
                ifOverflow="extendDomain"
              />
            ))}
            {p.markers?.map((m) => (
              <ReferenceLine
                key={`m${m.ts}`}
                x={m.ts}
                stroke="var(--foreground)"
                strokeOpacity={0.35}
                strokeDasharray="2 3"
              />
            ))}
            {series.map((s, i) => {
              const color = slotColor(slotOf(s, i))
              const li = lastIndex(s.key)
              const common = {
                dataKey: s.key,
                name: s.label,
                stroke: color,
                strokeWidth: 2,
                isAnimationActive: false,
                connectNulls: false,
                dot: false,
                activeDot: { r: 4, strokeWidth: 2, stroke: 'var(--card)', fill: color },
                label: direct
                  ? (props: { index?: number; x?: number | string; y?: number | string }) =>
                      props.index === li ? (
                        <text
                          x={Number(props.x) + 6}
                          y={Number(props.y)}
                          dy={4}
                          fontSize={11}
                          fill="var(--muted-foreground)"
                          key={`l${s.key}`}
                        >
                          {s.label}
                        </text>
                      ) : (
                        <g key={`l${s.key}${props.index}`} />
                      )
                  : undefined,
              }
              return variant === 'area' ? (
                <Area
                  key={s.key}
                  {...common}
                  type="monotone"
                  fill={`url(#${gid}-${i})`}
                  stackId={p.stacked ? 'stack' : undefined}
                />
              ) : (
                // Lines carry the same colour shading as areas, fading to nothing, but never stack.
                <Area key={s.key} {...common} type="monotone" fill={`url(#${gid}-${i})`} />
              )
            })}
            {p.markers?.map((m) => (
              <ReferenceDot
                key={`md${m.ts}`}
                x={m.ts}
                y={0}
                r={3}
                fill="var(--foreground)"
                stroke="var(--card)"
                ifOverflow="visible"
              />
            ))}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      {p.footer}
    </div>
  )
}

export function TimeAreaChart(props: TimeChartProps) {
  return <Chart variant="area" {...props} />
}

export function TimeLineChart(props: TimeChartProps) {
  return <Chart variant="line" {...props} />
}
