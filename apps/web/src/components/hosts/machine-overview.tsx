'use client'

/**
 * The machine view's Overview tab and header pieces (SPEC.md "The machine view"): summary chips, the expandable
 * health card, the "Right now" grid of metric cards, the "Running here" panel, and the Trends panel with its view
 * picker. Pure presentation: MachineView works out the numbers and passes them in.
 */
import { formatRelativeTime, formatValue, type Format } from '@portalgoo/core/format'
import { gaugeTone } from '@portalgoo/core/status'
import { ChartCard, TimeAreaChart, TimeLineChart, TimeTable, type SeriesSpec } from '@portalgoo/ui'
import type { RangeName, TimeRow } from '@portalgoo/ui/series'
import { AlertTriangle, ChevronDown } from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'
import { StatusDot } from '@/components/status-dot'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { Gauge } from '@/lib/host-gauges'
import type { HostView } from '@/lib/server/hosts'
import { cn } from '@/lib/utils'

export const RANGE_WORDS: Record<RangeName, string> = {
  '1h': 'the last hour',
  '24h': 'the last 24 hours',
  '7d': 'the last 7 days',
  '30d': 'the last 30 days',
  '1y': 'the last year',
}

export type Tone = 'up' | 'warn' | 'down' | 'none'

// Colour sits on a dot; the words stay in a text colour, so they pass contrast in both themes (status yellow on
// white doesn't) and colour is never the only signal.
const TONE_DOT: Record<Tone, string | null> = {
  up: 'bg-status-up',
  warn: 'bg-status-warn',
  down: 'bg-status-down',
  none: null,
}

/** The note on a metric card: quiet text, with a status dot when it means something. */
export function Indicator({ tone = 'none', children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span className="text-muted-foreground inline-flex max-w-full items-center gap-1.5 text-xs tabular-nums">
      {TONE_DOT[tone] && <span aria-hidden className={cn('size-1.5 shrink-0 rounded-full', TONE_DOT[tone])} />}
      <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
    </span>
  )
}

// ---------------------------------------------------------------------------------------------- header

/** The key facts under the host's name, as one line: OS, CPU, memory, uptime, containers. */
export function HostChips({ host, containers }: { host: HostView; containers: { running: number; total: number } }) {
  const inv = host.snapshot?.inventory
  const up = host.snapshot?.metrics['uptime.seconds']
  const os = inv ? [inv.os, inv.osVersion].filter(Boolean).join(' ') : ''
  const facts: ReactNode[] = []
  if (os) facts.push(os)
  if (inv?.cores) facts.push(<span title={inv.cpuModel ?? undefined}>{inv.cores} cores</span>)
  if (inv?.memTotal) facts.push(`${formatValue(inv.memTotal, 'bytes')} memory`)
  if (up != null && host.state !== 'asleep') facts.push(`up ${formatValue(up, 'duration')}`)
  if (containers.total > 0) facts.push(`${containers.running} of ${containers.total} containers running`)
  if (!host.agent) facts.push('checked by ping')
  if (!facts.length) return null
  return (
    // Running text, so a narrow screen breaks the line between words rather than starting a line with a dot.
    <p aria-label="Summary" className="text-muted-foreground text-sm leading-relaxed tabular-nums">
      {facts.map((f, i) => (
        <span key={i}>
          {i > 0 && ' · '}
          {f}
        </span>
      ))}
    </p>
  )
}

/**
 * Overall health beside the header: the state and availability up front, and what needs a look (plus agent details)
 * behind a disclosure button.
 */
