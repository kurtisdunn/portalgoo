'use client'

/**
 * Settings > Theme (SPEC.md, Themes): a live preview of Portalgoo in the theme you're looking at, and a gallery of every
 * installed theme drawn in its own colours and fonts. Picking a card only previews it; "Use this theme" switches it
 * for everyone. Light or dark in the preview is just for looking: each person still picks their own in the header.
 */
import { Check, ExternalLink, Moon, Plus, Sun } from 'lucide-react'
import { useState, useSyncExternalStore } from 'react'
import type { PaletteReport } from '@portalgoo/core/theme'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { ImportThemeForm } from './import-form'
import { PaletteBadge } from './palette-badge'
import { RemoveThemeButton, UseThemeButton } from './theme-buttons'
import { ThemePreview, themeStyle } from './theme-preview'

export interface GalleryTheme {
  id: string
  name: string
  /** "Built in", "From the example-pack plugin", "themes/amethyst-haze.css". */
  origin: string
  /** For an added theme, where it's kept: "themes/amethyst-haze.css". */
  file?: string
  removable: boolean
  light: Record<string, string>
  dark: Record<string, string>
  reports: PaletteReport[]
}

type Mode = 'light' | 'dark'

const noSubscribe = () => () => {}

/** The colours a card shows as pills, in order: the ones a theme is recognised by, then its chart colours. */
const PILLS = ['primary', 'secondary', 'accent', 'chart-1', 'chart-2', 'chart-3']

function ThemeCard({
  theme,
  mode,
  selected,
  active,
  onSelect,
}: {
  theme: GalleryTheme
  mode: Mode
  selected: boolean
  active: boolean
  onSelect: () => void
}) {
  const vars = theme[mode]
  return (
    <li className="flex min-w-0 flex-col gap-2">
      <button
        type="button"
        onClick={onSelect}
        aria-pressed={selected}
        aria-label={`Preview ${theme.name}${active ? ', in use' : ''}`}
        style={themeStyle(vars)}
        className={cn(
          'bg-background text-foreground group relative flex aspect-[16/10] cursor-pointer flex-col justify-between overflow-hidden rounded-xl border p-3 sm:aspect-[16/9] sm:p-4 text-left font-sans transition-[box-shadow,transform] active:scale-[0.99]',
          'focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-offset-2 focus-visible:[--tw-ring-offset-color:var(--background)]',
          selected
            ? 'ring-foreground/70 ring-2 ring-offset-2 [--tw-ring-offset-color:transparent]'
            : 'hover:ring-foreground/20 hover:ring-2',
        )}
      >
        <span className="flex justify-end gap-1" aria-hidden>
          {PILLS.map((p) => (
            <span
              key={p}
              className="h-9 w-2.5 rounded-full border border-[color:var(--border)]"
              style={{ background: `var(--${p})` }}
            />
          ))}
        </span>
        <span className="font-heading line-clamp-2 text-base leading-tight sm:text-2xl font-medium [letter-spacing:var(--tracking-normal)]">
          {theme.name}
        </span>
      </button>
      <p className="text-muted-foreground flex items-center gap-2 px-1 text-xs">
        <span className="min-w-0 flex-1 truncate">{theme.origin}</span>
        {active && (
          <span className="text-foreground inline-flex shrink-0 items-center gap-1 font-medium">
            <Check className="size-3.5" aria-hidden /> In use
          </span>
        )}
      </p>
    </li>
  )
}

