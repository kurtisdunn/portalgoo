'use client'

/**
 * "Ask the homelab" (SPEC.md "Search: ask the homelab"): opens with / or Cmd/Ctrl+K from any page, or the header
 * button. Not a filter over links: every answer comes from `GET /api/search`, and each answer's actions are items of
 * their own, so arrows (and Tab) move through answers and actions and Enter runs the highlighted one.
 */
import { Sparkline } from '@portalgoo/ui'
import { toRows } from '@portalgoo/ui/series'
import { Command as CommandPrimitive } from 'cmdk'
import { ArrowUpRight, CornerDownRight, Search } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { StatusDot } from '@/components/status-dot'
import { Button } from '@/components/ui/button'
import { Command, CommandDialog, CommandGroup, CommandItem, CommandList } from '@/components/ui/command'
import { useSeries } from '@/hooks/use-hosts'
import { EXAMPLES, type SearchAction, type SearchAnswer, type SearchResult } from '@/lib/search'

const DEBOUNCE_MS = 150

function typingInField(t: EventTarget | null) {
  const el = t as HTMLElement | null
  return !!el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))
}

function Spark({ spark }: { spark: NonNullable<Extract<SearchAnswer, { kind: 'thing' }>['spark']> }) {
  const series = useSeries(spark.hostId, [spark.key], '24h')
  const values = useMemo(() => toRows(series.data, { v: spark.key }).map((r) => (r.v as number | null) ?? null), [series.data, spark.key])
  if (!values.some((v) => v != null)) return null
  return (
    <span className="flex items-center gap-2">
      <Sparkline values={values} label={`${spark.label} over the last 24 hours`} width={120} height={28} />
      <span className="text-muted-foreground text-xs">24 h</span>
    </span>
  )
}

