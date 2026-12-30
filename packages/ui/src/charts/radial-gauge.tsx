'use client'

/**
 * RadialGauge (SPEC.md "Now"): one value against a known maximum, the number in the middle. The arc turns the warn
 * or down status colour past its thresholds (yellow at 80%, red at 90%; 75 and 85 °C), and the word under the
 * number says so too, so colour is never the only signal.
 */
import { gaugeTone } from '@portalgoo/core/status'
import { formatValue, type Format } from '@portalgoo/core/format'

export interface RadialGaugeProps {
  label: string
  value: number | null
  /** The scale's top: 100 for percentages, 100 °C for temperature. */
  max: number
  format: Format
  unit?: string
  /** Threshold rules: percent (80/90) or celsius (75/85). None for other measures. */
  thresholds?: 'percent' | 'celsius'
  /** Small text under the label: "212 GB of 500 GB". */
  caption?: string
  size?: number
}

const START = 135 // degrees, clockwise from 3 o'clock
const SWEEP = 270

function arc(cx: number, cy: number, r: number, from: number, to: number) {
  const p = (deg: number) => {
    const a = (deg * Math.PI) / 180
    // Rounded: Node and the browser can differ in the last digits of cos/sin, which breaks hydration.
    const round = (n: number) => Math.round(n * 1000) / 1000
    return [round(cx + r * Math.cos(a)), round(cy + r * Math.sin(a))] as const
  }
  const [x1, y1] = p(from)
  const [x2, y2] = p(to)
  return `M ${x1} ${y1} A ${r} ${r} 0 ${to - from > 180 ? 1 : 0} 1 ${x2} ${y2}`
}

export function RadialGauge({ label, value, max, format, unit, thresholds, caption, size = 112 }: RadialGaugeProps) {
  const has = value != null && Number.isFinite(value)
  const frac = has ? Math.min(1, Math.max(0, value / max)) : 0
  const tone = thresholds && has ? gaugeTone(thresholds, value) : 'none'
  const color = tone === 'down' ? 'var(--status-down)' : tone === 'warn' ? 'var(--status-warn)' : 'var(--chart-1)'
  const words = tone === 'down' ? 'High' : tone === 'warn' ? 'Getting high' : null
  const c = size / 2
  const r = c - 8
  const shown = formatValue(has ? value : null, format, { unit })
  return (
    <figure
      className="flex min-w-0 flex-col items-center gap-1"
      aria-label={`${label}: ${shown}${words ? `, ${words.toLowerCase()}` : ''}`}
    >
      <svg width={size} height={size * 0.86} viewBox={`0 0 ${size} ${size * 0.86}`} aria-hidden>
        <title>{`${label}: ${shown}`}</title>
        <path
          d={arc(c, c, r, START, START + SWEEP)}
          fill="none"
          stroke="var(--muted)"
          strokeWidth={8}
          strokeLinecap="round"
        />
        {has && frac > 0 && (
          <path
            d={arc(c, c, r, START, START + SWEEP * Math.max(frac, 0.005))}
            fill="none"
            stroke={color}
            strokeWidth={8}
            strokeLinecap="round"
          />
        )}
        <text
          x={c}
          y={c + 2}
          textAnchor="middle"
          dominantBaseline="middle"
          className="fill-foreground"
          fontSize={size / 5.2}
          fontWeight={600}
        >
          {shown}
        </text>
        {words && (
          <text x={c} y={c + size / 5} textAnchor="middle" className="fill-muted-foreground" fontSize={10.5}>
            {words}
          </text>
        )}
      </svg>
      <figcaption className="text-center text-sm leading-tight">
        <span className="font-medium">{label}</span>
        {caption && <span className="text-muted-foreground block text-xs">{caption}</span>}
      </figcaption>
    </figure>
  )
}
