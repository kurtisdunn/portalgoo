import type { CSSProperties } from 'react'
import { cn } from '@/lib/utils'

/** A theme's variables as inline custom properties, so every token below resolves to that theme, not the page's. */
export function themeStyle(vars: Record<string, string>): CSSProperties {
  return Object.fromEntries(Object.entries(vars).map(([k, v]) => [`--${k}`, v])) as CSSProperties
}

const Dot = ({ tone }: { tone: 'up' | 'warn' | 'down' | 'asleep' }) => (
  <span aria-hidden className="inline-block size-2 shrink-0 rounded-full" style={{ background: `var(--status-${tone})` }} />
)

function Gauge({ label, value, tone }: { label: string; value: number; tone?: 'warn' | 'down' }) {
  return (
    <div className="min-w-0">
      <div className="flex justify-between text-[11px]">
        <span className="text-muted-foreground">{label}</span>
        <span className="font-medium tabular-nums">{value}%</span>
      </div>
      <div className="bg-muted mt-1 h-1.5 overflow-hidden rounded-full">
        <div
          className="h-full rounded-full"
          style={{ width: `${value}%`, background: tone ? `var(--status-${tone})` : 'var(--foreground)' }}
        />
      </div>
    </div>
  )
}

/**
 * Portalgoo in this theme: a header, the health panel, two tiles, a machine card and a chart with the five chart
 * colours, so a theme is judged on the screen people will look at, not on swatches. Decorative: the words are
 * there for sighted people, and screen readers get one label.
 */
export function ThemePreview({
  vars,
  mode,
  className,
}: {
  vars: Record<string, string>
  mode: 'light' | 'dark'
  className?: string
}) {
  const bars = [
    [62, 48, 30, 22, 12],
    [70, 40, 36, 18, 16],
    [55, 52, 28, 30, 10],
    [80, 44, 34, 20, 14],
    [66, 58, 26, 24, 18],
    [74, 46, 40, 16, 12],
    [60, 50, 32, 28, 20],
  ]
  return (
    <div
      style={themeStyle(vars)}
      role="img"
      aria-label={`The dashboard in this theme, ${mode} mode`}
      className={cn(
        'bg-background text-foreground overflow-hidden rounded-xl border font-sans text-sm [letter-spacing:var(--tracking-normal)]',
        className,
      )}
    >
      <div className="flex h-10 items-center gap-2 border-b px-4">
        <span className="font-heading font-medium">Portalgoo</span>
        <span className="text-muted-foreground ml-auto text-xs">Tuesday 8 December</span>
        <span className="bg-secondary text-secondary-foreground flex size-6 items-center justify-center rounded-full text-[11px]">
          A
        </span>
      </div>
      <div className="flex flex-col gap-3 p-4">
        <div className="bg-card text-card-foreground overflow-hidden rounded-xl border shadow-xs">
          <div className="flex items-center gap-2 border-b px-3 py-2.5">
            <Dot tone="up" />
            <span className="font-heading text-base font-medium">Everything&apos;s working</span>
            <span className="text-muted-foreground ml-auto text-[11px]">Checked just now</span>
          </div>
          <div className="bg-border grid grid-cols-3 gap-px">
            {[
              ['Services', 'All 12 up'],
              ['Backups', 'All 3 ran last night'],
              ['Power', 'On mains'],
            ].map(([t, s]) => (
              <div key={t} className="bg-card px-3 py-2">
                <p className="text-muted-foreground text-[11px]">{t}</p>
                <p className="truncate text-xs font-medium">{s}</p>
              </div>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.1fr)]">
          {[
            { name: 'Plex', a: ['3', 'Streams'], b: ['1,204', 'Movies'] },
            { name: 'Sonarr', a: ['12', 'Wanted'], b: ['2', 'Queued'] },
          ].map((t) => (
            <div key={t.name} className="bg-card text-card-foreground flex flex-col gap-2.5 rounded-xl border p-3 shadow-xs">
              <div className="flex items-center gap-2">
                <span className="bg-muted text-muted-foreground flex size-6 items-center justify-center rounded-md border text-[11px] font-medium">
                  {t.name[0]}
                </span>
                <span className="font-medium">{t.name}</span>
                <span className="ml-auto">
                  <Dot tone="up" />
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {[t.a, t.b].map(([v, l]) => (
                  <div key={l}>
                    <p className="text-base leading-tight font-medium tabular-nums">{v}</p>
                    <p className="text-muted-foreground text-[11px]">{l}</p>
                  </div>
                ))}
              </div>
            </div>
          ))}
          <div className="bg-card text-card-foreground col-span-2 flex flex-col gap-2 rounded-xl border p-3 shadow-xs sm:col-span-1">
            <div className="flex items-center gap-2">
              <span className="font-medium">Server</span>
              <span className="text-muted-foreground ml-auto flex items-center gap-1 text-[11px]">
                <Dot tone="warn" /> Needs a look
              </span>
            </div>
            <Gauge label="CPU" value={23} />
            <Gauge label="Disk" value={86} tone="warn" />
          </div>
        </div>

        <div className="bg-card text-card-foreground rounded-xl border p-3 shadow-xs">
          <div className="flex items-baseline gap-2">
            <span className="font-heading font-medium">Network by machine</span>
            <span className="text-muted-foreground text-[11px]">This week</span>
            <span className="bg-primary text-primary-foreground ml-auto rounded-md px-2 py-0.5 text-[11px] font-medium">
              Compare
            </span>
          </div>
          <div className="mt-3 flex h-20 items-end gap-2" aria-hidden>
            {bars.map((day, i) => (
              <div key={i} className="flex h-full flex-1 flex-col-reverse gap-px overflow-hidden rounded-sm">
                {day.map((h, s) => (
                  <span key={s} style={{ height: `${h / 2.2}%`, background: `var(--chart-${s + 1})` }} />
                ))}
              </div>
            ))}
          </div>
          <div className="text-muted-foreground mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
            {['Server', 'NAS', 'Mac mini', 'Router', 'Pi'].map((n, i) => (
              <span key={n} className="inline-flex items-center gap-1">
                <span className="size-2 rounded-[2px]" style={{ background: `var(--chart-${i + 1})` }} />
                {n}
              </span>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