export function AskHomelab() {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [result, setResult] = useState<SearchResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [selected, setSelected] = useState('')

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.key === 'k' || e.key === 'K') && (e.metaKey || e.ctrlKey)) {
        e.preventDefault()
        setOpen((o) => !o)
      } else if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey && !typingInField(e.target)) {
        e.preventDefault()
        setOpen(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    if (!open) return
    const ctrl = new AbortController()
    const t = setTimeout(async () => {
      setLoading(true)
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(query)}`, { signal: ctrl.signal, cache: 'no-store' })
        const body = (await res.json()) as SearchResult | { error: string }
        if (!res.ok || 'error' in body) {
          setError(res.status === 401 ? 'Sign in to search.' : 'error' in body ? body.error : `Search failed (HTTP ${res.status}).`)
          setResult(null)
        } else {
          setError(null)
          setResult(body)
        }
      } catch (e) {
        if ((e as Error).name !== 'AbortError') setError("Couldn't reach Portalgoo.")
      } finally {
        if (!ctrl.signal.aborted) setLoading(false)
      }
    }, DEBOUNCE_MS)
    return () => {
      ctrl.abort()
      clearTimeout(t)
    }
  }, [query, open])

  const run = useCallback(
    (a: SearchAction | { href: string; external?: boolean }) => {
      setOpen(false)
      if (a.external) window.open(a.href, '_blank', 'noopener,noreferrer')
      else router.push(a.href)
    },
    [router],
  )

  // Every selectable value in order, for Tab and Shift+Tab.
  const order = useMemo(() => {
    const out: string[] = []
    if (!query) EXAMPLES.forEach((x) => out.push(`example:${x}`))
    for (const a of result?.answers ?? []) {
      if (a.kind === 'thing') {
        out.push(a.key)
        a.actions.forEach((_, i) => out.push(`${a.key}#${i}`))
      } else a.items.forEach((i) => out.push(`${a.key}/${i.key}`))
    }
    return out
  }, [result, query])

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'Tab' || !order.length) return
    e.preventDefault()
    const i = order.indexOf(selected)
    const next = e.shiftKey ? (i <= 0 ? order.length - 1 : i - 1) : (i + 1) % order.length
    setSelected(order[next]!)
  }

  const answers = result?.answers ?? []
  const nothing = !!query && !loading && result && !answers.length
  // What a screen reader hears when answers arrive: how many, and how the question was read.
  const count = answers.reduce((n, a) => n + (a.kind === 'list' ? a.items.length : 1), 0)
  const spoken = !result || loading ? '' : nothing ? 'Nothing matches.' : `${count} answer${count === 1 ? '' : 's'}${result.understood ? `: ${result.understood}` : ''}.`

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        onClick={() => setOpen(true)}
        className="text-muted-foreground h-9 gap-2 px-2.5 sm:w-48 sm:justify-start"
        aria-label="Ask the homelab (press / or Ctrl K)"
      >
        <Search className="size-4" aria-hidden />
        <span className="hidden sm:inline">Ask the homelab</span>
        <kbd className="bg-muted ml-auto hidden rounded px-1.5 font-mono text-[11px] sm:inline">/</kbd>
      </Button>
      <CommandDialog
        open={open}
        onOpenChange={(o) => {
          setOpen(o)
          if (!o) setQuery('')
        }}
        title="Ask the homelab"
        description="Type a host or app, a state like down, or a comparison like disk >80"
        className="max-sm:top-0 max-sm:h-dvh max-sm:max-w-none max-sm:rounded-none! sm:max-w-xl"
      >
        <Command shouldFilter={false} value={selected} onValueChange={setSelected} onKeyDown={onKeyDown} loop>
          <div className="flex items-center gap-2 border-b px-3">
            <Search className="text-muted-foreground size-4 shrink-0" aria-hidden />
            <CommandPrimitive.Input
              value={query}
              onValueChange={setQuery}
              placeholder="Ask: a host, an app, down, disk >80, backups"
              aria-label="Ask the homelab"
              className="placeholder:text-muted-foreground h-12 w-full bg-transparent text-base outline-none sm:text-sm"
            />
            {loading && <span className="text-muted-foreground text-xs" aria-live="polite">Looking…</span>}
          </div>
          <p className="sr-only" role="status" aria-live="polite">
            {spoken}
          </p>
          <CommandList label="Answers" className="max-h-[min(70dvh,560px)] max-sm:max-h-none max-sm:flex-1">
            {result?.understood && !answers.some((x) => x.kind === 'list' && x.title === result.understood) && (
              <p className="text-muted-foreground px-3 pt-2 text-xs">
                {result.understood}
              </p>
            )}
            {error && (
              <p role="alert" className="text-destructive px-3 py-4 text-sm">
                {error}
              </p>
            )}
            {nothing && (
              <p className="text-muted-foreground px-3 py-4 text-sm" aria-live="polite">
                Nothing matches &quot;{query}&quot;. Try a host or app name, a state (down, asleep), or a comparison
                (disk &gt;80, temp &gt;70).
              </p>
            )}
            {answers.map((a) =>
              a.kind === 'thing' ? (
                <CommandGroup key={a.key}>
                  <CommandItem
                    value={a.key}
                    onSelect={() => a.actions[0] && run(a.actions[0])}
                    className="flex-col items-stretch gap-1.5 py-2.5"
                  >
                    <span className="flex items-baseline gap-2">
                      <span className="min-w-0 flex-1 truncate font-medium">{a.title}</span>
                      <StatusDot status={a.status} word={a.words} showWord />
                    </span>
                    {a.subtitle && <span className="text-muted-foreground text-xs">{a.subtitle}</span>}
                    {a.stats.length > 0 && (
                      <span className="grid grid-cols-2 gap-x-4 gap-y-0.5 text-xs tabular-nums sm:grid-cols-4">
                        {a.stats.map((s) => (
                          <span key={s.label}>
                            <span className="text-muted-foreground">{s.label}</span> {s.value}
                          </span>
                        ))}
                      </span>
                    )}
                    {a.spark && <Spark spark={a.spark} />}
                  </CommandItem>
                  {a.actions.map((act, i) => (
                    <CommandItem key={act.href} value={`${a.key}#${i}`} onSelect={() => run(act)} className="pl-6 text-sm">
                      <CornerDownRight className="text-muted-foreground size-3.5" aria-hidden />
                      {act.label}
                      {act.external && <ArrowUpRight className="text-muted-foreground ml-auto size-3.5" aria-label="opens in a new tab" />}
                    </CommandItem>
                  ))}
                </CommandGroup>
              ) : (
                <CommandGroup key={a.key} heading={`${a.title}${a.items.length ? ` (${a.items.length})` : ''}`}>
                  {a.items.length === 0 && <p className="text-muted-foreground px-2 py-2 text-sm">{a.empty}</p>}
                  {a.items.map((i) => (
                    <CommandItem
                      key={i.key}
                      value={`${a.key}/${i.key}`}
                      onSelect={() => i.href && run({ href: i.href, external: /^https?:/.test(i.href) })}
                      className="gap-2"
                    >
                      <StatusDot status={i.status} showWord={false} />
                      <span className="min-w-0 flex-1">
                        <span className="font-medium">{i.name}</span>
                        {i.words && <span className="text-muted-foreground ml-2 text-xs">{i.words}</span>}
                      </span>
                      {i.value && <span className="text-sm tabular-nums">{i.value}</span>}
                    </CommandItem>
                  ))}
                </CommandGroup>
              ),
            )}
            {!query && (
              <CommandGroup heading="Try">
                {EXAMPLES.map((x) => (
                  <CommandItem key={x} value={`example:${x}`} onSelect={() => setQuery(x)}>
                    <Search className="text-muted-foreground size-3.5" aria-hidden />
                    {x}
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
          </CommandList>
          <p className="text-muted-foreground border-t px-3 py-1.5 text-[11px] max-sm:hidden">
            ↑↓ or Tab to move, Enter to open, Esc to close. Numbers are the last ones Portalgoo fetched.
          </p>
        </Command>
      </CommandDialog>
    </>
  )
}
