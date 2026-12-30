'use client'

import { formatDate, formatRelativeTime, formatValue } from '@portalgoo/core/format'
import type { ResticSummary } from '@portalgoo/core/agent-protocol'
import { BarTimeline, ChartCard } from '@portalgoo/ui'
import { formatWhen } from '@portalgoo/ui/series'
import { useState } from 'react'
import { StatusDot } from '@/components/status-dot'
import type { EventRow } from '@/hooks/use-hosts'
import { cn } from '@/lib/utils'

/** A run event's data as stored (packages/db ingest: runData). */
export interface RunData {
  name: string
  result: string
  start: number
  end: number
  exitCode?: number
  durationSeconds: number | null
  restic?: ResticSummary[]
  log?: string[]
}

export interface Run extends RunData {
  ts: number
  id: number
}

/** What a run moved: totals over its restic summaries (a run can back up more than one set of folders). */
export function runTotals(run: Pick<RunData, 'restic'>) {
  const sums = run.restic ?? []
  if (!sums.length) return null
  const stored = sums.reduce((n, s) => n + (s.dataAddedPacked ?? s.dataAdded), 0)
  const added = sums.reduce((n, s) => n + s.dataAdded, 0)
  const scanned = sums.reduce((n, s) => n + s.bytesProcessed, 0)
  const seconds = sums.reduce((n, s) => n + s.durationSeconds, 0)
  const newFiles = sums.reduce((n, s) => n + s.filesNew + s.filesChanged, 0)
  return { stored, added, scanned, seconds, newFiles, rate: seconds > 0 ? stored / seconds : null, snapshots: sums.length }
}

/** "Uploaded 1.2 GB at 1.4 MB/s, 45 new or changed files, 300 GB checked" */
export function runSentence(run: Pick<RunData, 'restic'>): string | null {
  const t = runTotals(run)
  if (!t) return null
  const parts = [
    t.stored > 0
      ? `Stored ${formatValue(t.stored, 'bytes')}${t.rate ? ` at ${formatValue(t.rate, 'bytesPerSecond')}` : ''}`
      : 'Nothing new to store',
    `${formatValue(t.newFiles, 'integer')} new or changed file${t.newFiles === 1 ? '' : 's'}`,
    `${formatValue(t.scanned, 'bytes')} checked`,
  ]
  return parts.join(', ')
}

function asRuns(events: EventRow[]): Run[] {
  return events
    .filter((e) => e.kind === 'run' && e.data && typeof e.data === 'object')
    .map((e) => ({ ...(e.data as RunData), ts: e.ts, id: e.id }))
}

const ok = (r: { result?: string }) => r.result === 'success'

/**
 * The machine view's Backups card (SPEC.md "Machine view", Backups): one bar per run for the chosen job, then each
 * job's last run with what it stored and how fast, and its log. Older agents send no runs; then the bars come from
 * result changes (unit events) and only the last-run lines show.
 */
