'use client'

/**
 * A dashboard tile (SPEC.md, "Tile"): icon, name, status dot (the word on hover and for screen readers, and shown for
 * anything but Up), up to four numbers in a two-by-two grid with labels under them, or a one-line description when
 * there are no numbers. The whole tile links to `href`.
 */
import { EMPTY, formatTime, formatValue } from '@portalgoo/core/format'
import { statusLabel, type ServiceStatus } from '@portalgoo/core/status'
import type { ResolvedTile } from '@/lib/dashboard-layout'
import { splitDisplay, throughputOf, type Throughput, type TileData, type TileField } from '@/lib/tiles'
import { ConfigIcon } from '@/components/icon'
import { StatusDot } from '@/components/status-dot'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTile } from '@/hooks/use-tile'
import { cn } from '@/lib/utils'

function Numbers({ fields }: { fields: Array<Pick<TileField, 'key' | 'label' | 'display'> & { loading?: boolean }> }) {
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-3 @[22rem]:grid-cols-4">
      {fields.map((f) => {
        const [value, unit] = splitDisplay(f.display)
        return (
          <div key={f.key} className="flex min-w-0 flex-col-reverse">
            <dt className="text-muted-foreground truncate text-xs">{f.label}</dt>
            <dd className="truncate text-xl leading-tight font-medium tracking-tight tabular-nums">
              {f.loading ? (
                <span className="bg-muted inline-block h-5 w-10 animate-pulse rounded align-middle" />
              ) : (
                <>
                  {value}
                  {unit && (
                    <span className="text-muted-foreground ml-0.5 text-sm font-normal tracking-normal">
                      {unit === '%' ? unit : ` ${unit}`}
                    </span>
                  )}
                </>
              )}
            </dd>
          </div>
        )
      })}
    </dl>
  )
}

function hostOf(href?: string) {
  if (!href) return undefined
  try {
    return new URL(href).host
  } catch {
    return undefined
  }
}

export interface TileViewProps {
  tile: ResolvedTile
  status: ServiceStatus
  fields?: TileField[]
  loading?: boolean
  /** Tooltip words under the status: the integration's detail or why the fetch failed. */
  detail?: string
  fetchedAt?: number
  /** Edit mode: links are off and these controls sit in the corner. */
  editControls?: React.ReactNode
  className?: string
  /** Under the numbers: the throughput panel. */
  extra?: React.ReactNode
}

export function TileView({ tile, status, fields, loading, detail, fetchedAt, editControls, className, extra }: TileViewProps) {
  const shown: Array<Pick<TileField, 'key' | 'label' | 'display'> & { loading?: boolean }> =
    fields && fields.length
      ? fields.slice(0, 4)
      : loading
        ? tile.fields.map((key) => ({ key, label: tile.labels[key] ?? key, display: '', loading: true }))
        : []
  const linked = !!tile.href && !editControls
  const description = tile.description ?? hostOf(tile.href)
  // No numbers at all and something's wrong: say why in words instead of a row of dashes.
  const blank = !loading && status !== 'up' && shown.length > 0 && shown.every((f) => !f.display || f.display === EMPTY)
  return (
    <article
      aria-label={tile.name}
      className={cn(
        'group/tile bg-card text-card-foreground @container relative flex min-h-24 flex-col gap-4 rounded-xl border p-4 shadow-xs',
        linked && 'hover:border-foreground/25 focus-within:border-foreground/25 transition-colors',
        className,
      )}
    >
      <header className="flex min-h-8 items-center gap-3">
        <span className="bg-muted text-foreground/80 flex size-8 shrink-0 items-center justify-center rounded-lg">
          <ConfigIcon name={tile.icon} fallback={tile.name} className="size-4.5" />
        </span>
        <h3 className="min-w-0 flex-1 truncate text-sm leading-tight font-medium">
          {linked ? (
            <a
              href={tile.href}
              className="after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring"
            >
              {tile.name}
            </a>
          ) : (
            tile.name
          )}
        </h3>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              className="relative z-10 -m-2 flex min-h-10 min-w-10 items-center justify-end rounded-md p-2 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              aria-label={`${statusLabel(status)}${detail ? `: ${detail}` : ''}`}
            >
              {/* Only a problem gets a word; waiting for a first check is a quiet grey ring, explained on hover. */}
              <StatusDot status={status} showWord={status === 'down' || status === 'degraded'} />
            </button>
          </TooltipTrigger>
          <TooltipContent side="top" className="max-w-72">
            <p className="font-medium">{statusLabel(status)}</p>
            {detail && <p>{detail}</p>}
            {fetchedAt && <p className="opacity-75">Checked at {formatTime(new Date(fetchedAt))}</p>}
          </TooltipContent>
        </Tooltip>
        {editControls}
      </header>
      {blank ? (
        <p className="text-muted-foreground line-clamp-2 text-sm">{detail ?? 'Waiting for numbers'}</p>
      ) : shown.length > 0 ? (
        <Numbers fields={shown} />
      ) : description ? (
        <p className="text-muted-foreground truncate text-sm">{description}</p>
      ) : null}
      {extra}
    </article>
  )
}

/** A tile with live data from `/api/tiles/:id`, polled every `intervalMs` while the page is visible. */
export function LiveTile({
  tile,
  intervalMs,
  editControls,
  className,
  initialData,
}: {
  tile: ResolvedTile
  intervalMs: number
  initialData?: TileData
  editControls?: React.ReactNode
  className?: string
}) {
  const q = useTile(tile.id, intervalMs, initialData)
  const data = q.data
  const throughput = throughputOf(data)
  const status: ServiceStatus = data?.status ?? 'unknown'
  const detail = q.error ? q.error.message : data?.detail
  return (
    <TileView
      tile={tile}
      status={q.error && !data ? 'unknown' : status}
      fields={data?.fields}
      loading={q.isPending}
      detail={detail}
      fetchedAt={data?.fetchedAt}
      editControls={editControls}
      className={className}
      extra={throughput ? <ThroughputPanel t={throughput} /> : undefined}
    />
  )
}

/** UniFi's live throughput: WAN and LAN, down and up, refreshed every 10 s while the page is visible. */
function ThroughputPanel({ t }: { t: Throughput }) {
  const rows: Array<[string, number | null, number | null]> = [
    ['WAN', t.wanDown, t.wanUp],
    ['LAN', t.lanDown, t.lanUp],
  ]
  return (
    <table className="w-full border-t text-sm tabular-nums">
      <caption className="sr-only">Live throughput, refreshed every 10 seconds</caption>
      <thead>
        <tr className="text-muted-foreground text-xs">
          <th scope="col" className="pt-2 text-left font-normal">
            Live
          </th>
          <th scope="col" className="pt-2 text-right font-normal">
            Down
          </th>
          <th scope="col" className="pt-2 text-right font-normal">
            Up
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([name, down, up]) => (
          <tr key={name}>
            <th scope="row" className="text-muted-foreground py-0.5 text-left text-xs font-normal">
              {name}
            </th>
            <td className="py-0.5 text-right font-medium">{formatValue(down, 'bitsPerSecond')}</td>
            <td className="py-0.5 text-right font-medium">{formatValue(up, 'bitsPerSecond')}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