export function HealthSummary({
  host,
  now,
  range,
  availability,
  issues,
}: {
  host: HostView
  now: number
  range: RangeName
  availability: string | null
  issues: string[]
}) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const agent = host.snapshot?.agent
  const flagged = issues.length > 0
  return (
    <section
      aria-labelledby={`${id}-h`}
      className={cn(
        'flex min-w-0 flex-col rounded-xl border px-4 py-3',
        flagged ? 'bg-status-warn/10 border-status-warn/40' : 'bg-muted/40',
      )}
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h3 id={`${id}-h`} className="flex items-center gap-2">
          <span className="sr-only">Health: </span>
          <StatusDot status={host.state} word={host.pill} showWord={false} />
          <span className="font-heading text-base font-medium">{host.pill}</span>
        </h3>
        <p className="text-muted-foreground text-sm">
          {availability ? `${availability} over ${RANGE_WORDS[range]}` : 'No uptime history yet'}
        </p>
        {flagged && (
          <ul className="flex min-w-0 basis-full flex-col gap-1 text-sm lg:basis-auto lg:flex-1">
            {issues.map((i) => (
              <li key={i} className="flex gap-2">
                <AlertTriangle aria-hidden className="text-status-warn mt-0.5 size-4 shrink-0" />
                <span className="min-w-0 [overflow-wrap:anywhere]">{i}</span>
              </li>
            ))}
          </ul>
        )}
        <button
          type="button"
          aria-expanded={open}
          aria-controls={`${id}-d`}
          onClick={() => setOpen((o) => !o)}
          className="text-muted-foreground hover:text-foreground ml-auto flex min-h-11 cursor-pointer items-center gap-1 rounded-md text-xs transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none sm:min-h-8"
        >
          Details
          <ChevronDown
            aria-hidden
            className={cn('size-4 shrink-0 transition-transform duration-200 motion-reduce:transition-none', open && 'rotate-180')}
          />
        </button>
      </div>
      <dl
        id={`${id}-d`}
        hidden={!open}
        className="text-muted-foreground mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 border-t pt-2 text-xs sm:grid-cols-[auto_1fr_auto_1fr]"
      >
        <dt>Last heard from</dt>
        <dd className="text-foreground">{host.lastSeen ? formatRelativeTime(host.lastSeen, now) : 'Not yet'}</dd>
        <dt>Watched by</dt>
        <dd className="text-foreground">{host.agent ? 'Portalgoo agent' : 'Ping only'}</dd>
        {agent && (
          <>
            <dt>Agent</dt>
            <dd className="text-foreground">
              {agent.version}, {agent.os}/{agent.arch}
            </dd>
          </>
        )}
        {host.snapshot?.inventory?.cpuModel && (
          <>
            <dt>CPU</dt>
            <dd className="text-foreground">{host.snapshot.inventory.cpuModel}</dd>
          </>
        )}
      </dl>
    </section>
  )
}

// ---------------------------------------------------------------------------------------------- right now

export interface MetricCardData {
  gauge: Gauge
  /** The indicator chip: change against the range average, room left, or when it fills. */
  note?: { text: string; tone?: Tone }
}

function MetricCard({ gauge, note }: MetricCardData) {
  const t = gauge.thresholds ? gaugeTone(gauge.thresholds, gauge.value) : 'none'
  const tone: Tone = t === 'up' || t === 'warn' || t === 'down' ? t : 'none'
  const value =
    gauge.value == null ? '–' : formatValue(gauge.value, gauge.format, gauge.format === 'number' ? { decimals: 2 } : {})
  return (
    <li
      className={cn(
        'bg-card text-card-foreground flex min-w-0 flex-col gap-2 rounded-xl border p-4 shadow-xs',
        tone === 'warn' && 'border-status-warn/70',
        tone === 'down' && 'border-status-down/60',
      )}
    >
      <span className="text-muted-foreground flex items-center gap-1.5 text-sm">
        {gauge.label}
        {(tone === 'warn' || tone === 'down') && (
          <>
            <span aria-hidden className={cn('size-2 rounded-full', TONE_DOT[tone])} />
            <span className="sr-only">{tone === 'down' ? ', critical' : ', high'}</span>
          </>
        )}
      </span>
      <span className="font-heading text-2xl leading-none font-medium tabular-nums">{value}</span>
      {(note || gauge.caption) && (
        <span className="flex flex-col gap-0.5">
          {note && <Indicator tone={note.tone}>{note.text}</Indicator>}
          {gauge.caption && <span className="text-muted-foreground text-xs">{gauge.caption}</span>}
        </span>
      )}
    </li>
  )
}

export function RightNow({ cards, asOf }: { cards: MetricCardData[]; asOf: string | null }) {
  return (
    <section aria-labelledby="right-now" className="flex min-w-0 flex-col gap-3">
      <div className="flex items-baseline gap-3">
        <h3 id="right-now" className="font-heading text-lg font-medium">
          Right now
        </h3>
        <p className="text-muted-foreground text-sm">{asOf ? `Last reading ${asOf}` : 'No reading yet'}</p>
      </div>
      {/* As many columns as readings on a laptop, so three cards never leave a hole and six fit on one row. */}
      <ul
        style={{ '--n': Math.min(Math.max(cards.length, 1), 6) } as React.CSSProperties}
        className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:[grid-template-columns:repeat(var(--n),minmax(0,1fr))]"
      >
        {cards.map((c) => (
          <MetricCard key={c.gauge.key} {...c} />
        ))}
      </ul>
    </section>
  )
}

