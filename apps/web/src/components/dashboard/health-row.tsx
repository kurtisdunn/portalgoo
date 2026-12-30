'use client'

/**
 * The health row (SPEC.md "Health row"): up to four cards, each saying in plain words what's happening ("All 17 up",
 * "2 down: Sonarr, Plex"), coloured by the status rules, with when it last checked. Data from `GET /api/widgets/<i>`
 * (the integrations agent's route), polled while the page is visible.
 */
import { formatRelativeTime } from '@portalgoo/core/format'
import type { ServiceStatus } from '@portalgoo/core/status'
import type { HealthCard, HealthItem, HealthResponse } from '@portalgoo/integrations/health'
import { useQuery } from '@tanstack/react-query'
import { StatusDot } from '@/components/status-dot'
import { cn } from '@/lib/utils'

export type { HealthCard, HealthItem, HealthResponse }

// Worst first: what's down, then what needs a look, then what hasn't been checked or is asleep.
const RANK: Record<ServiceStatus, number> = { down: 0, degraded: 1, unknown: 2, asleep: 3, up: 4 }

const TINT: Record<ServiceStatus, string> = {
  up: '',
  degraded: 'bg-status-warn/8',
  down: 'bg-status-down/8',
  asleep: '',
  unknown: '',
}

const things = (n: number) => (n === 1 ? '1 thing' : `${n} things`)

/**
 * The panel's one sentence, across every card: "Everything's working", "Router is down", "2 things are down and 1
 * needs a look". Asleep items never count; not-yet-checked ones only when nothing else has been.
 */
export function overall(cards: HealthCard[]): { status: ServiceStatus; headline: string } {
  const items = cards.flatMap((c) => c.items)
  const down = items.filter((i) => i.status === 'down')
  const look = items.filter((i) => i.status === 'degraded')
  const checked = items.filter((i) => i.status !== 'unknown' && i.status !== 'asleep')
  if (down.length || look.length) {
    const parts: string[] = []
    if (down.length) parts.push(down.length === 1 ? `${down[0]!.name} is down` : `${things(down.length)} are down`)
    if (look.length)
      parts.push(
        look.length === 1 && !down.length ? `${look[0]!.name} needs a look` : `${look.length} need${look.length === 1 ? 's' : ''} a look`,
      )
    return { status: down.length ? 'down' : 'degraded', headline: parts.join(' and ') }
  }
  if (!items.length) return { status: 'unknown', headline: 'Nothing to check yet' }
  if (!checked.length) return { status: 'unknown', headline: 'Waiting for the first checks' }
  return { status: 'up', headline: "Everything's working" }
}

function Column({ card }: { card: HealthCard }) {
  const notUp = card.items.filter((i) => i.status !== 'up').sort((a, b) => RANK[a.status] - RANK[b.status])
  const shown = notUp.slice(0, 4)
  return (
    <article aria-label={`${card.title}: ${card.summary}`} className="flex min-w-0 flex-col gap-2 p-4 md:p-5">
      <div className="flex items-center gap-2">
        <h3 className="text-muted-foreground min-w-0 flex-1 truncate text-sm">{card.title}</h3>
        <StatusDot status={card.status} />
      </div>
      <p className="text-base leading-snug font-medium">{card.summary}</p>
      {shown.length > 0 && (
        <ul className="mt-1 flex flex-col gap-2 text-sm">
          {shown.map((i) => (
            <li key={i.name} className="flex gap-2">
              <StatusDot status={i.status} showWord={false} className="h-5" />
              <span className="min-w-0">
                <span className="block truncate font-medium">{i.name}</span>
                {i.detail && (
                  <span
                    className="text-muted-foreground line-clamp-2 block text-xs leading-relaxed [overflow-wrap:anywhere]"
                    title={i.detail}
                  >
                    {i.detail}
                  </span>
                )}
              </span>
            </li>
          ))}
          {notUp.length > shown.length && (
            <li className="text-muted-foreground pl-4.5 text-xs">and {notUp.length - shown.length} more</li>
          )}
        </ul>
      )}
    </article>
  )
}

export function HealthRow({
  index,
  isAdmin,
  initial,
}: {
  index: number
  isAdmin: boolean
  /** Rendered on the server when it came quickly, so the row shows real cards on first paint. */
  initial?: HealthResponse
}) {
  const q = useQuery<HealthResponse, Error>({
    queryKey: ['widget', index],
    queryFn: async ({ signal }) => {
      const r = await fetch(`/api/widgets/${index}`, { signal, cache: 'no-store' })
      if (r.status === 404) throw new Error('The health widget has no data route in this build yet.')
      if (!r.ok) throw new Error(`Portalgoo answered ${r.status} for the health row. It will try again.`)
      return (await r.json()) as HealthResponse
    },
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    retry: 1,
    initialData: initial,
    // When the server worked it out: the newest check, so the first poll follows the usual interval.
    initialDataUpdatedAt: initial?.cards.length
      ? Math.max(...initial.cards.map((c) => new Date(c.checkedAt).getTime()))
      : undefined,
  })
  if (q.isPending)
    return (
      <div className="bg-card h-40 rounded-2xl border" role="status" aria-busy="true">
        <span className="sr-only">Checking health</span>
      </div>
    )
  if (q.error) return isAdmin ? <p className="text-muted-foreground text-sm">{q.error.message}</p> : null
  const { cards, problems } = q.data
  const all = overall(cards)
  const checkedAt = cards.length ? Math.max(...cards.map((c) => c.checkedAt)) : undefined
  return (
    <section aria-labelledby={`health-${index}`} className="flex flex-col gap-2">
      {isAdmin && problems?.length ? (
        <p className="text-destructive text-sm">Health widget: {problems.join('; ')}</p>
      ) : null}
      {cards.length > 0 && (
        <div className="bg-card text-card-foreground overflow-hidden rounded-2xl border shadow-xs">
          <div className={cn('flex items-center gap-3 border-b px-4 py-4 md:px-5', TINT[all.status])}>
            <StatusDot status={all.status} showWord={false} className="[&>span:first-child]:size-3" />
            <h2 id={`health-${index}`} className="font-heading min-w-0 flex-1 text-lg leading-snug font-medium md:text-xl">
              {all.headline}
            </h2>
            {checkedAt && (
              <p className="text-muted-foreground shrink-0 text-xs max-sm:hidden" suppressHydrationWarning>
                Checked {formatRelativeTime(new Date(checkedAt))}
              </p>
            )}
          </div>
          <div
            // On a laptop a card with problems gets twice the room of a quiet one, so the list of what's wrong
            // isn't squeezed while "No batteries reported" takes a whole column.
            style={
              {
                '--cols': cards
                  .slice(0, 4)
                  .map((c) => (c.items.some((i) => i.status !== 'up') ? 'minmax(0,2fr)' : 'minmax(0,1fr)'))
                  .join(' '),
              } as React.CSSProperties
            }
            className="bg-border grid grid-cols-1 gap-px sm:grid-cols-2 lg:[grid-template-columns:var(--cols)] [&>*]:bg-card sm:[&>*:last-child:nth-child(odd)]:col-span-2 lg:[&>*:last-child:nth-child(odd)]:col-span-1"
          >
            {cards.map((c) => (
              <Column key={`${c.kind}-${c.title}`} card={c} />
            ))}
          </div>
        </div>
      )}
    </section>
  )
}
