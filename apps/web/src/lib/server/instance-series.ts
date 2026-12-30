import type { Format } from '@portalgoo/core/format'
import type { AnyIntegration } from '@portalgoo/core/integration'
import type { SeriesData, SeriesResponse } from '@portalgoo/db'

/** One series in `GET /api/integrations/:id/series`: the host shape plus what the integration says about it. */
export interface InstanceSeriesData extends SeriesData {
  /** The history key it comes from: "database_sizes" for "database_sizes.app". */
  history: string | null
  /** For perItem history, the item: "app". */
  item: string | null
  label: string | null
  format: Format | null
  /** Which value a chart should read: avg, min, max, or last (read avg; samples are one per poll). */
  aggregate: 'avg' | 'min' | 'max' | 'last' | null
}

export interface InstanceSeriesResponse extends Omit<SeriesResponse, 'series'> {
  series: InstanceSeriesData[]
}

const UNITS: Partial<Record<Format, string>> = {
  percent: '%',
  bytes: 'B',
  bytesPerSecond: 'B/s',
  bitsPerSecond: 'bit/s',
  celsius: '°C',
  duration: 's',
}

/** Adds label, format, aggregate and a unit from the integration's history and field declarations. */
export function describeInstanceSeries(def: AnyIntegration | undefined, res: SeriesResponse): InstanceSeriesResponse {
  return {
    ...res,
    series: res.series.map((s) => {
      const hist = def?.history ?? {}
      let history: string | null = null
      let item: string | null = null
      if (hist[s.key] && !hist[s.key]!.perItem) history = s.key
      else
        for (const [k, h] of Object.entries(hist))
          if (h.perItem && s.key.startsWith(`${k}.`)) {
            history = k
            item = s.key.slice(k.length + 1)
            break
          }
      const h = history ? hist[history] : undefined
      const field = history && !h?.perItem ? def?.fields[history] : undefined
      const format = (h?.format ?? field?.format ?? null) as Format | null
      const label = item ? `${h?.label ?? history}: ${item}` : (h?.label ?? field?.label ?? null)
      return {
        ...s,
        unit: s.unit ?? field?.unit ?? (format ? (UNITS[format] ?? null) : null),
        history,
        item,
        label,
        format,
        aggregate: h?.aggregate ?? null,
      }
    }),
  }
}
