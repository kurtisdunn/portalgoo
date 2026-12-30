'use client'

import { Bell, History, Info, KeyRound, LayoutGrid, Palette, Plug, Server, Type, Users } from 'lucide-react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useRef } from 'react'

type Page = { href: string; label: string; Icon: typeof Plug }

/**
 * Settings pages added in later milestones join this list (SPEC.md, Settings UI). The names are the ones people at
 * home use: Apps for integrations, Machines for hosts, Tiles for the dashboard's groups and tiles.
 */
const SECTIONS: Array<{ label: string; pages: Page[] }> = [
  {
    label: 'Your setup',
    pages: [
      { href: '/settings/integrations', label: 'Apps', Icon: Plug },
      { href: '/settings/hosts', label: 'Machines', Icon: Server },
      { href: '/settings/dashboard', label: 'Tiles', Icon: LayoutGrid },
    ],
  },
  {
    label: 'Keeping watch',
    pages: [
      { href: '/settings/alerts', label: 'Alerts', Icon: Bell },
      { href: '/settings/history', label: 'History', Icon: History },
    ],
  },
  {
    label: 'Look',
    pages: [
      { href: '/settings/theme', label: 'Theme', Icon: Palette },
      { href: '/settings/fonts', label: 'Fonts', Icon: Type },
    ],
  },
  {
    label: 'People and access',
    pages: [
      { href: '/settings/users', label: 'Users', Icon: Users },
      { href: '/settings/secrets', label: 'Keys and passwords', Icon: KeyRound },
    ],
  },
  { label: '', pages: [{ href: '/settings/about', label: 'About', Icon: Info }] },
]

const linkClass =
  'hover:bg-accent hover:text-foreground aria-[current=page]:bg-accent aria-[current=page]:text-accent-foreground text-foreground/80 flex shrink-0 items-center gap-2.5 rounded-md px-3 text-sm whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none'

/**
 * The settings pages, with the one being shown marked for sight and for screen readers. On a laptop a grouped list;
 * on a phone one row that scrolls sideways, with the current page scrolled into view.
 */
export function SettingsNav() {
  const path = usePathname()
  const strip = useRef<HTMLUListElement>(null)
  useEffect(() => {
    strip.current?.querySelector('[aria-current=page]')?.scrollIntoView({ block: 'nearest', inline: 'center' })
  }, [path])
  const isCurrent = (href: string) => path === href || path.startsWith(`${href}/`)
  return (
    <>
      <ul
        ref={strip}
        className="-mx-4 flex gap-1 overflow-x-auto px-4 pb-1 [scrollbar-width:none] md:hidden"
        aria-label="Settings pages"
      >
        {SECTIONS.flatMap((s) => s.pages).map(({ href, label, Icon }) => (
          <li key={href}>
            <Link href={href} aria-current={isCurrent(href) ? 'page' : undefined} className={`${linkClass} min-h-11`}>
              <Icon className="text-muted-foreground size-4" aria-hidden /> {label}
            </Link>
          </li>
        ))}
      </ul>
      <div className="hidden flex-col gap-6 md:flex">
        {SECTIONS.map((s) => (
          <div key={s.label || 'more'} className="flex flex-col gap-2">
            {s.label && <p className="text-muted-foreground px-3 text-xs">{s.label}</p>}
            <ul className="flex flex-col gap-0.5">
              {s.pages.map(({ href, label, Icon }) => (
                <li key={href}>
                  <Link
                    href={href}
                    aria-current={isCurrent(href) ? 'page' : undefined}
                    className={`${linkClass} min-h-9`}
                  >
                    <Icon className="text-muted-foreground size-4" aria-hidden /> {label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </>
  )
}
