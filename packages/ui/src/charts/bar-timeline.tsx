'use client'

/**
 * BarTimeline (SPEC.md "Backups"): one bar per period (a night's backup), its height a measure (duration), with the
 * result as an icon and a word on each bar so the outcome never rests on colour alone. Failed runs are also drawn in
 * the down colour; past 14 bars only failures keep a mark (the tooltip and table still say every result).
 */
import { formatValue, type Format } from '@portalgoo/core/format'
import { Bar, BarChart, CartesianGrid, Cell, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { formatDate } from '@portalgoo/core/format'
import { TooltipBody } from './common'

export interface TimelineBar {
  ts: number
  value: number | null
  result: 'ok' | 'failed' | 'running' | 'none'
  note?: string
}

const WORD = { ok: '✓ OK', failed: '✕ Failed', running: '… Running', none: '' } as const
/** With many bars there's no room for words: failures keep their mark, the rest go unlabelled. */
const MARK = { ok: '', failed: '✕', running: '…', none: '' } as const
const WORDS_UP_TO = 14

/** Round-number ticks for durations (5 min, 1 hour, ...), so the axis never shows the same label twice. */
const DURATION_STEPS = [1, 5, 15, 30, 60, 300, 600, 900, 1800, 3600, 7200, 10800, 21600, 43200, 86400, 172800, 604800]
export function durationTicks(max: number): number[] | undefined {
  if (!(max > 0)) return undefined
  const step = DURATION_STEPS.find((s) => max / s <= 4) ?? Math.ceil(max / 4)
  const ticks: number[] = []
  for (let t = 0; t <= max + step - 1e-9 && ticks.length < 7; t += step) ticks.push(t)
  return ticks
}

export function BarTimeline({
  bars,
  format,
  label,
  height = 200,
}: {
  bars: TimelineBar[]
  format: Format
  label: string
  height?: number
}) {
  const data = bars.map((b) => ({ ...b, v: b.value ?? 0 }))
  const labels = bars.length <= WORDS_UP_TO ? WORD : MARK
  const ticks = format === 'duration' ? durationTicks(Math.max(0, ...data.map((d) => d.v))) : undefined
  return (
    <div role="img" aria-label={label} style={{ height }} className="text-xs [&_.recharts-cartesian-axis-tick_text]:fill-muted-foreground">
      <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 600, height }}>
        <BarChart data={data} margin={{ top: 20, right: 8, bottom: 0, left: 0 }} barCategoryGap={2}>
          <CartesianGrid vertical={false} stroke="var(--border)" strokeOpacity={0.5} />
          <XAxis dataKey="ts" tickFormatter={(t: number) => formatDate(t).replace(/ \d{4}$/, '')} tickLine={false} axisLine={false} fontSize={12} minTickGap={16} />
          <YAxis
            width={56}
            ticks={ticks}
            domain={ticks ? [0, ticks[ticks.length - 1]!] : undefined}
            tickFormatter={(v: number) => (v === 0 ? '0' : formatValue(v, format))}
            tickLine={false}
            axisLine={false}
            fontSize={12}
          />
          <Tooltip
            cursor={{ fill: 'var(--muted)', fillOpacity: 0.5 }}
            isAnimationActive={false}
            content={({ active, payload }) => {
              const b = active ? (payload?.[0]?.payload as TimelineBar | undefined) : undefined
              if (!b) return null
              return (
                <TooltipBody
                  heading={formatDate(b.ts)}
                  rows={[
                    { key: 'v', label: '', value: formatValue(b.value, format) },
                    { key: 'r', label: '', value: WORD[b.result] || 'No run' },
                    ...(b.note ? [{ key: 'n', label: '', value: b.note }] : []),
                  ]}
                />
              )
            }}
          />
          <Bar dataKey="v" fill="var(--chart-1)" radius={[4, 4, 0, 0]} isAnimationActive={false}>
            {data.map((d) => (
              <Cell key={d.ts} fill={d.result === 'failed' ? 'var(--status-down)' : 'var(--chart-1)'} />
            ))}
            <LabelList
              dataKey="result"
              position="top"
              fontSize={11}
              fill="var(--muted-foreground)"
              formatter={(r: unknown) => labels[(r as TimelineBar['result']) ?? 'none']}
            />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}
