'use client'

/**
 * Heatmap (SPEC.md "When it's busy"): hour of day (rows) by weekday (columns), one hue from --chart-1, light to dark.
 * Plain SVG: Recharts has no heatmap. Each cell has a tooltip; empty cells are left blank, not zero.
 */
import { formatValue, type Format } from '@portalgoo/core/format'
import { useRef } from 'react'
import { FloatingTip, TooltipBody, useHoverTip } from './common'

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

export function Heatmap({
  grid,
  format,
  label,
}: {
  /** grid[weekday 0 = Monday][hour] */
  grid: (number | null)[][]
  format: Format
  label: string
}) {
  const host = useRef<HTMLDivElement>(null)
  const { tip, show, hide } = useHoverTip<{ d: number; h: number; v: number | null }>()
  const values = grid.flat().filter((v): v is number => v != null)
  const max = Math.max(1, ...values)
  const min = Math.min(0, ...values)
  const W = 7
  const cellW = 100 / W
  return (
    <div ref={host} className="relative" role="img" aria-label={label}>
      <div className="grid grid-cols-[2.25rem_1fr] gap-1">
        <div />
        <div className="text-muted-foreground grid grid-cols-7 text-center text-xs">
          {DAYS.map((d) => (
            <span key={d}>{d}</span>
          ))}
        </div>
        <div className="text-muted-foreground flex flex-col justify-between py-0.5 text-right text-xs tabular-nums">
          {[0, 6, 12, 18, 23].map((h) => (
            <span key={h}>{String(h).padStart(2, '0')}:00</span>
          ))}
        </div>
        <svg viewBox={`0 0 100 ${24 * 4}`} preserveAspectRatio="none" className="h-72 w-full" aria-hidden>
          {grid.map((col, d) =>
            col.map((v, h) => {
              const t = v == null ? 0 : (v - min) / (max - min || 1)
              return (
                <rect
                  key={`${d}-${h}`}
                  x={d * cellW + 0.3}
                  y={h * 4 + 0.3}
                  width={cellW - 0.6}
                  height={3.4}
                  rx={0.6}
                  fill={v == null ? 'transparent' : 'var(--chart-1)'}
                  fillOpacity={v == null ? 0 : 0.08 + 0.92 * t}
                  stroke={v == null ? 'var(--border)' : 'none'}
                  strokeWidth={0.15}
                  onPointerEnter={(e) => show(e, { d, h, v }, host.current)}
                  onPointerLeave={hide}
                />
              )
            }),
          )}
        </svg>
      </div>
      <div className="text-muted-foreground mt-2 flex items-center gap-2 text-xs" aria-hidden>
        <span>{formatValue(min, format)}</span>
        <span
          className="h-2 w-24 rounded-full"
          style={{
            background:
              'linear-gradient(to right, color-mix(in oklab, var(--chart-1) 8%, transparent), var(--chart-1))',
          }}
        />
        <span>{formatValue(max, format)}</span>
      </div>
      {tip && (
        <FloatingTip x={tip.x} y={tip.y}>
          <TooltipBody
            heading={`${DAYS[tip.item.d]} ${String(tip.item.h).padStart(2, '0')}:00`}
            rows={[
              { key: 'v', label: 'average', value: tip.item.v == null ? 'No data' : formatValue(tip.item.v, format) },
            ]}
          />
        </FloatingTip>
      )}
    </div>
  )
}

/** Table view for the heatmap: weekdays as columns, hours as rows. */
export function HeatmapTable({
  grid,
  format,
  caption,
}: {
  grid: (number | null)[][]
  format: Format
  caption: string
}) {
  return (
    <div
      className="max-h-72 overflow-auto rounded-lg border"
      tabIndex={0}
      role="region"
      aria-label={`${caption} as a table`}
    >
      <table className="w-full text-xs tabular-nums">
        <caption className="sr-only">{caption}</caption>
        <thead className="bg-muted/60 sticky top-0">
          <tr>
            <th scope="col" className="px-2 py-1 text-left font-medium">
              Hour
            </th>
            {DAYS.map((d) => (
              <th key={d} scope="col" className="px-2 py-1 text-right font-medium">
                {d}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: 24 }, (_, h) => (
            <tr key={h} className="border-t">
              <th scope="row" className="text-muted-foreground px-2 py-0.5 text-left font-normal">
                {String(h).padStart(2, '0')}:00
              </th>
              {grid.map((col, d) => (
                <td key={d} className="px-2 py-0.5 text-right">
                  {formatValue(col[h] ?? null, format)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
