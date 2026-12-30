import { gaugeTone } from '@portalgoo/core/status'
import { formatValue } from '@portalgoo/core/format'
import type { Gauge } from '@/lib/host-gauges'
import { cn } from '@/lib/utils'

/**
 * A fleet card's gauge: label, value and a bar that turns the warn colour at 80% and the down colour at 90% (75 and
 * 85 °C for temperature). Past a threshold the value gets a mark too, so colour isn't the only signal.
 */
export function GaugeBar({ gauge }: { gauge: Gauge }) {
  const v = gauge.value
  const fill = v == null ? 0 : Math.min(100, Math.max(0, (v / gauge.max) * 100))
  const tone = gauge.thresholds ? gaugeTone(gauge.thresholds, v) : 'none'
  const shown = formatValue(v, gauge.format)
  return (
    <div className="min-w-0" title={gauge.caption ? `${gauge.label}: ${shown}, ${gauge.caption}` : undefined}>
      <div className="flex items-baseline justify-between gap-1 text-xs">
        <span className="text-muted-foreground truncate">{gauge.label}</span>
        <span className={cn('font-medium tabular-nums', tone === 'down' && 'underline decoration-2 underline-offset-2')}>
          {tone === 'down' ? '▲ ' : tone === 'warn' ? '△ ' : ''}
          {shown}
        </span>
      </div>
      <div className="bg-muted mt-1 h-1.5 overflow-hidden rounded-full" aria-hidden>
        <div
          className={cn(
            'h-full rounded-full',
            tone === 'down' ? 'bg-status-down' : tone === 'warn' ? 'bg-status-warn' : 'bg-foreground/70',
          )}
          style={{ width: `${fill}%` }}
        />
      </div>
    </div>
  )
}