export function ThemeGallery({
  themes,
  active,
  writable,
}: {
  themes: GalleryTheme[]
  active: string
  writable: boolean
}) {
  const [selectedId, setSelectedId] = useState(active)
  const [picked, setMode] = useState<Mode | null>(null)
  const [adding, setAdding] = useState(false)
  // Until someone picks, the preview follows whatever this person is looking at Portalgoo in.
  const pageDark = useSyncExternalStore(
    noSubscribe,
    () => document.documentElement.classList.contains('dark'),
    () => false,
  )
  const mode: Mode = picked ?? (pageDark ? 'dark' : 'light')
  const selected = themes.find((t) => t.id === selectedId) ?? themes[0]
  if (!selected) return null
  const isActive = selected.id === active

  return (
    <div className="flex flex-col gap-10">
      <section aria-labelledby="preview-h" className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_17rem]">
        <ThemePreview vars={selected[mode]} mode={mode} />
        <div className="flex flex-col gap-4 xl:sticky xl:top-20">
          <div>
            <p className="text-muted-foreground text-xs">{isActive ? 'In use now' : 'Previewing'}</p>
            <h2 id="preview-h" className="font-heading text-xl font-medium">
              {selected.name}
            </h2>
            <p className="text-muted-foreground text-sm">{selected.origin}</p>
            {selected.file && <p className="text-muted-foreground mt-0.5 font-mono text-xs">{selected.file}</p>}
          </div>

          <div role="radiogroup" aria-label="Preview in" className="bg-muted inline-flex self-start rounded-lg p-0.5">
            {(
              [
                ['light', 'Light', Sun],
                ['dark', 'Dark', Moon],
              ] as const
            ).map(([m, label, Icon]) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={mode === m}
                onClick={() => setMode(m)}
                className={cn(
                  'inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-md px-3 text-sm transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none sm:min-h-8',
                  mode === m ? 'bg-background text-foreground shadow-xs' : 'text-foreground/70 hover:text-foreground',
                )}
              >
                <Icon className="size-3.5" aria-hidden /> {label}
              </button>
            ))}
          </div>

          {isActive ? (
            <p className="flex items-center gap-2 text-sm">
              <Check className="size-4" aria-hidden /> Everyone sees this theme
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              <UseThemeButton id={selected.id} disabled={!writable} />
              {selected.removable && writable && <RemoveThemeButton id={selected.id} name={selected.name} />}
            </div>
          )}

          <div className="flex flex-col gap-2 border-t pt-4">
            <p className="text-muted-foreground text-xs">Chart colours</p>
            <div className="flex flex-col items-start gap-1.5">
              {selected.reports.map((r) => (
                <PaletteBadge key={r.mode} report={r} />
              ))}
            </div>
            <p className="text-muted-foreground text-xs leading-relaxed">
              Checked so the lines on a chart are easy to tell apart, including for colour-blind readers.
            </p>
          </div>
        </div>
      </section>

      <section aria-labelledby="gallery-h" className="flex flex-col gap-4">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <h2 id="gallery-h" className="font-heading text-lg font-medium">
            Installed themes{' '}
            <span className="text-muted-foreground text-sm font-normal tabular-nums">{themes.length}</span>
          </h2>
          <p className="text-muted-foreground text-sm">Pick one to preview it. Nothing changes until you use it.</p>
        </div>
        <ul className="grid grid-cols-2 gap-x-3 gap-y-5 sm:gap-x-4 sm:gap-y-6 lg:grid-cols-3">
          {themes.map((t) => (
            <ThemeCard
              key={t.id}
              theme={t}
              mode={mode}
              selected={t.id === selected.id}
              active={t.id === active}
              onSelect={() => setSelectedId(t.id)}
            />
          ))}
          <li className="flex min-w-0 flex-col gap-2">
            <button
              type="button"
              onClick={() => setAdding(true)}
              disabled={!writable}
              className="text-muted-foreground hover:text-foreground hover:border-foreground/30 flex aspect-[16/10] cursor-pointer px-3 text-center sm:aspect-[16/9] flex-col items-center justify-center gap-2 rounded-xl border border-dashed text-sm transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60"
            >
              <Plus className="size-5" aria-hidden />
              Add a theme from tweakcn
            </button>
            <p className="text-muted-foreground px-1 text-xs">Paste its CSS or its link</p>
          </li>
        </ul>
      </section>

      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Add a theme</DialogTitle>
            <DialogDescription>
              Make or pick one on tweakcn, open its Code panel, and paste the CSS here. A link to the theme works too.
            </DialogDescription>
          </DialogHeader>
          <Button asChild variant="outline" size="sm" className="self-start">
            <a href="https://tweakcn.com/editor/theme" target="_blank" rel="noreferrer">
              Open tweakcn <ExternalLink aria-hidden />
            </a>
          </Button>
          <ImportThemeForm disabled={!writable} />
        </DialogContent>
      </Dialog>
    </div>
  )
}
