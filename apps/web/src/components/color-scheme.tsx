'use client'

/**
 * Light/dark: follows the device unless this browser picked one (SPEC.md, Themes). The choice is per browser, kept in
 * localStorage; the site default comes from portalgoo.yaml's colorScheme.
 */
import { Monitor, Moon, Sun } from 'lucide-react'
import { useEffect, useSyncExternalStore } from 'react'
import { SCHEME_KEY as KEY, type Scheme } from '@/lib/color-scheme'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'

export type { Scheme }

const listeners = new Set<() => void>()
function subscribe(onChange: () => void) {
  listeners.add(onChange)
  const onStorage = (e: StorageEvent) => e.key === KEY && onChange()
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(onChange)
    window.removeEventListener('storage', onStorage)
  }
}
function readStored(): Scheme | null {
  try {
    return localStorage.getItem(KEY) as Scheme | null
  } catch {
    return null
  }
}

function apply(scheme: Scheme) {
  const dark = scheme === 'dark' || (scheme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.classList.toggle('dark', dark)
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
}

const OPTIONS: { value: Scheme; label: string; Icon: typeof Sun }[] = [
  { value: 'system', label: 'Match this device', Icon: Monitor },
  { value: 'light', label: 'Light', Icon: Sun },
  { value: 'dark', label: 'Dark', Icon: Moon },
]

/** One button in the header; the menu offers Light, Dark or following the device. */
export function ColorSchemeSwitch({ siteDefault, className }: { siteDefault: Scheme; className?: string }) {
  const scheme = useSyncExternalStore(subscribe, readStored, () => null) ?? siteDefault
  useEffect(() => {
    apply(scheme)
    if (scheme !== 'system') return
    const mq = matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => apply('system')
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [scheme])
  const choose = (s: Scheme) => {
    try {
      localStorage.setItem(KEY, s)
    } catch {}
    for (const l of listeners) l()
  }
  const current = OPTIONS.find((o) => o.value === scheme) ?? OPTIONS[0]!
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={`Appearance: ${current.label}`}
          className={cn('text-muted-foreground hover:text-foreground size-11 sm:size-9', className)}
        >
          <current.Icon className="size-4.5" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-48">
        <DropdownMenuLabel className="text-muted-foreground text-xs font-normal">Appearance</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={scheme} onValueChange={(v) => choose(v as Scheme)}>
          {OPTIONS.map(({ value, label, Icon }) => (
            <DropdownMenuRadioItem key={value} value={value} className="min-h-10 sm:min-h-8">
              <Icon className="size-4" aria-hidden /> {label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
