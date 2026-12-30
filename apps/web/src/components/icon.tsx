'use client'

/**
 * An icon from config: a Lucide name ("server", "play-circle"), or an image path ("/assets/sonarr.svg",
 * "plex.png" in assets/). Unknown names fall back to the first letter, so a typo never breaks the page.
 */
import { DynamicIcon, iconNames, type IconName } from 'lucide-react/dynamic'
import { cn } from '@/lib/utils'

const KNOWN = new Set<string>(iconNames)

export function ConfigIcon({ name, fallback, className }: { name?: string; fallback: string; className?: string }) {
  if (name && /[./]/.test(name)) {
    const src = name.startsWith('/') || name.startsWith('http') ? name : `/assets/${name}`
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={src} alt="" aria-hidden className={cn('size-5 object-contain', className)} />
  }
  if (name && KNOWN.has(name))
    return <DynamicIcon name={name as IconName} aria-hidden className={cn('size-5', className)} />
  return (
    <span aria-hidden className={cn('flex size-5 items-center justify-center text-sm font-medium', className)}>
      {fallback.trim().charAt(0).toUpperCase() || '?'}
    </span>
  )
}
