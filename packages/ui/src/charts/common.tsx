'use client'

/**
 * Shared pieces for Portalgoo's charts (SPEC.md "Charts"): colour slots, the card with its Table view toggle, the
 * tooltip, the legend and the data table. No <style> elements anywhere: the CSP only allows style attributes.
 */
import { formatValue, type Format } from '@portalgoo/core/format'
import { useId, useState, type CSSProperties, type ReactNode } from 'react'
import { formatBucket, type RangeName, type TimeRow } from '../series'

export const cx = (...c: Array<string | false | null | undefined>) => c.filter(Boolean).join(' ')

export type Slot = 1 | 2 | 3 | 4 | 5
/** Series colours come from the theme's --chart-1..5, in fixed order by series (never by rank). */
export const slotColor = (slot: Slot) => `var(--chart-${slot})`

export interface SeriesSpec {
  key: string
  label: string
  /** Colour slot 1..5. Defaults to the series' position. */
  slot?: Slot
  /** Format for this series' values; defaults to the chart's. */
  format?: Format
  unit?: string
}

export const slotOf = (s: SeriesSpec, i: number): Slot => s.slot ?? (((i % 5) + 1) as Slot)

export interface ValueFormat {
  format: Format
  unit?: string
}
export const fmt = (v: number | null | undefined, f: ValueFormat) => formatValue(v ?? null, f.format, { unit: f.unit })

/** The card around every chart: title, a one-line summary in words, a Chart/Table switch, then the chart. */
export function ChartCard({
  title,
  summary,
  children,
  table,
  actions,
  className,
}: {
  title: string
  summary?: ReactNode
  /** The chart. */
  children: ReactNode
  /** The same data as a table. Without it there's no switch. */
  table?: ReactNode
  actions?: ReactNode
  className?: string
}) {
  const [view, setView] = useState<'chart' | 'table'>('chart')
  const id = useId()
  return (
    <section
      aria-labelledby={`${id}-t`}
      className={cx(
        'bg-card text-card-foreground flex min-w-0 flex-col gap-3 rounded-xl border p-4 shadow-xs',
        className,
      )}
    >
      <header className="flex flex-wrap items-start gap-x-3 gap-y-1">
        <div className="min-w-0 flex-1">
          <h3 id={`${id}-t`} className="font-heading text-base leading-tight font-medium">
            {title}
          </h3>
          {summary && <p className="text-muted-foreground mt-0.5 text-sm">{summary}</p>}
        </div>
        {actions}
        {table && (
          <div role="group" aria-label={`${title}: show as`} className="bg-muted inline-flex rounded-lg p-0.5 text-xs">
            {(['chart', 'table'] as const).map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={view === v}
                onClick={() => setView(v)}
                className={cx(
                  'min-h-8 rounded-md px-2.5 capitalize transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none max-sm:min-h-11',
                  view === v ? 'bg-background text-foreground shadow-xs' : 'text-foreground/70 hover:text-foreground',
                )}
              >
                {v}
              </button>
            ))}
          </div>
        )}
      </header>
      {view === 'table' && table ? table : children}
    </section>
  )
}

/** A legend for two or more series. Keys mirror the mark: a line for lines, a block for areas and bars. */
export function Legend({ series, mark }: { series: SeriesSpec[]; mark: 'line' | 'area' | 'bar' }) {
  if (series.length < 2) return null
  return (
    <ul className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-xs" aria-label="Legend">
      {series.map((s, i) => (
        <li key={s.key} className="flex items-center gap-1.5">
          <span
            aria-hidden
            className={mark === 'line' ? 'h-0.5 w-3.5 rounded-full' : 'size-2.5 rounded-[3px]'}
            style={{ background: slotColor(slotOf(s, i)) }}
          />
          {s.label}
        </li>
      ))}
    </ul>
  )
}

/** Tooltip body: the time, then every series at that time. Values lead; names follow; keys are short lines. */
export function TooltipBody({
  heading,
  rows,
}: {
  heading: string
  rows: Array<{ key: string; label: string; value: string; color?: string }>
}) {
  return (
    <div className="bg-popover text-popover-foreground min-w-36 rounded-lg border px-2.5 py-2 text-xs shadow-md">
      <p className="text-muted-foreground mb-1">{heading}</p>
      <ul className="space-y-0.5">
        {rows.map((r) => (
          <li key={r.key} className="flex items-center gap-2">
            {r.color && (
              <span aria-hidden className="h-0.5 w-3 shrink-0 rounded-full" style={{ background: r.color }} />
            )}
            <span className="font-medium tabular-nums">{r.value}</span>
            <span className="text-muted-foreground">{r.label}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** The Table view of a time chart: one row per bucket, newest first. */
export function TimeTable({
  rows,
  series,
  range,
  format,
  caption,
}: {
  rows: TimeRow[]
  series: SeriesSpec[]
  range: RangeName
  format: ValueFormat
  caption: string
}) {
  const shown = rows.filter((r) => series.some((s) => r[s.key] != null)).reverse()
  return (
    <div
      className="max-h-72 overflow-auto rounded-lg border"
      tabIndex={0}
      role="region"
      aria-label={`${caption} as a table`}
    >
      <table className="w-full text-sm tabular-nums">
        <caption className="sr-only">{caption}</caption>
        <thead className="bg-muted/60 sticky top-0">
          <tr>
            <th scope="col" className="px-3 py-1.5 text-left font-medium">
              Time
            </th>
            {series.map((s) => (
              <th key={s.key} scope="col" className="px-3 py-1.5 text-right font-medium">
                {s.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.map((r) => (
            <tr key={r.ts} className="border-t">
              <th scope="row" className="text-muted-foreground px-3 py-1 text-left font-normal">
                {formatBucket(r.ts, range)}
              </th>
              {series.map((s) => (
                <td key={s.key} className="px-3 py-1 text-right">
                  {fmt(r[s.key], { format: s.format ?? format.format, unit: s.unit ?? format.unit })}
                </td>
              ))}
            </tr>
          ))}
          {!shown.length && (
            <tr>
              <td colSpan={series.length + 1} className="text-muted-foreground px-3 py-3 text-center">
                No data in this range.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  )
}

/** A positioned tooltip for the plain-SVG/HTML charts (strip, heatmap, bars). */
export function useHoverTip<T>() {
  const [tip, setTip] = useState<{ x: number; y: number; item: T } | null>(null)
  const show = (e: { currentTarget: Element }, item: T, host: HTMLElement | null) => {
    if (!host) return
    const a = e.currentTarget.getBoundingClientRect()
    const b = host.getBoundingClientRect()
    setTip({ x: a.left - b.left + a.width / 2, y: a.top - b.top, item })
  }
  const hide = () => setTip(null)
  return { tip, show, hide }
}

export function FloatingTip({ x, y, children }: { x: number; y: number; children: ReactNode }) {
  const style: CSSProperties = { left: x, top: y, transform: 'translate(-50%, calc(-100% - 6px))' }
  return (
    <div className="pointer-events-none absolute z-20" style={style} role="tooltip">
      {children}
    </div>
  )
}