export function BackupsCard({
  units,
  metrics,
  states,
  events,
  now,
}: {
  units: string[]
  metrics: Record<string, number>
  states: Record<string, string>
  /** Run and unit events, newest first. */
  events: EventRow[]
  now: number
}) {
  const runs = asRuns(events)
  const withRuns = units.filter((u) => runs.some((r) => r.name === u))
  const [picked, setPicked] = useState<string | null>(null)
  const job = picked && withRuns.includes(picked) ? picked : (withRuns[0] ?? null)
  const jobRuns = runs.filter((r) => r.name === job)
  const unitEvents = events.filter((e) => e.kind === 'unit')

  const failing = units.filter((u) => states[`unit.${u}.result`] && states[`unit.${u}.result`] !== 'success')
  const summary = failing.length
    ? `${failing.length} of ${units.length} failing: ${failing.join(', ')}`
    : `${units.length} scheduled job${units.length > 1 ? 's' : ''}, all fine`

  return (
    <ChartCard
      title="Backups"
      summary={summary}
      actions={
        withRuns.length > 1 ? (
          <label className="text-muted-foreground flex items-center gap-2 text-xs">
            <span className="sr-only sm:not-sr-only">Chart</span>
            <select
              value={job ?? ''}
              onChange={(e) => setPicked(e.target.value)}
              className="bg-background text-foreground h-8 rounded-md border px-2 text-xs"
            >
              {withRuns.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
          </label>
        ) : undefined
      }
      table={
        jobRuns.length > 0 ? (
          <table className="w-full text-left text-xs tabular-nums">
            <caption className="sr-only">Runs of {job}, newest first</caption>
            <thead className="text-muted-foreground">
              <tr>
                <th className="py-1 font-medium">Finished</th>
                <th className="py-1 font-medium">Result</th>
                <th className="py-1 font-medium">Took</th>
                <th className="py-1 font-medium">Stored</th>
                <th className="py-1 font-medium">Speed</th>
              </tr>
            </thead>
            <tbody>
              {jobRuns.map((r) => {
                const t = runTotals(r)
                return (
                  <tr key={r.id} className="border-t">
                    <td className="py-1">{formatDate(r.end)}</td>
                    <td className="py-1">{ok(r) ? 'OK' : r.result}</td>
                    <td className="py-1">{r.durationSeconds != null ? formatValue(r.durationSeconds, 'duration') : ''}</td>
                    <td className="py-1">{t ? formatValue(t.stored, 'bytes') : ''}</td>
                    <td className="py-1">{t?.rate ? formatValue(t.rate, 'bytesPerSecond') : ''}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        ) : undefined
      }
    >
      {jobRuns.length > 0 ? (
        <BarTimeline
          label={`How long each run of ${job} took, last 30 days`}
          format="duration"
          bars={jobRuns
            .slice()
            .reverse()
            .map((r) => ({
              ts: r.end,
              value: r.durationSeconds,
              result: ok(r) ? ('ok' as const) : ('failed' as const),
              note: runSentence(r) ?? undefined,
            }))}
        />
      ) : (
        unitEvents.length > 0 && (
          <BarTimeline
            label="Backup results"
            format="duration"
            bars={unitEvents
              .slice()
              .reverse()
              .map((e) => {
                const d = (e.data ?? {}) as { to?: string; name?: string }
                return {
                  ts: e.ts,
                  value: null,
                  result: d.to === 'success' ? ('ok' as const) : d.to ? ('failed' as const) : ('none' as const),
                  note: d.name,
                }
              })}
          />
        )
      )}
      <ul className="divide-y text-sm">
        {units.map((u) => (
          <JobRow
            key={u}
            unit={u}
            result={states[`unit.${u}.result`]}
            last={metrics[`unit.${u}.last_run`]}
            next={metrics[`unit.${u}.next_run`]}
            run={runs.find((r) => r.name === u)}
            now={now}
          />
        ))}
      </ul>
    </ChartCard>
  )
}

function JobRow({
  unit,
  result,
  last,
  next,
  run,
  now,
}: {
  unit: string
  result?: string
  last?: number
  next?: number
  run?: Run
  now: number
}) {
  const good = result === 'success'
  const sentence = run ? runSentence(run) : null
  const log = run?.log ?? []
  return (
    <li className="flex flex-col gap-1 py-2.5">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <span className="min-w-0 flex-1 font-medium">{unit}</span>
        <StatusDot
          status={result ? (good ? 'up' : 'down') : 'unknown'}
          word={result ? (good ? 'Last run OK' : `Last run: ${result}`) : 'No run yet'}
          showWord
        />
      </div>
      <p className="text-muted-foreground text-xs">
        {last ? `Last ran ${formatRelativeTime(last, now)}` : 'Not run yet'}
        {run?.durationSeconds != null ? `, took ${formatValue(run.durationSeconds, 'duration')}` : ''}
        {next ? `. Next ${formatWhen(next, '7d')}` : ''}
      </p>
      {sentence && <p className="text-xs tabular-nums">{sentence}</p>}
      {log.length > 0 && (
        <details className="group text-xs">
          <summary className="text-muted-foreground hover:text-foreground w-fit cursor-pointer rounded-sm py-1 select-none focus-visible:outline-2">
            Log of the last run ({log.length} line{log.length === 1 ? '' : 's'}
            {run && !good && run.exitCode != null ? `, exit code ${run.exitCode}` : ''})
          </summary>
          <pre
            className={cn(
              'bg-muted/60 mt-1 max-h-72 overflow-auto rounded-md p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-all',
            )}
          >
            {log.join('\n')}
          </pre>
        </details>
      )}
    </li>
  )
}
