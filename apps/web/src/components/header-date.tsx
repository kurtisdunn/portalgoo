'use client'

import { useSyncExternalStore } from 'react'

/** Today's date in the viewer's time zone ("Tuesday 1 December"), refreshed each minute. Empty on the server. */
const subscribe = (cb: () => void) => {
  const t = setInterval(cb, 60_000)
  return () => clearInterval(t)
}
const today = () =>
  new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date())

export function HeaderDate({ className }: { className?: string }) {
  const text = useSyncExternalStore(subscribe, today, () => '')
  return (
    <time className={className} suppressHydrationWarning>
      {text}
    </time>
  )
}
