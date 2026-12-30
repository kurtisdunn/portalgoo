/**
 * Sparkline: a tiny line for tables and tiles, no axes. Gaps stay gaps. Its title gives the last value, and the
 * table it sits in carries the exact numbers.
 */
import type { Slot } from './common'

export function Sparkline({
  values,
  label,
  slot = 1,
  width = 96,
  height = 24,
  max,
}: {
  values: (number | null)[]
  label: string
  slot?: Slot
  width?: number
  height?: number
  /** Top of the scale; default the data's max. */
  max?: number
}) {
  const nums = values.filter((v): v is number => v != null && Number.isFinite(v))
  const top = max ?? Math.max(1e-9, ...nums)
  const n = values.length
  let d = ''
  let pen = false
  values.forEach((v, i) => {
    if (v == null || !Number.isFinite(v)) {
      pen = false
      return
    }
    const x = n > 1 ? (i / (n - 1)) * (width - 2) + 1 : width / 2
    const y = height - 1 - (Math.min(v, top) / top) * (height - 2)
    d += `${pen ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)} `
    pen = true
  })
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label} className="overflow-visible">
      <title>{label}</title>
      <path d={d} fill="none" stroke={`var(--chart-${slot})`} strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  )
}
