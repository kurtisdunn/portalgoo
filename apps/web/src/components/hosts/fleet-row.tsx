'use client'

/**
 * The fleet row (SPEC.md "Fleet row"): one card per host, left to right: icon, name, role, a status pill, four gauges
 * and a details line. Clicking a card opens the machine view; the card has no other link.
 */
import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import { ConfigIcon } from '@/components/icon'
import { StatusDot } from '@/components/status-dot'
import { useHosts } from '@/hooks/use-hosts'
import { detailsLine, hostGauges } from '@/lib/host-gauges'
import type { HostsResponse, HostView } from '@/lib/server/hosts'
import { GaugeBar } from './gauge-bar'
import { formatValue } from '@portalgoo/core/format'
import { gaugeTone } from '@portalgoo/core/status'

export function FleetCard({ host, now }: { host: HostView; now: number }) {
  const gauges = hostGauges(host)
  const details = detailsLine(host, now)
  // The reading over its limit, said in words on the card, worst first: "Disk at 99%".
  const over = gauges
    .map((g) => ({ g, tone: g.thresholds ? gaugeTone(g.thresholds, g.value) : 'none' }))
    .filter((x) => x.tone === 'down' || x.tone === 'warn')
    .sort((a, b) => (a.tone === b.tone ? 0 : a.tone === 'down' ? -1 : 1))
  const quiet = host.state === 'asleep' || host.state === 'unknown'
  // The pill already says "No data yet"; repeating it underneath adds nothing.
  const reason = host.state !== 'up' && host.state !== 'unknown' && host.reason !== host.pill ? `${host.reason}. ` : ''
  return (
    <Link
      href={`/hosts/${encodeURIComponent(host.id)}`}
      scroll={false}
      className="group/card bg-card text-card-foreground hover:border-foreground/25 focus-visible:ring-ring flex min-w-0 flex-col gap-3 rounded-xl border p-4 shadow-xs transition-colors focus-visible:ring-2 focus-visible:outline-none"
    >
      <div className="flex items-start gap-3">
        <span className="bg-muted text-foreground/80 flex size-8 shrink-0 items-center justify-center rounded-lg">
          <ConfigIcon name={host.icon ?? 'server'} fallback={host.name} className="size-4.5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm leading-tight font-medium">{host.name}</p>
          {host.role && <p className="text-muted-foreground mt-0.5 truncate text-xs">{host.role}</p>}
        </div>
      </div>
      <StatusDot status={host.state} word={host.pill} showWord className="self-start" />
      {host.agent && host.snapshot && over.length > 0 && (host.state === 'up' || host.state === 'needs-a-look') && (
        <p className="flex flex-wrap gap-x-3 gap-y-1 text-sm font-medium">
          {over.slice(0, 2).map(({ g, tone }) => (
            <StatusDot
              key={g.key}
              status={tone === 'down' ? 'down' : 'degraded'}
              word={`${g.label} at ${formatValue(g.value, g.format)}`}
              showWord
              className="[&>span:last-child]:text-foreground [&>span:last-child]:text-sm"
            />
          ))}
        </p>
      )}
      {host.agent && host.snapshot ? (
        <div className={quiet ? 'grid grid-cols-2 gap-x-4 gap-y-2 opacity-60' : 'grid grid-cols-2 gap-x-4 gap-y-2'}>
          {gauges.map((g) => (
            <GaugeBar key={g.key} gauge={g} />
          ))}
        </div>
      ) : null}
      {(details || reason) && (
        <p className="text-muted-foreground line-clamp-2 text-xs">
          {reason}
          {details}
        </p>
      )}
      <span className="sr-only">Open the machine view</span>
    </Link>
  )
}

export function FleetRow({ initial, title = 'Machines' }: { initial: HostsResponse; title?: string }) {
  const q = useHosts(initial)
  const data = q.data ?? initial
  if (!data.hosts.length) return null
  return (
    <section aria-labelledby="fleet-title" className="flex flex-col gap-3">
      <div className="flex min-h-10 items-center gap-2">
        <h2 id="fleet-title" className="font-heading text-base font-medium">
          {title}
        </h2>
        <Link
          href="/fleet"
          className="text-muted-foreground hover:text-foreground ml-auto inline-flex min-h-10 items-center gap-1 text-sm"
        >
          Compare machines <ArrowRight className="size-3.5" aria-hidden />
        </Link>
      </div>
      {q.error && <p className="text-muted-foreground text-xs">{q.error.message}</p>}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-[repeat(auto-fill,minmax(15rem,1fr))]">
        {data.hosts.map((h) => (
          <FleetCard key={h.id} host={h} now={data.now} />
        ))}
      </div>
    </section>
  )
}
