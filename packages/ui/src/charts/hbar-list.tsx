'use client'

/**
 * HBarList (SPEC.md "Disks"): one horizontal bar per item, used of total, labelled in words ("212 GB free of
 * 500 GB"). Bars past a threshold use the warn or down status colour and say so in the label.
 */
import { gaugeTone } from '@portalgoo/core/status'
import { useRef } from 'react'
import { cx, FloatingTip, TooltipBody, useHoverTip } from './common'

export interface HBarItem {
  key: string
  label: string
  value: number
  max: number
  /** Words at the right: "212 GB free of 500 GB". */
  caption: string
  /** Extra line in the tooltip. */
  detail?: string
}

export function HBarList({ items, thresholds = true, label }: { items: HBarItem[]; thresholds?: boolean; label: string }) {
  const host = useRef<HTMLDivElement>(null)
  const { tip, show, hide } = useHoverTip<HBarItem>()
  return (
    <div ref={host} className="relative">
      <ul className="flex flex-col gap-3" aria-label={label}>
        {items.map((it) => {
          const pct = it.max > 0 ? Math.min(100, Math.max(0, (it.value / it.max) * 100)) : 0
          const tone = thresholds ? gaugeTone('percent', pct) : 'none'
          const color = tone === 'down' ? 'var(--status-down)' : tone === 'warn' ? 'var(--status-warn)' : 'var(--chart-1)'
          return (
            <li
              key={it.key}
              tabIndex={0}
              onPointerEnter={(e) => show(e, it, host.current)}
              onPointerLeave={hide}
              onFocus={(e) => show(e, it, host.current)}
              onBlur={hide}
              className="rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <div className="mb-1 flex items-baseline gap-2 text-sm">
                <span className="min-w-0 flex-1 truncate font-medium">{it.label}</span>
                <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
                  {it.caption}
                  {tone === 'down' ? ', nearly full' : tone === 'warn' ? ', filling up' : ''}
                </span>
              </div>
              <div className="bg-muted h-2.5 overflow-hidden rounded-full" aria-hidden>
                <div className={cx('h-full rounded-full')} style={{ width: `${pct}%`, background: color }} />
              </div>
            </li>
          )
        })}
      </ul>
      {tip && (
        <FloatingTip x={tip.x} y={tip.y}>
          <TooltipBody
            heading={tip.item.label}
            rows={[
              { key: 'p', label: 'used', value: `${Math.round((tip.item.value / tip.item.max) * 100)}%` },
              { key: 'c', label: '', value: tip.item.caption },
              ...(tip.item.detail ? [{ key: 'd', label: '', value: tip.item.detail }] : []),
            ]}
          />
        </FloatingTip>
      )}
    </div>
  )
}
