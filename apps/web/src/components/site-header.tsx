import { Settings } from 'lucide-react'
import Link from 'next/link'
import { AskHomelab } from '@/components/ask-homelab'
import { ColorSchemeSwitch, type Scheme } from '@/components/color-scheme'
import { HeaderDate } from '@/components/header-date'
import { UserMenu } from '@/components/user-menu'
import type { Viewer } from '@/lib/server/session'

/**
 * The header (SPEC.md, "Page structure"): icon, title, date, search ("Ask the homelab"), appearance, Settings (admins) and the
 * account menu. On phones the date goes and every button grows to a 44px target.
 */
export function SiteHeader({
  title,
  icon,
  scheme,
  viewer,
}: {
  title: string
  /** portalgoo.yaml `icon`: an image in assets/. */
  icon?: string
  scheme: Scheme
  viewer: Viewer | null
}) {
  const iconSrc = icon ? (icon.startsWith('/') || icon.startsWith('http') ? icon : `/assets/${icon}`) : undefined
  return (
    <header className="sticky top-0 z-30 border-b bg-background/85 backdrop-blur supports-[backdrop-filter]:bg-background/70">
      <div className="mx-auto flex h-14 max-w-screen-2xl items-center gap-3 px-4 md:px-6">
        <Link href="/" className="flex min-w-0 items-center gap-2.5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {iconSrc && <img src={iconSrc} alt="" className="size-7 shrink-0 object-contain" />}
          <span className="font-heading truncate text-lg font-medium tracking-tight">{title}</span>
        </Link>
        <div className="ml-auto flex items-center gap-1">
          <HeaderDate className="text-muted-foreground mr-3 hidden text-sm tabular-nums md:block" />
          <AskHomelab />
          <ColorSchemeSwitch siteDefault={scheme} />
          {viewer?.role === 'admin' && (
            <Link
              href="/settings/integrations"
              aria-label="Settings"
              title="Settings"
              className="text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:ring-ring inline-flex size-11 items-center justify-center rounded-md transition-colors focus-visible:ring-2 focus-visible:outline-none sm:size-9"
            >
              <Settings className="size-4.5" aria-hidden />
            </Link>
          )}
          <UserMenu viewer={viewer && { name: viewer.name, email: viewer.email, role: viewer.role }} />
        </div>
      </div>
    </header>
  )
}
