'use client'

/**
 * Detail panels from the integrations that run on a host (`Stats.data.panel`, see @portalgoo/core/panel), drawn as cards
 * in the machine view: stat grids, tables, and charts of the instance's own history. Each tile's data comes from the
 * same query as the tile itself, so opening the machine view costs no extra calls to the app.
 */
import { formatValue, type Format } from '@portalgoo/core/format'
import { panelOf, type PanelSection, type PanelStat, type PanelTone } from '@portalgoo/core/panel'
import { ChartCard, TimeAreaChart, TimeLineChart, TimeTable, type SeriesSpec } from '@portalgoo/ui'
import { hasData, summarise, toRows, type RangeName } from '@portalgoo/ui/series'
import { useMemo } from 'react'
import type { ResolvedTile } from '@/lib/dashboard-layout'
import { useTile } from '@/hooks/use-tile'
import { useInstanceSeries } from '@/hooks/use-hosts'
import { cn } from '@/lib/utils'

const TONE_DOT: Record<PanelTone, string> = {
  ok: 'bg-status-up',
  warn: 'bg-status-warn',
  bad: 'bg-status-down',
  muted: 'bg-status-asleep',
}
const TONE_WORD: Record<PanelTone, string> = { ok: 'Fine', warn: 'Needs a look', bad: 'Problem', muted: 'Inactive' }

function ToneDot({ tone }: { tone?: PanelTone }) {
  if (!tone) return null
  return (
    <>
      <span aria-hidden className={cn('inline-block size-2 shrink-0 rounded-full', TONE_DOT[tone])} />
      <span className="sr-only">{TONE_WORD[tone]}: </span>
    </>
  )
}

const show = (v: number | string | null, format: Format | undefined, unit: string | undefined, now: number) =>
  v == null ? '–' : typeof v === 'string' && !format ? v : formatValue(v, format ?? 'text', { unit, now })

function Stats({ stats, now }: { stats: PanelStat[]; now: number }) {
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
      {stats.map((s) => (
        <div key={s.label} className="flex min-w-0 flex-col">
          <dt className="text-muted-foreground truncate text-xs">{s.label}</dt>
          <dd className="flex min-w-0 items-center gap-1.5 text-base font-medium tabular-nums">
            <ToneDot tone={s.tone} />
            <span className="truncate">{show(s.value, s.format, s.unit, now)}</span>
          </dd>
          {s.note && (
            <dd className={cn('text-xs', s.tone === 'warn' || s.tone === 'bad' ? 'text-foreground' : 'text-muted-foreground')}>
              {s.note}
            </dd>
          )}
        </div>
      ))}
    </dl>
  )
}

const isNumeric = (f?: Format) => !!f && f !== 'text'

function Table({ section, now }: { section: Extract<PanelSection, { kind: 'table' }>; now: number }) {
  if (!section.rows.length) return <p className="text-muted-foreground text-sm">Nothing to show yet</p>
  return (
    <div className="relative overflow-x-auto rounded-lg border" tabIndex={0} role="region" aria-label={`${section.title}, scrollable table`}>
      <table className="w-full text-sm tabular-nums">
        <caption className="sr-only">{section.title}</caption>
        <thead className="text-muted-foreground bg-muted/40 text-xs">
          <tr>
            {section.columns.map((c, i) => (
              <th
                key={i}
                scope="col"
                className={cn('px-3 py-1.5 font-medium whitespace-nowrap', isNumeric(c.format) ? 'text-right' : 'text-left')}
              >
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {section.rows.map((r, ri) => (
            <tr key={ri} className="border-t">
              {section.columns.map((c, ci) => {
                const text = show(r.cells[ci] ?? null, c.format, c.unit, now)
                if (ci === 0)
                  return (
                    <th key={ci} scope="row" className="px-3 py-1.5 text-left font-medium whitespace-nowrap">
                      <span className="inline-flex items-center gap-1.5">
                        <ToneDot tone={r.tone} />
                        {text}
                      </span>
                    </th>
                  )
                return (
                  <td
                    key={ci}
                    className={cn(
                      'px-3 py-1.5 whitespace-nowrap',
                      isNumeric(c.format) ? 'text-right' : 'text-muted-foreground text-left',
                    )}
                  >
                    {text}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

const RANGE_WORDS: Record<RangeName, string> = {
  '1h': 'the last hour',
  '24h': 'the last 24 hours',
  '7d': 'the last 7 days',
  '30d': 'the last 30 days',
  '1y': 'the last year',
}

function HistoryChart({
  instanceId,
  section,
  range,
}: {
  instanceId: string
  section: Extract<PanelSection, { kind: 'chart' }>
  range: RangeName
}) {
  const q = useInstanceSeries(instanceId, section.history, range)
  const series = q.data?.series ?? []
  const rows = useMemo(
    () => toRows(q.data, Object.fromEntries(section.history.map((k) => [k, k]))),
    [q.data, section.history],
  )
  const specs: SeriesSpec[] = section.history.map((k) => {
    const s = series.find((x) => x.key === k)
    return { key: k, label: s?.label ?? k, ...(s?.format ? { format: s.format } : {}), ...(s?.unit ? { unit: s.unit } : {}) }
  })
  if (!hasData(rows, section.history)) return null
  const first = series.find((x) => x.key === section.history[0])
  const format: Format = first?.format ?? 'number'
  const unit = first?.unit ?? undefined
  const Chart = section.style === 'line' ? TimeLineChart : TimeAreaChart
  const label = `${section.title} over ${RANGE_WORDS[range]}`
  return (
    <ChartCard
      title={section.title}
      summary={
        section.summary ??
        summarise(rows, section.history[0]!, format, range, unit)?.replace('Averaged', `${specs[0]!.label} averaged`) ??
        undefined
      }
      className={cn(section.wide && 'lg:col-span-2', q.isPlaceholderData && 'opacity-70')}
      table={<TimeTable rows={rows} series={specs} range={range} format={{ format, unit }} caption={section.title} />}
    >
      <Chart
        data={rows}
        series={specs}
        range={range}
        format={format}
        unit={unit}
        yDomain={format === 'percent' ? [0, 100] : undefined}
        directLabels={false}
        label={label}
      />
    </ChartCard>
  )
}

function TilePanel({ tile, range, now, pollMs }: { tile: ResolvedTile; range: RangeName; now: number; pollMs: number }) {
  const q = useTile(tile.id, pollMs)
  const panel = panelOf(q.data?.data)
  if (!panel || !tile.integration) return null
  return (
    <>
      {panel.sections.map((s, i) =>
        s.kind === 'chart' ? (
          <HistoryChart key={i} instanceId={tile.integration!} section={s} range={range} />
        ) : (
          <ChartCard
            key={i}
            title={s.title}
            summary={s.summary}
            className={cn((s.wide || (s.kind === 'table' && s.columns.length > 4)) && 'lg:col-span-2')}
          >
            {s.kind === 'stats' ? <Stats stats={s.stats} now={now} /> : <Table section={s} now={now} />}
          </ChartCard>
        ),
      )}
    </>
  )
}

/** One card per panel section, for every integration tile on this host that offers a panel. Renders into a grid. */
export function IntegrationPanels({
  tiles,
  range,
  now,
  pollMs,
}: {
  tiles: ResolvedTile[]
  range: RangeName
  now: number
  pollMs: number
}) {
  return (
    <>
      {tiles
        .filter((t, i) => t.integration && tiles.findIndex((x) => x.integration === t.integration) === i)
        .map((t) => (
          <TilePanel key={t.id} tile={t} range={range} now={now} pollMs={pollMs} />
        ))}
    </>
  )
}
