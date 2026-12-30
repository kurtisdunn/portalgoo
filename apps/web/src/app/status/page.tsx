import type { UptimeTone } from '@portalgoo/core/uptime'
import { notFound } from 'next/navigation'
import { StatusDot } from '@/components/status-dot'
import { runtime } from '@/lib/server/runtime'
import { requirePage } from '@/lib/server/session'
import { statusPageData } from '@/lib/server/status-page'
import { cn } from '@/lib/utils'
import { Refresh } from './refresh'

export const metadata = { title: 'Status' }

const BAR: Record<UptimeTone, string> = {
  up: 'bg-status-up',
  degraded: 'bg-status-warn',
  down: 'bg-status-down',
  asleep: 'bg-status-asleep',
  unknown: 'bg-muted',
}
const WORD: Record<UptimeTone, string> = {
  up: 'Up',
  degraded: 'Needs a look',
  down: 'Down',
  asleep: 'Asleep',
  unknown: 'No data',
}
const STATUS: Record<UptimeTone, 'up' | 'degraded' | 'down' | 'asleep' | 'unknown'> = {
  up: 'up',
  degraded: 'degraded',
  down: 'down',
  asleep: 'asleep',
  unknown: 'unknown',
}

const day = (from: number) =>
  new Date(from * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
/** Cut, not rounded: a minute of downtime never reads "100%". */
const pct = (x: number | null) =>
  x == null ? 'no data' : x >= 1 ? '100%' : `${(Math.floor(x * 10_000 + 1e-6) / 100).toFixed(2)}%`

/**
 * The status page (SPEC.md "Status page"). Off unless `statusPage.enabled`; with `statusPage.public` it's the one
 * page besides invites and sign-in that needs no session, and it shows names and states only.
 */
export default async function StatusPage() {
  const rt = await runtime()
  const sp = rt.config.current.config?.settings.statusPage
  if (!sp?.enabled) notFound()
  if (!sp.public) await requirePage('view', '/status')
  const data = await statusPageData(rt)
  if (!data) notFound()
  const down = data.subjects.filter((s) => s.now === 'down')
  const warn = data.subjects.filter((s) => s.now === 'degraded')
  const headline = down.length
    ? `${down.length} down: ${down.map((s) => s.name).join(', ')}`
    : warn.length
      ? `${warn.length} need${warn.length === 1 ? 's' : ''} a look: ${warn.map((s) => s.name).join(', ')}`
      : data.subjects.every((s) => s.now === 'up' || s.now === 'asleep')
        ? 'Everything is up'
        : 'Waiting for the first checks'
  const tone: UptimeTone = down.length ? 'down' : warn.length ? 'degraded' : 'up'

  return (
    <main className="mx-auto flex min-h-dvh max-w-3xl flex-col gap-6 px-4 py-10">
      <Refresh />
      <header className="space-y-1">
        <h1 className="font-heading text-2xl font-medium">{data.title}</h1>
        {data.description && <p className="text-muted-foreground">{data.description}</p>}
      </header>
      <div
        role="status"
        className={cn(
          'rounded-xl border p-4 text-base font-medium',
          tone === 'down' && 'border-status-down',
          tone === 'degraded' && 'border-status-warn',
        )}
      >
        <StatusDot status={STATUS[tone]} word={headline} showWord />
      </div>
      {data.subjects.length === 0 ? (
        <p className="text-muted-foreground text-sm">Nothing is listed yet. Add services or hosts under statusPage in portalgoo.yaml.</p>
      ) : (
        <ul className="flex flex-col gap-5">
          {data.subjects.map((s) => (
            <li key={s.key} className="space-y-2">
              <div className="flex flex-wrap items-baseline gap-x-3">
                <h2 className="min-w-0 flex-1 font-medium">{s.name}</h2>
                <span className="text-muted-foreground text-sm tabular-nums">{pct(s.uptime)} up</span>
                <StatusDot status={STATUS[s.now]} word={WORD[s.now]} showWord />
              </div>
              <div
                className="flex h-8 gap-px"
                role="img"
                aria-label={`${s.name}, the last ${data.days} days: ${pct(s.uptime)} up, ${s.days.filter((d) => d.tone === 'down').length} days with downtime`}
              >
                {s.days.map((d) => (
                  <span
                    key={d.from}
                    title={`${day(d.from)}: ${WORD[d.tone]}${d.up != null ? `, ${pct(d.up)} up` : ''}`}
                    className={cn('min-w-0 flex-1 rounded-[2px]', BAR[d.tone])}
                  />
                ))}
              </div>
              <div className="text-muted-foreground flex justify-between text-xs">
                <span>{data.days} days ago</span>
                <span>Today</span>
              </div>
            </li>
          ))}
        </ul>
      )}
      <footer className="text-muted-foreground mt-auto text-xs">
        Checked every minute. Machines asleep on purpose count as neither up nor down.
      </footer>
    </main>
  )
}