/** Below the grid: what runs on the host, a link to the full list, and the host's main action. */
export function RunningHere({
  title,
  headline,
  children,
  more,
  action,
  empty,
}: {
  title: string
  headline?: string
  children?: ReactNode
  /** "All 20 containers": switches tab or opens the full record. */
  more?: { label: string; onClick: () => void }
  action?: ReactNode
  /** Shown instead of the body when there's nothing yet: how to get the first data in. */
  empty?: ReactNode
}) {
  return (
    <section
      aria-labelledby="running-here"
      className="bg-card text-card-foreground flex min-w-0 flex-col gap-3 rounded-xl border p-4 shadow-xs"
    >
      <header className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <div className="min-w-0">
          <h3 id="running-here" className="font-heading text-base leading-tight font-medium">
            {title}
          </h3>
          {headline && !empty && <p className="text-muted-foreground mt-0.5 text-sm tabular-nums">{headline}</p>}
        </div>
        {more && !empty && (
          <Button variant="link" size="sm" className="h-auto min-h-8 px-0" onClick={more.onClick}>
            {more.label}
          </Button>
        )}
      </header>
      {empty ? (
        <div className="flex flex-col items-start gap-3 text-sm">
          <div className="text-muted-foreground">{empty}</div>
          {action}
        </div>
      ) : (
        <>
          {children}
          {action && <div className="flex flex-wrap gap-2">{action}</div>}
        </>
      )}
    </section>
  )
}

// ---------------------------------------------------------------------------------------------- trends

export interface TrendView {
  key: string
  /** Its name in the view picker and on the card. */
  title: string
  /** Comparison chart: one or two series in the same unit. */
  series: SeriesSpec[]
  rows: TimeRow[]
  format: Format
  kind: 'area' | 'line'
  stacked?: boolean
  yDomain?: [number | 'auto', number | 'auto']
  references?: { y: number; label: string }[]
  bands?: { from: number; to: number; tone: 'warn' | 'down' }[]
  markers?: { ts: number; label: string }[]
  summary?: string | null
  /** Shown between the picker and the chart when this view has something worth a look. */
  notice?: string | null
  /** The chart's accessible description. */
  label: string
}

export function Trends({
  views,
  range,
  isAsleep,
  empty,
}: {
  views: TrendView[]
  range: RangeName
  isAsleep: (ts: number) => boolean
  /** Why there's no chart. */
  empty: string
}) {
  const firstNotice = views.find((v) => v.notice)?.key
  const [picked, setPicked] = useState<string | null>(null)
  const view = views.find((v) => v.key === (picked ?? firstNotice)) ?? views[0]
  const id = useId()
  return (
    <section aria-labelledby="trends" className="flex min-w-0 flex-col gap-3">
      <h3 id="trends" className="sr-only">
        Trends over {RANGE_WORDS[range]}
      </h3>
      {!view ? (
        <p className="bg-card text-muted-foreground rounded-xl border border-dashed p-6 text-center text-sm">{empty}</p>
      ) : (
        <>
          {view.notice && (
            <p
              role="status"
              className="bg-status-warn/10 border-status-warn/40 flex items-start gap-2 rounded-lg border px-3 py-2 text-sm"
            >
              <AlertTriangle aria-hidden className="text-status-warn mt-0.5 size-4 shrink-0" />
              {view.notice}
            </p>
          )}
          <TrendCard
            view={view}
            range={range}
            isAsleep={isAsleep}
            actions={
              views.length > 1 ? (
                <div className="w-full sm:w-56">
                  <label htmlFor={`${id}-v`} className="sr-only">
                    Chart to show
                  </label>
                  <Select value={view.key} onValueChange={setPicked}>
                    <SelectTrigger
                      id={`${id}-v`}
                      className="h-11 w-full sm:h-8 data-[size=default]:h-11 sm:data-[size=default]:h-8"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {views.map((v) => (
                        <SelectItem key={v.key} value={v.key}>
                          {v.title}
                          {v.notice && (
                            <>
                              <span aria-hidden className="bg-status-warn size-1.5 shrink-0 rounded-full" />
                              <span className="sr-only">, needs a look</span>
                            </>
                          )}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ) : undefined
            }
          />
        </>
      )}
    </section>
  )
}

/** One trend as a chart card, with the table switch. */
export function TrendCard({
  view,
  range,
  isAsleep,
  actions,
}: {
  view: TrendView
  range: RangeName
  isAsleep: (ts: number) => boolean
  /** In the card's header, before the chart/table switch: the Overview's chart picker. */
  actions?: ReactNode
}) {
  return (
    <ChartCard
      title={view.title}
      summary={view.summary ?? undefined}
      actions={actions}
      table={
        <TimeTable
          rows={view.rows}
          series={view.series}
          range={range}
          format={{ format: view.format }}
          caption={view.title}
        />
      }
    >
      {view.kind === 'area' ? (
        <TimeAreaChart
          data={view.rows}
          series={view.series}
          stacked={view.stacked}
          range={range}
          format={view.format}
          yDomain={view.yDomain}
          references={view.references}
          isAsleep={isAsleep}
          label={view.label}
        />
      ) : (
        <TimeLineChart
          data={view.rows}
          series={view.series}
          range={range}
          format={view.format}
          yDomain={view.yDomain}
          references={view.references}
          bands={view.bands}
          markers={view.markers}
          isAsleep={isAsleep}
          label={view.label}
        />
      )}
    </ChartCard>
  )
}
