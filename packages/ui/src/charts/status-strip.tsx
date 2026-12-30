'use client'

/**
 * StatusStrip (SPEC.md "Uptime"): one cell per hour or day, coloured up / asleep / down with the status tokens.
 * Down cells also carry a mark, and every cell has a tooltip and is in the table view, so colour isn't the only
 * signal.
 */
import { formatDate, formatTime } from '@portalgoo/core/format'
import { useRef } from 'react'
import type { StripCell } from '../series'
import { FloatingTip, TooltipBody, useHoverTip } from './common'

const COLOR: Record<StripCell['state'], string> = {
  up: 'var(--status-up)',
  asleep: 'var(--status-asleep)',
  down: 'var(--status-down)',
  unknown: 'transparent',
}
const WORD: Record<StripCell['state'], string> = { up: 'Up', asleep: 'Asleep', down: 'Down', unknown: 'No data yet' }

export const describeCell = (c: StripCell) =>
  c.to - c.from >= 86400 ? formatDate(c.from) : `${formatDate(c.from).replace(/ \d{4}$/, '')}, ${formatTime(c.from)}–${formatTime(c.to)}`

export function StatusStrip({ cells, label }: { cells: StripCell[]; label: string }) {
  const host = useRef<HTMLDivElement>(null)
  const { tip, show, hide } = useHoverTip<StripCell>()
  return (
    <div ref={host} className="relative">
      {/* Up to 60 cells get a 2 px gap; more (7 days of hours, a year of days) touch, so a phone never scrolls. */}
      <div role="list" aria-label={label} className={cells.length > 60 ? 'flex h-8' : 'flex h-8 gap-[2px]'}>
        {cells.map((c) => (
          <div
            role="listitem"
            key={c.from}
            tabIndex={-1}
            aria-label={`${describeCell(c)}: ${WORD[c.state]}`}
            onPointerEnter={(e) => show(e, c, host.current)}
            onPointerLeave={hide}
            className={cells.length > 60 ? "relative min-w-0 flex-1" : "relative min-w-0 flex-1 rounded-[2px]"}
            style={{
              background: COLOR[c.state],
              opacity: c.state === 'asleep' ? 0.45 : 1,
              boxShadow: c.state === 'unknown' ? 'inset 0 0 0 1px var(--border)' : undefined,
            }}
          >
            {c.state === 'down' && <span aria-hidden className="absolute inset-x-0 bottom-0 h-1 bg-black/30" />}
          </div>
        ))}
      </div>
      <div className="text-muted-foreground mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs" aria-hidden>
        {(['up', 'asleep', 'down'] as const).map((s) => (
          <span key={s} className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-[2px]" style={{ background: COLOR[s], opacity: s === 'asleep' ? 0.45 : 1 }} />
            {WORD[s]}
          </span>
        ))}
      </div>
      {tip && (
        <FloatingTip x={tip.x} y={tip.y}>
          <TooltipBody heading={describeCell(tip.item)} rows={[{ key: 's', label: '', value: WORD[tip.item.state] }]} />
        </FloatingTip>
      )}
    </div>
  )
}
